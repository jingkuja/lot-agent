import { describe, it, expect, vi } from "vitest";
import { AgentService } from "./agent-service.js";

/** generateTitle 的最小假 this:只带该方法用到的依赖。 */
function fakeService(
  overrides: {
    conversationModel?: string | null;
    apiKey?: string | null;
    catalogLlm?: string[];
    catalogFails?: boolean;
  } = {}
) {
  const chat = async function* () {
    yield { type: "text", content: "测试标题" };
    yield { type: "done", usage: { promptTokens: 3, completionTokens: 2 } };
  };
  const fake = {
    db: {
      getConversation: vi.fn(async () => ({
        id: "c1",
        title: "新对话",
        model: overrides.conversationModel ?? null,
      })),
      getMessages: vi.fn(async () => [{ role: "user" }]),
      getUserApiKey: vi.fn(async () => overrides.apiKey ?? null),
      updateConversationTitle: vi.fn(async () => {}),
    },
    llmConfig: {
      default: "openai",
      openai: { model: "m-env" },
      anthropic: { model: "m-env-anthropic" },
    },
    getUserModelCatalog: vi.fn(async () => {
      if (overrides.catalogFails) throw new Error("catalog unavailable");
      return {
        llm: (overrides.catalogLlm ?? []).map((id) => ({ id })),
        image: [],
        video: [],
      };
    }),
    providerFactory: { llm: vi.fn(() => ({ chat })) },
    getLLMProvider: vi.fn(() => ({ chat })),
    usageMeter: { record: vi.fn(async () => 0) },
    generateTitle: AgentService.prototype.generateTitle,
  };
  return fake;
}

describe("generateTitle model resolution", () => {
  it("explicit modelId wins; the catalog is not consulted", async () => {
    const svc = fakeService({ conversationModel: "m-conv", apiKey: "key-1", catalogLlm: ["m-cat-1"] });
    const title = await svc.generateTitle("c1", "你好", [], { userId: "u1", modelId: "m-explicit" });
    expect(title).toBe("测试标题");
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("m-explicit", "key-1");
    expect(svc.getUserModelCatalog).not.toHaveBeenCalled();
    expect(svc.getLLMProvider).not.toHaveBeenCalled();
  });

  it("no explicit pick → first catalog LLM, even when the conversation stores the env-seeded model", async () => {
    const svc = fakeService({
      conversationModel: "m-env",
      apiKey: "key-1",
      catalogLlm: ["m-cat-1", "m-cat-2"],
    });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("m-cat-1", "key-1");
  });

  it("skips a premium catalog default for the cheap background model", async () => {
    const svc = fakeService({ apiKey: "key-1", catalogLlm: ["claude-sonnet-5-5", "kimi-k3.1-pro", "deepseek-v4.1-flash"] });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("deepseek-v4.1-flash", "key-1");
  });

  it("never titles on Claude, even when the account has nothing else", async () => {
    const svc = fakeService({ apiKey: "key-1", catalogLlm: ["claude-sonnet-5-5", "fable-5.1"] });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("m-env", "key-1");
  });

  it("empty catalog → env default LLM model", async () => {
    const svc = fakeService({ conversationModel: null, apiKey: "key-1", catalogLlm: [] });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("m-env", "key-1");
  });

  it("catalog fetch failure → env default LLM model, title still generated", async () => {
    const svc = fakeService({ conversationModel: null, apiKey: "key-1", catalogFails: true });
    const title = await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(title).toBe("测试标题");
    expect(svc.providerFactory.llm).toHaveBeenCalledWith("m-env", "key-1");
  });

  it("uses the env provider when the user has no apiKey; catalog not consulted", async () => {
    const svc = fakeService({ conversationModel: "m-conv", apiKey: null, catalogLlm: ["m-cat-1"] });
    const title = await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(title).toBe("测试标题");
    expect(svc.providerFactory.llm).not.toHaveBeenCalled();
    expect(svc.getUserModelCatalog).not.toHaveBeenCalled();
    expect(svc.getLLMProvider).toHaveBeenCalled();
  });

  it("uses the env provider when no opts are passed (legacy call)", async () => {
    const svc = fakeService({ conversationModel: "m-conv" });
    const title = await svc.generateTitle("c1", "你好");
    expect(title).toBe("测试标题");
    expect(svc.db.getUserApiKey).not.toHaveBeenCalled();
    expect(svc.providerFactory.llm).not.toHaveBeenCalled();
    expect(svc.getLLMProvider).toHaveBeenCalled();
  });
});

describe("generateTitle usage metering", () => {
  it("meters the title call under the model that actually generated it", async () => {
    const svc = fakeService({ apiKey: "key-1", catalogLlm: ["m-cat-1"] });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.usageMeter.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        modelId: "m-cat-1",
        usage: { inputCount: 3, outputCount: 2 },
      })
    );
  });

  it("meters the env-fallback title call under the env model", async () => {
    const svc = fakeService({ apiKey: null });
    await svc.generateTitle("c1", "你好", [], { userId: "u1" });
    expect(svc.usageMeter.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", modelId: "m-env" })
    );
  });
});
