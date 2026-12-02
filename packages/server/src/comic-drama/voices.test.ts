import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { ComicCharacterVoiceDesignInput, ComicLibraryVoiceCreate } from "@lot-agent/core/comic-drama";
import type { ComicMediaLibrary } from "./media-library.js";
import { ComicVoices } from "./voices.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("claims one remote create per owner and request, then reconciles an uncertain result by prefix", async () => {
  const owner = "00000000-0000-4000-8000-000000000001";
  const input: ComicLibraryVoiceCreate = {
    id: "00000000-0000-4000-8000-000000000002", name: "Detective", kind: "design", language: "en",
    voicePrompt: "Soft-spoken, thoughtful and clear", previewText: "Wait here until the rain stops.",
  };
  const targetModel = "qwen-audio-3.0-tts-plus";
  vi.stubEnv("QWEN_VOICE_API_KEY", "test-key");
  vi.stubEnv("QWEN_VOICE_BASE_URL", "https://example.com/api/v1");
  vi.stubEnv("QWEN_VOICE_TARGET_MODEL", targetModel);
  const row = {
    ...input, previewMediaId: null, archived: false, status: "unknown", targetModel,
    credentialScope: "", prefix: "", voiceId: null as string | null, deleted: false,
  };
  const query = vi.fn(async (sql: string, params: string[]) => {
    if (params[0] !== owner) return { rows: [] };
    if (sql.startsWith("SELECT")) return { rows: row.prefix ? [row] : [] };
    if (sql.startsWith("INSERT")) {
      if (row.prefix) return { rowCount: 0 };
      row.credentialScope = params[7];
      row.prefix = params[8];
      return { rowCount: 1 };
    }
    if (sql.includes("SET deleted_at")) {
      if (!row.archived || row.deleted) return { rowCount: 0 };
      row.deleted = true;
      return { rowCount: 1 };
    }
    row.voiceId = params[2];
    row.status = params[3];
    return { rowCount: 1 };
  });
  const fetcher = vi.fn(async (_url, init) => {
    const { action, prefix } = JSON.parse(init.body).input;
    if (action === "create_voice") throw new Error("response lost");
    return Response.json({ output: { voice_list: [{ voice_id: `${targetModel}-vd-${prefix}-a1b2`, status: "OK" }] } });
  });
  vi.stubGlobal("fetch", fetcher);
  const voices = new ComicVoices({ query } as unknown as Pool, { assertAvailable() {} } as ComicMediaLibrary);
  const signal = new AbortController().signal;
  const submit = () => voices.create(owner, input, undefined, signal, () => {});
  const pair = await Promise.all([submit(), submit()]);
  expect(pair.map(result => result.status)).toEqual(["unknown", "unknown"]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith("https://example.com/api/v1/services/audio/tts/customization", expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
    body: expect.stringContaining(`"target_model":"${targetModel}"`),
  }));
  await expect(voices.refresh(input.id, input.id, signal)).rejects.toMatchObject({ code: "NOT_FOUND" });
  const refreshed = await voices.refresh(owner, input.id, signal);
  expect(refreshed).toMatchObject({ status: "OK", id: input.id });
  expect(refreshed).not.toHaveProperty("voiceId");
  const identity = { targetModel, voiceId: `${targetModel}-vd-${row.prefix}-a1b2` };
  expect(await voices.ready(owner, input.id, "active")).toEqual(identity);
  expect(fetcher.mock.calls.map(([, init]) => JSON.parse(init.body).input.action)).toEqual(["create_voice", "list_voice"]);
  await expect(submit()).resolves.toMatchObject({ status: "OK" });
  expect(fetcher).toHaveBeenCalledTimes(2);

  await expect(voices.deleteArchived(owner, input.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  row.archived = true;
  await expect(voices.deleteArchived(owner, input.id)).resolves.toBeUndefined();
  await expect(voices.ready(owner, input.id, "archived")).rejects.toMatchObject({ code: "EDIT_VOICE_UNAVAILABLE" });
  await expect(voices.ready(owner, input.id, "bound")).resolves.toEqual(identity);
  await expect(voices.refresh(owner, input.id, signal)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(submit()).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("designs a character voice using only the server enrollment endpoint and returns its ID to the owner", async () => {
  const owner = "00000000-0000-4000-8000-000000000001";
  const id = "00000000-0000-4000-8000-000000000002";
  const input: ComicCharacterVoiceDesignInput = {
    id, language: "en", character: { name: "Lily", gender: "female", age: "22", roleKey: "lead", tags: [], personality: "Reserved", appearance: "" },
  };
  const targetModel = "qwen-audio-3.0-tts-plus";
  vi.stubEnv("QWEN_VOICE_API_KEY", "test-key");
  vi.stubEnv("QWEN_VOICE_BASE_URL", "https://example.com/api/v1");
  vi.stubEnv("QWEN_VOICE_TARGET_MODEL", targetModel);
  vi.stubEnv("OPENAI_BASE_URL", "https://gateway.example/v1");
  const row = { id, kind: "design", name: "Lily", status: "unknown", prefix: "", voiceId: null as string | null, previewMediaId: null };
  const query = vi.fn(async (sql: string, args: string[]) => {
    if (args[0] !== owner || args[1] !== id) return { rows: [] };
    if (sql.startsWith("SELECT")) return { rows: row.prefix ? [row] : [] };
    if (sql.startsWith("INSERT")) Object.assign(row, { credentialScope: args[7], prefix: args[8], targetModel });
    if (sql.startsWith("UPDATE")) Object.assign(row, { voiceId: args[2], status: args[3] ?? "DEPLOYING" });
    return { rowCount: 1 };
  });
  const fetcher = vi.fn(async (_url, init) => {
    const { action, voice_id, prefix } = JSON.parse(init.body).input;
    return Response.json({ output: action === "query_voice"
      ? { voice_id, status: "OK", target_model: targetModel } : { voice_id: `${targetModel}-vd-${prefix}-created` } });
  });
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  const voices = new ComicVoices({ query } as unknown as Pool, { assertAvailable() {} } as ComicMediaLibrary);
  const design = () => voices.designCharacter(owner, input, signal, () => {});
  const created = await design();
  expect(created).toMatchObject({ id, status: "DEPLOYING", voiceId: `${targetModel}-vd-${row.prefix}-created` });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith("https://example.com/api/v1/services/audio/tts/customization", expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
  }));
  expect(JSON.parse(fetcher.mock.calls[0][1].body).input).toMatchObject({
    action: "create_voice", voice_prompt: expect.stringContaining("Female voice, Age: 22, Personality: Reserved"),
    preview_text: "Let's finish the rest of the story before the rain stops.",
  });
  await expect(voices.refreshCharacterDesign(id, id, signal)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(voices.refreshCharacterDesign(owner, id, signal)).resolves.toMatchObject({ voiceId: created.voiceId, status: "OK" });
  await expect(design()).resolves.toMatchObject({ voiceId: created.voiceId, status: "OK" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
