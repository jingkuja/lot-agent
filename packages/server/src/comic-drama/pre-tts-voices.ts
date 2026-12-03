import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  matchComicCharacters, normalizeComicName, type ComicDramaClipDraft, type ComicSpeechVoiceChoice, type ComicVoiceBind,
} from "@lot-agent/core/comic-drama";
import { loadTwinVoiceConfig } from "../digital-twin/voices.js";
import { analyzeComicVoiceDesign, type ComicVoiceDesignContext } from "./character-voice-design.js";
import { bindComicCharacterDesignVoice, comicVoiceCredentialScope } from "./character-voice-store.js";
import type { ComicDirectorLlm } from "./director-model.js";
import { ComicLibraryError, libraryTransaction } from "./library-db.js";
import type { ComicVoices } from "./voices.js";

type Character = NonNullable<ComicVoiceDesignContext["character"]> & {
  id: string;
  aliases: string[];
  castName: string | null;
  castAliases: string[];
  priority: number;
  archived: boolean;
};
type Dialogue = ComicDramaClipDraft["lines"];
type Selection = { scope: ComicSpeechVoiceChoice; temporary?: boolean };

function matchSpeaker(speaker: string | null, characters: Character[]) {
  if (!speaker) return;
  const normalized = normalizeComicName(speaker);
  if (!normalized) return;
  const candidates = characters.map(character => ({
    ...character,
    aliases: [...character.aliases, ...(character.castName ? [character.castName] : []), ...character.castAliases],
  }));
  const exact = candidates.filter(candidate =>
    [candidate.name, ...candidate.aliases].some(name => normalizeComicName(name) === normalized));
  const matches = exact.length ? exact : matchComicCharacters(speaker, candidates.filter(candidate => candidate.priority < 4));
  const priority = Math.min(...matches.map(match => match.priority));
  const preferred = matches.filter(match => match.priority === priority);
  if (preferred.length === 1) return preferred[0];
}

function designId(target: readonly (string | null)[]) {
  const config = loadTwinVoiceConfig();
  const hash = createHash("sha256").update(JSON.stringify([config.targetModel, comicVoiceCredentialScope(config), ...target])).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export class ComicPreTtsVoices {
  constructor(
    private readonly pool: Pool,
    private readonly voices: Pick<ComicVoices, "designForPreTts">,
    private readonly resolveModel: (owner: string) => Promise<ComicDirectorLlm>,
  ) {}

  async forClip(owner: string, seriesId: string, draft: ComicDramaClipDraft, lines: Dialogue, signal: AbortSignal, accepting: () => void) {
    const castIds = draft.cast?.map(entry => entry.characterId) ?? [];
    const { rows: characters } = await this.pool.query<Character>(`SELECT c.id,c.name,c.aliases,c.tags,c.gender,c.age,c.personality,
      c.appearance,c.role_key AS "roleKey",c.archived_at IS NOT NULL AS archived,
      es.snapshot->>'name' AS "castName",ARRAY(SELECT jsonb_array_elements_text(es.snapshot->'aliases')) AS "castAliases",
      CASE WHEN c.id=ANY($3::uuid[]) THEN 0 WHEN es.character_id IS NOT NULL THEN 1
        WHEN ds.character_id IS NOT NULL OR (c.drama_id IS NOT NULL AND c.drama_id=s.drama_id) THEN 2
        WHEN c.drama_id IS NULL THEN 3 ELSE 4 END AS priority
      FROM lot_comic_drama.cd_series s
      JOIN lot_comic_drama.cd_characters c ON c.owner_id=s.owner_id
      LEFT JOIN lot_comic_drama.cd_series_cast es ON (es.owner_id,es.series_id,es.character_id)=(s.owner_id,s.id,c.id)
      LEFT JOIN lot_comic_drama.cd_drama_cast ds ON (ds.owner_id,ds.drama_id,ds.character_id)=(s.owner_id,s.drama_id,c.id)
      WHERE s.owner_id=$1 AND s.id=$2 AND s.deleted_at IS NULL
        AND (es.character_id IS NOT NULL OR ds.character_id IS NOT NULL
          OR (c.archived_at IS NULL AND c.deleted_at IS NULL))`,
    [owner, seriesId, castIds]);
    const cast = lines.map(line => ({ line, character: matchSpeaker(line.speaker, characters) }));
    const selections = new Map<string, Selection>();
    return async (index: number, fallback?: ComicSpeechVoiceChoice): Promise<Selection> => {
      const { line, character } = cast[index];
      const key = character?.id ?? `speaker:${line.speaker?.normalize("NFKC").trim().toLowerCase() ?? ""}`;
      const prior = selections.get(key);
      if (prior) return prior;
      const selection = await this.select(owner, seriesId, draft.scene, line.speaker, character, cast, fallback, signal, accepting);
      selections.set(key, selection);
      return selection;
    };
  }

  private async select(
    owner: string, seriesId: string, scene: string, speaker: string | null, character: Character | undefined,
    cast: readonly { line: Dialogue[number]; character?: Character }[],
    fallback: ComicSpeechVoiceChoice | undefined, signal: AbortSignal, accepting: () => void,
  ): Promise<Selection> {
    const matchedScope: ComicSpeechVoiceChoice | undefined = character ? { kind: "character", characterId: character.id } : undefined;
    if (!character && fallback) return { scope: fallback };
    if (character && matchedScope) {
      if (await this.hasBinding(this.pool, owner, character.id)) return { scope: matchedScope };
      if (character.archived) throw new ComicLibraryError("EDIT_VOICE_UNAVAILABLE", 404);
    }
    const name = character?.name ?? (speaker?.trim() || "旁白");
    const temporary = !character;
    const normalizedSpeaker = speaker?.normalize("NFKC").trim().toLowerCase() ?? null;
    const id = designId(character ? ["character", character.id] : ["series", seriesId, normalizedSpeaker]);
    const dialogue = cast.filter(entry => character ? entry.character?.id === character.id : entry.line.speaker === speaker)
      .slice(0, 6).map(({ line }) => ({ speaker: line.speaker, text: line.text.slice(0, 400) }));
    const profile = character && {
      name, gender: character.gender, age: character.age, personality: character.personality,
      appearance: character.appearance, roleKey: character.roleKey, tags: character.tags,
    };
    await this.voices.designForPreTts(owner, id, temporary, async () => {
      const model = await this.resolveModel(owner);
      return analyzeComicVoiceDesign(model, id, { name, character: profile, scene: scene.slice(0, 1_000), dialogue }, signal);
    }, signal, accepting);
    if (character && matchedScope) {
      await libraryTransaction(this.pool, async db => {
        const row = await db.query(`SELECT id FROM lot_comic_drama.cd_characters
          WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL AND deleted_at IS NULL FOR UPDATE`, [owner, character.id]);
        if (await this.hasBinding(db, owner, character.id)) return;
        if (!row.rowCount) throw new ComicLibraryError("EDIT_VOICE_UNAVAILABLE", 404);
        await bindComicCharacterDesignVoice(db, owner, character.id, id);
      });
      return { scope: matchedScope };
    }
    return { scope: { kind: "library", voiceId: id }, temporary: true };
  }

  private async hasBinding(db: Pick<Pool, "query">, owner: string, characterId: string) {
    const { rows: [row] } = await db.query<{ binding: ComicVoiceBind }>(
      "SELECT binding FROM lot_comic_drama.cd_character_voice WHERE owner_id=$1 AND character_id=$2", [owner, characterId],
    );
    return !!row && row.binding.kind !== "none";
  }
}
