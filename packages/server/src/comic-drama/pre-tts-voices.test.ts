import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { LLMProvider } from "@lot-agent/core";
import type { ComicDramaClipDraft, ComicLibraryVoiceCreate, ComicVoiceBind } from "@lot-agent/core/comic-drama";
import { ComicPreTtsVoices } from "./pre-tts-voices.js";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episode = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const character = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  name: "陆远", aliases: ["小陆"], castName: null, castAliases: [], priority: 1, archived: false,
  age: "四十岁", gender: "male", personality: "沉稳", appearance: "留着短须", tags: [], roleKey: null,
};
const text = "别急，等雨停了再走。";
const lines = ["小陆", "陆远", "值班员", "值班员"].map((speaker, index) => ({
  id: `10000000-0000-4000-8000-00000000000${index}`, speaker, text, emotionKey: null, speed: 1,
}));
const draft: ComicDramaClipDraft = {
  schemaVersion: 1, durationMs: 6000, scene: "雨夜便利店", shots: [], lines,
};

function fixture(initial?: ComicVoiceBind, duringDesign?: ComicVoiceBind) {
  vi.stubEnv("QWEN_VOICE_API_KEY", "mock");
  let binding = initial;
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes("FROM lot_comic_drama.cd_series s")) return { rows: [character] };
    if (sql.includes("SELECT binding")) return { rows: binding ? [{ binding }] : [] };
    if (sql.includes("FOR UPDATE") || sql.includes("AND NOT temporary")) return { rowCount: 1 };
    if (sql.includes("INSERT INTO lot_comic_drama.cd_character_voice")) binding = values?.[2] as ComicVoiceBind;
    return { rows: [] };
  });
  const pool = { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  const descriptions: ComicLibraryVoiceCreate[] = [];
  const prompts: string[] = [];
  const llm: LLMProvider = {
    async *chat(messages) {
      prompts.push(String(messages.find(message => message.role === "user")?.content));
      yield { type: "text", content: "嗓音自然沉稳，吐字清楚，略带沙哑，语速舒缓。" };
      yield { type: "done", finishReason: "stop" };
    },
  };
  const resolveModel = vi.fn(async () => ({ usedModelId: "mock", modelIds: ["mock"], llm }));
  const designForPreTts = vi.fn(async (_owner: string, _id: string, _temporary: boolean, describe: () => Promise<ComicLibraryVoiceCreate>) => {
    descriptions.push(await describe());
    if (duringDesign) binding = duringDesign;
    return { targetModel: "mock-tts", voiceId: "mock-voice" };
  });
  const service = new ComicPreTtsVoices(pool, { designForPreTts }, resolveModel);
  const forClip = (seriesId = episode) => service.forClip(owner, seriesId, draft, lines, new AbortController().signal, () => {});
  return { forClip, designForPreTts, resolveModel, descriptions, prompts, currentBinding: () => binding };
}

afterEach(() => vi.unstubAllEnvs());

it("designs from the saved profile and binds the voice once for a character and their alias", async () => {
  const { forClip, descriptions, resolveModel, prompts, currentBinding } = fixture();
  const select = await forClip();
  const scope = { scope: { kind: "character", characterId: character.id } };
  expect(await select(0)).toEqual(scope);
  expect(await select(1)).toEqual(scope);
  expect(resolveModel).toHaveBeenCalledTimes(1);
  expect(resolveModel).toHaveBeenCalledWith(owner);
  expect(JSON.parse(prompts[0])).toMatchObject({
    character: { name: "陆远", gender: "male", personality: "沉稳" },
    dialogue: [{ speaker: "小陆", text }, { speaker: "陆远", text }],
  });
  expect(descriptions[0]).toMatchObject({ kind: "design", name: character.name, voicePrompt: expect.stringContaining("沙哑") });
  expect(currentBinding()).toEqual({ kind: "library", voiceId: descriptions[0].id });
});

it("reuses existing bindings without running the text model", async () => {
  const binding = { kind: "preset", preset: "onyx" } as const;
  const { forClip, designForPreTts, currentBinding } = fixture(binding);
  expect(await (await forClip())(0)).toEqual({ scope: { kind: "character", characterId: character.id } });
  expect(designForPreTts).not.toHaveBeenCalled();
  expect(currentBinding()).toEqual(binding);
});

it("keeps a manual binding made while the design is in progress", async () => {
  const binding = { kind: "preset", preset: "onyx" } as const;
  const { forClip, currentBinding } = fixture(undefined, binding);
  expect(await (await forClip())(0)).toEqual({ scope: { kind: "character", characterId: character.id } });
  expect(currentBinding()).toEqual(binding);
});

it("uses the scene and dialogue to design an episode-scoped temporary voice without binding a character", async () => {
  const { forClip, designForPreTts, prompts, currentBinding } = fixture();
  const select = await forClip();
  const first = await select(2);
  expect(first).toMatchObject({ scope: { kind: "library" }, temporary: true });
  expect(await select(3)).toEqual(first);
  expect(await (await forClip())(2)).toEqual(first);
  expect(await (await forClip("dddddddd-dddd-4ddd-8ddd-dddddddddddd"))(2)).not.toEqual(first);
  expect(designForPreTts).toHaveBeenCalledTimes(3);
  expect(JSON.parse(prompts[0])).toMatchObject({
    name: "值班员", scene: "雨夜便利店", dialogue: [{ speaker: "值班员", text }, { speaker: "值班员", text }],
  });
  expect(JSON.parse(prompts[0])).not.toHaveProperty("character");
  expect(currentBinding()).toBeUndefined();
});
