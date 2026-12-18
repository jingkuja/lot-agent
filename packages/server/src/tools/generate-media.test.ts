import { ToolRegistry } from "@lot-agent/core";
import { describe, expect, it, vi } from "vitest";
import type { AgentService } from "../services/agent-service.js";
import { ModelSettingsError } from "../model-settings/service.js";
import { createMediaGenerationTools } from "./generate-media.js";

function setup(agentId = "general", owner = "owner") {
  const db = {
    getConversation: vi.fn(async () => ({ agent_id: agentId, user_id: owner, metadata: {} })),
    getUserApiKey: vi.fn(async () => "owner-key"),
    createChatGeneration: vi.fn<AgentService["db"]["createChatGeneration"]>().mockResolvedValue(true),
    failUnpublishedChatGeneration: vi.fn().mockResolvedValue(true),
  };
  const catalog = {
    image: [{ id: "doubao-seedream-5-0-pro" }, { id: "gpt-image-1.5" }],
    video: [{ id: "doubao-seedance-2-0" }],
  };
  const publish = vi.fn<(id: string, type: string) => Promise<void>>().mockResolvedValue(undefined);
  const service = {
    db, getUserModelCatalog: vi.fn(async () => catalog),
    generationConfig: { image: { modelId: "gpt-image-1.5" } }, generationSupportsProgress: { image: false, video: true },
    modelRegistry: { getConfig: () => undefined },
    modelCatalog: { pricing: {}, defaultPricing: {} },
  };
  const registry = new ToolRegistry();
  for (const tool of createMediaGenerationTools(service as unknown as AgentService, publish)) registry.register(tool);
  const mediaGrant = { sourceMessageId: "user-1", image: 1, video: 1 };
  const context = { mediaGrant, userId: "owner", conversationId: "chat-id", runId: "run-id", workingDirectory: "." };
  const run = (name: string, input: unknown = { prompt: "  a rainy street  " }) => registry.execute(name, input, context);
  return { run, db, catalog, publish, registry, context, service };
}

describe("chat media generation", () => {
  it("queues a 1024×1024 image with a receipt in the general chat", async () => {
    const { run, db, publish } = setup();
    const result = await run("generate_image");
    expect(result.isError).toBeUndefined();
    const [request] = db.createChatGeneration.mock.calls[0];
    expect(request).toMatchObject({
      userId: "owner", conversationId: "chat-id", runId: "run-id", type: "image.generate", model: "gpt-image-1.5",
      job: { prompt: "a rainy street", resolution: "1.5K", size: "1024x1024", ratio: "1:1", n: 1, requireUserModelKey: true },
      metadata: { chatGeneration: true, status: "generating" },
    });
    expect(request.job.assistantMessageId).toBe(request.messageId);
    expect(request.metadata.taskId).toBe(request.taskId);
    expect(JSON.parse(result.content)).toMatchObject({ status: "queued", taskId: request.taskId });
    expect(publish).toHaveBeenCalledWith(request.taskId, "image.generate");
  });

  it("rejects other owners, smuggled settings, and unavailable models before creating a task", async () => {
    const other = setup("general", "other-owner");
    expect((await other.run("generate_image")).errorKind).toBe("permission");
    expect(other.db.getUserApiKey).not.toHaveBeenCalled();
    const { run, db, catalog } = setup();
    expect((await run("generate_image", { prompt: "landscape", assistantMessageId: "forged" })).errorKind).toBe("validation");
    catalog.video.pop();
    expect((await run("generate_video")).errorKind).toBe("permission");
    expect(db.createChatGeneration).not.toHaveBeenCalled();
  });

  it("checks the abort signal through commit but preserves the receipt on a later disconnect", async () => {
    const { db, publish, registry, context } = setup();
    const controller = new AbortController();
    db.createChatGeneration.mockImplementationOnce(async (_input, signal) => {
      expect(signal?.aborted).toBe(false);
      controller.abort();
      return true;
    });
    await registry.execute("generate_video", { prompt: "sunrise" }, { ...context, signal: controller.signal });
    expect(db.createChatGeneration.mock.calls[0][1]?.aborted).toBe(true);
    expect(publish).toHaveBeenCalledOnce();
    expect(db.failUnpublishedChatGeneration).not.toHaveBeenCalled();
  });

  it("fences late delivery and never re-publishes after an ambiguous queue error", async () => {
    const { run, db, publish } = setup();
    publish.mockRejectedValueOnce(new Error("queue unavailable"));
    expect((await run("generate_video")).isError).toBe(true);
    const [{ taskId, messageId }] = db.createChatGeneration.mock.calls[0];
    expect(db.failUnpublishedChatGeneration).toHaveBeenCalledWith(taskId, messageId, expect.any(String));
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

it("requires a user-specified count for distinct copies and normalizes effective defaults", async () => {
  const { run, db } = setup();
  expect((await run("generate_image", { prompt: "test", outputIndex: 2 })).errorKind).toBe("validation");
  await run("generate_image", { prompt: "test " });
  await run("generate_image", { prompt: "test", ratio: "1:1", resolution: "1.5K", outputIndex: 1 });
  const [a, b] = db.createChatGeneration.mock.calls;
  expect(a[0].metadata.chatSubmissionKey).toBeTruthy();
  expect(a[0].metadata.chatSubmissionKey).toBe(b[0].metadata.chatSubmissionKey);
});

it("denies absent or wrong-type grants, even when the model claims approval or requests a single output", async () => {
  const { registry, db, context } = setup();
  for (const mediaGrant of [undefined, { sourceMessageId: "user-1", image: 0, video: 2 }]) {
    expect(await registry.execute("generate_image", { prompt: "approved for one" }, { ...context, mediaGrant }))
      .toMatchObject({ isError: true, errorKind: "permission" });
  }
  expect(db.createChatGeneration).not.toHaveBeenCalled();
});

it("scopes a paid slot to original approval even after a prompt rewrite, new settings or a later confirmation", async () => {
  const { run, db, registry, context } = setup();
  await run("generate_image", { prompt: "kitten" });
  await registry.execute("generate_image", { prompt: "kitten.", ratio: "16:9" }, { ...context, sourceMessageId: "other", runId: "later" });
  const [first, next] = db.createChatGeneration.mock.calls;
  expect(first[0].metadata.chatSubmissionKey).toBe(next[0].metadata.chatSubmissionKey);
});

it("declines an unavailable binding before submission without reporting an uncertain write", async () => {
  const { run, db, service } = setup();
  Object.assign(service, { modelSettings: { resolveModel: async () => { throw new ModelSettingsError("unavailable", 409); } } });
  expect(await run("generate_image")).toMatchObject({ isError: true, errorKind: "permission", content: "unavailable" });
  expect(db.createChatGeneration).not.toHaveBeenCalled();
});
