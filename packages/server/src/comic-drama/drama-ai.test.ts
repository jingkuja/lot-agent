import type { Pool, PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { ChatParams, LLMProvider } from "@lot-agent/core";
import { ComicDramaAi } from "./drama-ai.js";
import { ComicLibraryError } from "./library-db.js";
import { PgComicLibrary } from "./library-repository.js";

const ownerId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const dramaId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const charId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function mockLlm(responseText: string): LLMProvider {
  return {
    async *chat() {
      yield { type: "text", content: responseText };
      yield { type: "done", finishReason: "stop" };
    },
  };
}

describe("ComicDramaAi outline polish & master script generation", () => {
  it("polishes drama outline, strips accidental code fences, and checks compliance", async () => {
    const llm = mockLlm("```markdown\n第 1 集至第 10 集：暴雨夜的便利店成为城市夜归人的心灵驿站。\n```");
    const ai = new ComicDramaAi({
      repo: {
        getDrama: vi.fn(async () => ({
          drama: {
            id: dramaId, title: "雨夜便利店", synopsis: "都市奇幻", outline: "", scriptContent: "",
            styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: null, revision: 1, archivedAt: null,
          },
          episodes: [],
          cast: [],
        })),
      },
      resolveModel: vi.fn(async () => ({ usedModelId: "deepseek-v4.1-flash", modelIds: ["deepseek-v4.1-flash"], llm })),
    });

    const res = await ai.polishOutline(ownerId, dramaId, { outline: "女孩失恋来到便利店。", language: "zh" }, AbortSignal.timeout(5000));
    expect(res.outline).toBe("第 1 集至第 10 集：暴雨夜的便利店成为城市夜归人的心灵驿站。");
    expect(res.modelId).toBe("deepseek-v4.1-flash");

    await expect(ai.polishOutline(ownerId, dramaId, {
      outline: "剧情包含血腥虐杀和肢解。", language: "zh",
    }, AbortSignal.timeout(5000))).rejects.toMatchObject({ code: "CONTENT_COMPLIANCE_REJECTED" });
  });

  it("generates multi-episode master script and rejects archived dramas", async () => {
    const llm = mockLlm("【第 1 集：风铃】\n场景：便利店深夜。");
    const ai = new ComicDramaAi({
      repo: {
        getDrama: vi.fn(async () => ({
          drama: {
            id: dramaId, title: "雨夜便利店", synopsis: "", outline: "共 6 集。", scriptContent: "",
            styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: null, revision: 1, archivedAt: null,
          },
          episodes: [],
          cast: [],
        })),
      },
      resolveModel: vi.fn(async () => ({ usedModelId: "deepseek-v4.1-flash", modelIds: ["deepseek-v4.1-flash"], llm })),
    });

    const scriptRes = await ai.generateScript(ownerId, dramaId, {
      episodeCount: 6, notes: "每集结尾留钩子", language: "zh",
    }, AbortSignal.timeout(5000));
    expect(scriptRes.script).toContain("【第 1 集：风铃】");
    expect(scriptRes.truncated).toBe(false);

    const archivedAi = new ComicDramaAi({
      repo: {
        getDrama: vi.fn(async () => ({
          drama: {
            id: dramaId, title: "已归档", synopsis: "", outline: "", scriptContent: "",
            styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: null, revision: 1, archivedAt: new Date().toISOString(),
          },
          episodes: [],
          cast: [],
        })),
      },
      resolveModel: vi.fn(),
    });
    await expect(archivedAi.polishOutline(ownerId, dramaId, {
      outline: "test", language: "zh",
    }, AbortSignal.timeout(5000))).rejects.toMatchObject({ code: "DIRECTOR_ARCHIVED" });
  });

  it("polishes custom style description, forwards composed style summary to outline AI, and checks compliance", async () => {
    const capturedMessages: Array<{ role: string; content: string }> = [];
    const llm: LLMProvider = {
      async *chat(messages) {
        capturedMessages.push(...messages.map(m => ({ role: m.role, content: String(m.content) })));
        yield { type: "text", content: "```text\n35mm胶片质感，低饱和青橙冷调与柔和逆光，自然肤质与浅景深镜头。\n```" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const ai = new ComicDramaAi({
      repo: {
        getDrama: vi.fn(async () => ({
          drama: {
            id: dramaId,
            title: "都市奇谈",
            synopsis: "都市悬疑",
            outline: "",
            scriptContent: "",
            styleKey: "semi_realistic",
            styleProfile: {
              mode: "composed" as const,
              baseStyle: "semi_realistic" as const,
              artStyle: "korean" as const,
              renderingTechnique: "impasto" as const,
              genre: "urban" as const,
              colorMood: "dark" as const,
            },
            aspectRatio: "9:16" as const,
            videoModel: null,
            revision: 1,
            archivedAt: null,
          },
          episodes: [],
          cast: [],
        })),
      },
      resolveModel: vi.fn(async () => ({ usedModelId: "deepseek-v4.1-flash", modelIds: ["deepseek-v4.1-flash"], llm })),
    });

    const polished = await ai.polishStyleDescription(ownerId, {
      description: "电影感，暗一点，冷色调",
      styleProfile: { mode: "custom", baseStyle: "live_action", colorMood: "dark" },
      language: "zh",
    }, AbortSignal.timeout(5000));
    expect(polished.description).toBe("35mm胶片质感，低饱和青橙冷调与柔和逆光，自然肤质与浅景深镜头。");

    await expect(ai.polishStyleDescription(ownerId, {
      description: "血腥虐杀风",
      language: "zh",
    }, AbortSignal.timeout(5000))).rejects.toMatchObject({ code: "CONTENT_COMPLIANCE_REJECTED" });

    await ai.polishOutline(ownerId, dramaId, { outline: "主角夜晚调查", language: "zh" }, AbortSignal.timeout(5000));
    const userPayload = capturedMessages.find(m => m.role === "user" && m.content.includes("都市奇谈"))?.content ?? "";
    expect(userPayload).toContain("韩系");
    expect(userPayload).toContain("都市");
    expect(userPayload).toContain("暗黑");
  });

  it("omits maxTokens caps while preserving kimi-k3.1-pro medium reasoningEffort across outline, script, and style AI calls", async () => {
    const capturedParams: Array<ChatParams | undefined> = [];
    const llm: LLMProvider = {
      async *chat(_messages, _tools, options) {
        capturedParams.push(options?.params);
        yield { type: "text", content: "【第 1 集：序幕】\n镜头切入便利店。" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const ai = new ComicDramaAi({
      repo: {
        getDrama: vi.fn(async () => ({
          drama: {
            id: dramaId, title: "雨夜便利店", synopsis: "", outline: "共 5 集。", scriptContent: "",
            styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: null, revision: 1, archivedAt: null,
          },
          episodes: [],
          cast: [],
        })),
      },
      resolveModel: vi.fn(async () => ({ usedModelId: "kimi-k3.1-pro", modelIds: ["kimi-k3.1-pro"], llm })),
    });

    await ai.polishOutline(ownerId, dramaId, { outline: "初稿", language: "zh" }, AbortSignal.timeout(5000));
    await ai.generateScript(ownerId, dramaId, { episodeCount: 5, notes: "", language: "zh" }, AbortSignal.timeout(5000));
    await ai.polishStyleDescription(ownerId, { description: "厚涂夜景", language: "zh" }, AbortSignal.timeout(5000));

    expect(capturedParams).toHaveLength(3);
    for (const params of capturedParams) {
      expect(params?.maxTokens).toBeUndefined();
      expect(params?.reasoningEffort).toBe("medium");
    }
  });

  it("returns partial script on length truncation without downgrading model, and fails on empty or content_filter", async () => {
    const baseDrama = {
      id: dramaId, title: "雨夜便利店", synopsis: "", outline: "共 5 集。", scriptContent: "",
      styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: null, revision: 1, archivedAt: null,
    };
    const makeAi = (chunks: Array<{ type: "text"; content: string } | { type: "done"; finishReason: string }>, failed: () => void) =>
      new ComicDramaAi({
        repo: { getDrama: vi.fn(async () => ({ drama: baseDrama, episodes: [], cast: [] })) },
        resolveModel: vi.fn(async () => ({
          usedModelId: "kimi-k3.1-pro",
          modelIds: ["kimi-k3.1-pro"],
          failed,
          llm: {
            async *chat() {
              for (const chunk of chunks) yield chunk;
            },
          },
        })),
      });

    const partialFailed = vi.fn();
    const partialRes = await makeAi([
      { type: "text", content: "【第 1 集：风铃】\n雨夜推门。" },
      { type: "done", finishReason: "length" },
    ], partialFailed).generateScript(ownerId, dramaId, { episodeCount: 5, notes: "", language: "zh" }, AbortSignal.timeout(5000));
    expect(partialRes.script).toBe("【第 1 集：风铃】\n雨夜推门。");
    expect(partialFailed).not.toHaveBeenCalled();

    const emptyFailed = vi.fn();
    await expect(makeAi([
      { type: "text", content: "   " },
      { type: "done", finishReason: "length" },
    ], emptyFailed).generateScript(
      ownerId, dramaId, { episodeCount: 5, notes: "", language: "zh" }, AbortSignal.timeout(5000),
    )).rejects.toMatchObject({ code: "DRAMA_AI_FAILED" });
    expect(emptyFailed).toHaveBeenCalledTimes(1);

    const filteredFailed = vi.fn();
    await expect(makeAi([
      { type: "text", content: "【第 1 集：风铃】\n雨夜推门。" },
      { type: "done", finishReason: "content_filter" },
    ], filteredFailed).generateScript(
      ownerId, dramaId, { episodeCount: 5, notes: "", language: "zh" }, AbortSignal.timeout(5000),
    )).rejects.toMatchObject({ code: "DRAMA_AI_FAILED" });
    expect(filteredFailed).toHaveBeenCalledTimes(1);
  });
});

describe("PgComicLibrary character drama attribution", () => {
  it("supports dramaId filtering, ownership check, and FOR UPDATE OF c on edit", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [], rowCount: 0 };
      if (sql.includes("FROM lot_comic_drama.cd_characters c") && sql.includes("hero.cover")) {
        return {
          rows: [{
            id: charId, name: "林夏", aliases: [], tags: [], roleKey: "lead",
            dramaId, dramaTitle: "雨夜便利店", age: "24", personality: "冷静", appearance: "长发",
            archived: false, cover: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM lot_comic_drama.cd_characters c") && sql.includes("FOR UPDATE OF c")) {
        return {
          rows: [{
            id: charId, name: "林夏", aliases: [], tags: [], roleKey: "lead",
            dramaId: null, dramaTitle: null, age: "24", gender: "female", personality: "冷静", appearance: "长发", archived: false,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM lot_comic_drama.cd_dramas WHERE owner_id=$1 AND id=$2")) {
        return { rows: params[1] === dramaId ? [{ "?column?": 1 }] : [], rowCount: params[1] === dramaId ? 1 : 0 };
      }
      if (sql.startsWith("UPDATE lot_comic_drama.cd_characters SET")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const client: PoolClient = { query, release: vi.fn() } as unknown as PoolClient;
    const pool: Pool = { connect: vi.fn(async () => client), query } as unknown as Pool;
    const lib = new PgComicLibrary(pool);

    const listed = await lib.listCharacters(ownerId, { archived: "false", page: 1, dramaId });
    expect(listed.entries[0]?.dramaTitle).toBe("雨夜便利店");
    expect(calls.some(c => c.sql.includes("AND d.id=$6::uuid"))).toBe(true);

    await lib.listCharacters(ownerId, { archived: "false", page: 1, dramaId: "unassigned" });
    expect(calls.some(c => c.sql.includes("AND d.id IS NULL"))).toBe(true);

    await expect(lib.editCharacter(ownerId, charId, {
      name: "林夏", aliases: [], tags: [], roleKey: "lead",
      dramaId: "99999999-9999-4999-8999-999999999999",
      age: "24", personality: "冷静", appearance: "长发",
    })).rejects.toBeInstanceOf(ComicLibraryError);

    await lib.editCharacter(ownerId, charId, {
      name: "林夏", aliases: [], tags: [], roleKey: "lead", dramaId,
      age: "24", personality: "冷静", appearance: "长发",
    });
    expect(calls.some(c => c.sql.includes("FOR UPDATE OF c"))).toBe(true);
    expect(calls.find(c => c.sql.startsWith("UPDATE lot_comic_drama.cd_characters SET"))?.params[9]).toBe("female");
  });

  it("binds only an owned ready design in the same transaction as the character update", async () => {
    vi.stubEnv("QWEN_VOICE_API_KEY", "fixture-key");
    try {
      let ownedReadyVoice = false;
      const query = vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("FOR UPDATE OF c")) return { rows: [{ id: charId, roleKey: null, gender: "female" }] };
        if (sql.includes("FROM lot_comic_drama.cd_voices")) return { rowCount: ownedReadyVoice && params[0] === ownerId ? 1 : 0 };
        return { rowCount: 1, rows: [] };
      });
      const client = { query, release: vi.fn() };
      const lib = new PgComicLibrary({ connect: async () => client } as unknown as Pool);
      const update = () => lib.editCharacter(ownerId, charId, {
        name: "林夏", aliases: [], tags: [], roleKey: null, age: "24", personality: "冷静", appearance: "长发", gender: null, designVoiceId: dramaId,
      });
      await expect(update()).rejects.toMatchObject({ code: "EDIT_VOICE_UNAVAILABLE" });
      expect(query).toHaveBeenLastCalledWith("ROLLBACK");
      expect(query.mock.calls.some(([sql]) => sql.includes("INSERT INTO lot_comic_drama.cd_character_voice"))).toBe(false);

      ownedReadyVoice = true;
      query.mockClear();
      await update();
      expect(query).toHaveBeenCalledWith(expect.stringContaining("AND kind='design' AND status='OK'"), [ownerId, dramaId, expect.any(String)]);
      expect(query).toHaveBeenCalledWith(expect.stringContaining("gender=$10"), expect.arrayContaining([null, ownerId]));
      expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO lot_comic_drama.cd_character_voice"),
        [ownerId, charId, { kind: "library", voiceId: dramaId }, expect.any(String), null]);
      expect(query).toHaveBeenLastCalledWith("COMMIT");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
