// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api, type StoredMessage } from "../api/client.js";
import { useChat } from "./useChat.js";

vi.mock("../api/client.js", () => ({
  ApiClientError: class extends Error {},
  api: {
    generate: vi.fn(), getImageSubmission: vi.fn(), cancelTask: vi.fn(), getTask: vi.fn(), uploadFile: vi.fn(),
    getConversation: vi.fn(), sendMessage: vi.fn(), regenerate: vi.fn(),
  },
}));
vi.mock("../lib/notify.js", () => ({ showAlert: vi.fn(), notifyDesktop: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let chat: ReturnType<typeof useChat>;
function Harness({ cid }: { cid: string }) { chat = useChat(cid); return null; }
function mount(cid = "chat") {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(Harness, { cid })));
}
afterEach(() => { act(() => root?.unmount()); document.body.replaceChildren(); vi.resetAllMocks(); });
const response = {
  taskId: "task", userMessage: { id: "user" },
  assistantMessage: { id: "assistant", role: "assistant" as const, status: "generating",
    metadata: { mediaType: "image" as const, status: "generating", supportsProgress: false } },
};

it.each(["image", "video"] as const)("submits the raw %s model ID and provider selection separately", async mediaType => {
  vi.mocked(api.generate).mockResolvedValue(response);
  vi.mocked(api.getTask).mockResolvedValue({ id: "task", status: "cancelled" } as Awaited<ReturnType<typeof api.getTask>>);
  mount();
  await act(async () => {
    await chat.generateMedia("product", mediaType, {}, [], { modelId: "shared", providerId: "second" });
  });
  expect(vi.mocked(api.generate).mock.calls[0][1]).toMatchObject({ mediaType, model: "shared", providerId: "second" });
});

it("cancels a late accepted task and continues polling even when cancellation fails", async () => {
  let accept!: (value: typeof response) => void;
  vi.mocked(api.generate).mockReturnValue(new Promise(resolve => { accept = resolve; }));
  vi.mocked(api.cancelTask).mockRejectedValue(new Error("offline"));
  vi.mocked(api.getTask).mockResolvedValue({ id: "task", status: "cancelled" } as Awaited<ReturnType<typeof api.getTask>>);
  mount();
  let pending!: ReturnType<typeof chat.generateMedia>;
  await act(async () => { pending = chat.generateMedia("product", "image", {}, [], undefined, [], "request-123456789"); });
  await act(async () => { await chat.stop(); });
  expect(vi.mocked(api.generate).mock.calls[0][2]?.aborted).toBe(false);
  await act(async () => { accept(response); await pending; });
  expect(api.cancelTask).toHaveBeenCalledWith("task");
  expect(api.getTask).toHaveBeenCalledWith("task");
  expect(chat.messages.filter(message => message.role === "assistant")).toHaveLength(1);
});

it("checks an ambiguous stopped submission read-only without another POST or duplicate bubbles", async () => {
  vi.mocked(api.generate).mockRejectedValue(new Error("lost response"));
  vi.mocked(api.getImageSubmission).mockResolvedValue(response);
  vi.mocked(api.getTask).mockResolvedValue({ id: "task", status: "cancelled" } as Awaited<ReturnType<typeof api.getTask>>);
  mount();
  await act(async () => { expect(await chat.generateMedia("product", "image", {}, [], undefined, [], "request-123456789")).toBe("unknown"); });
  await act(async () => { await chat.stop(); });
  await act(async () => { expect(await chat.generateMedia("product", "image", {}, [], undefined, [], "request-123456789")).toBe("accepted"); });
  expect(api.generate).toHaveBeenCalledTimes(1);
  expect(api.getImageSubmission).toHaveBeenCalledWith("chat", "request-123456789");
  expect(api.cancelTask).toHaveBeenCalledWith("task");
  expect(chat.messages).toHaveLength(2);
});

it("does not cancel a background task merely because the conversation changes", async () => {
  let accept!: (value: typeof response) => void;
  vi.mocked(api.generate).mockReturnValue(new Promise(resolve => { accept = resolve; }));
  mount();
  let pending!: ReturnType<typeof chat.generateMedia>;
  await act(async () => { pending = chat.generateMedia("product", "image"); });
  act(() => { chat.clear(); root.render(createElement(Harness, { cid: "other" })); });
  await act(async () => { accept(response); await pending; });
  expect(api.cancelTask).not.toHaveBeenCalled();
  expect(api.getTask).not.toHaveBeenCalled();
  expect(chat.messages).toHaveLength(0);
});

it("resumes both chat media cards and cancels one without interrupting the text turn", async () => {
  type Task = Awaited<ReturnType<typeof api.getTask>>;
  let completeVideo!: (value: Task) => void;
  const stored = (id: string, role: string, content = "", metadata?: StoredMessage["metadata"]): StoredMessage => ({
    id, conversation_id: "chat", role, content, tool_calls: null, tool_call_id: null, created_at: "", metadata,
  });
  vi.mocked(api.getConversation).mockResolvedValue({
    id: "chat", title: "Media chat", agent_id: "general", created_at: "", updated_at: "",
    messages: [
      stored("previous-user", "user", "Make an image"),
      stored("previous-image", "assistant", "", { kind: "generation", chatGeneration: true, mediaType: "image", status: "completed" }),
      stored("previous-reply", "assistant", "Image queued"),
      stored("user", "user", "Make an image and a video"),
      ...["image", "video"].map(mediaType => stored(`${mediaType}-message`, "assistant", "", {
        kind: "generation", chatGeneration: true, mediaType, taskId: `${mediaType}-task`, status: "generating",
      })),
      stored("tool-result", "tool", "Queued"),
      stored("reply", "assistant", "已提交生成，请查看生成卡片。"),
    ],
  });
  vi.mocked(api.getTask).mockImplementation(taskId => taskId === "image-task"
    ? Promise.resolve({ status: "succeeded", output: { assets: [{ url: "/image.png", mime: "image/png" }] } } as Task)
    : new Promise(resolve => { completeVideo = resolve; }));
  mount();
  await act(async () => { await chat.loadMessages("chat"); });
  expect(chat.isStreaming).toBe(false);
  expect(chat.messages.map(message => message.id)).toEqual([
    "previous-user", "previous-reply", "previous-image", "user", "tool-result", "reply", "image-message", "video-message",
  ]);
  expect(chat.messages.slice(-2).map(message => message.generation?.status)).toEqual(["completed", "generating"]);
  await act(async () => { chat.send("Follow-up question"); });
  const controller = vi.mocked(api.sendMessage).mock.calls[0][4];
  await act(async () => { await chat.stop("video-task"); completeVideo({ status: "cancelled" } as Task); });
  expect(api.cancelTask).toHaveBeenCalledTimes(1);
  expect(api.cancelTask).toHaveBeenCalledWith("video-task");
  expect(controller?.signal.aborted).toBe(false);
  expect(chat.isStreaming).toBe(true);
  expect(chat.messages.find(message => message.id === "video-message")?.generation?.status).toBe("cancelled");
});

function transcript() {
  return {
    id: "chat", title: "chat", agent_id: "general", created_at: "", updated_at: "",
    messages: ["u1", "a1"].map(id => ({
      id, conversation_id: "chat", role: id === "u1" ? "user" : "assistant", content: id,
      created_at: "", tool_calls: null, tool_call_id: null,
    })),
  };
}

it("never regenerates the previous question while the latest source ID is pending, or replaces a newer send", async () => {
  let complete!: (data: ReturnType<typeof transcript>) => void;
  vi.mocked(api.getConversation).mockResolvedValueOnce(transcript()).mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  mount();
  await act(async () => chat.loadMessages("chat"));
  await act(async () => chat.send("u2"));
  const push = vi.mocked(api.sendMessage).mock.calls[0][2];
  await act(async () => {
    await push({ type: "text", content: "a2" });
    await push({ type: "done", status: "completed" });
    await push({ type: "stream_end" });
  });
  await act(async () => chat.regenerate());
  expect(api.regenerate).not.toHaveBeenCalled();
  expect(api.sendMessage).toHaveBeenCalledTimes(1);
  await act(async () => chat.send("u3"));
  await act(async () => complete(transcript()));
  expect(chat.messages.at(-1)?.content).toBe("u3");
});

it("submits regeneration as a single turn bound to the original conversation and source", async () => {
  vi.mocked(api.getConversation).mockResolvedValue(transcript());
  mount();
  await act(async () => chat.loadMessages("chat"));
  await act(async () => {
    void chat.regenerate();
    void chat.regenerate();
    chat.clear();
    root.render(createElement(Harness, { cid: "other" }));
  });
  expect(api.regenerate).not.toHaveBeenCalled();
  expect(api.sendMessage).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.sendMessage).mock.calls[0]).toEqual([
    "chat", "u1", expect.any(Function), [], expect.any(AbortController), { regenerateFrom: "u1" },
  ]);
  expect(chat.messages).toHaveLength(0);
});

it("preserves the previous answer and the local failure if regeneration fails before a saved reply", async () => {
  vi.mocked(api.getConversation).mockResolvedValue({ ...transcript(), model: "shared", provider: "second" });
  mount();
  await act(async () => chat.loadMessages("chat"));
  expect(chat.conversationProvider).toBe("second");
  await act(async () => chat.regenerate());
  const push = vi.mocked(api.sendMessage).mock.calls[0][2];
  await act(async () => {
    await push({ type: "error", message: "unavailable" });
    await push({ type: "stream_end" });
  });
  expect(chat.messages.map(m => m.content)).toEqual(["u1", "a1", expect.stringContaining("unavailable")]);
  expect(chat.isStreaming).toBe(false);
});

it("keeps a preparation error visible and immediately retries the saved user message", async () => {
  mount();
  await act(async () => chat.send("new question"));
  const push = vi.mocked(api.sendMessage).mock.calls[0][2];
  await act(async () => {
    await push({ type: "error", message: "model unavailable" });
    await push({ type: "stream_end", userMessageId: "saved" });
  });
  expect(chat.messages.map(m => m.content)).toEqual(["new question", expect.stringContaining("model unavailable")]);
  expect(chat.messages[0]).toMatchObject({ dbId: "saved", conversationId: "chat" });
  await act(async () => chat.regenerate());
  expect(vi.mocked(api.sendMessage).mock.calls[1][5]).toEqual({ regenerateFrom: "saved" });
});

it("uses the stable source ID across consecutive replacements before snapshots arrive", async () => {
  let complete!: (data: ReturnType<typeof transcript>) => void;
  vi.mocked(api.getConversation).mockResolvedValueOnce(transcript())
    .mockReturnValueOnce(new Promise(resolve => { complete = resolve; }))
    .mockReturnValueOnce(new Promise(() => {}));
  mount();
  await act(async () => chat.loadMessages("chat"));
  for (const [i, answer] of ["first", "second"].entries()) {
    await act(async () => chat.regenerate());
    const call = vi.mocked(api.sendMessage).mock.calls[i];
    expect(call[5]).toEqual({ regenerateFrom: "u1" });
    await act(async () => {
      if (i === 1) complete(transcript());
      await call[2]({ type: "text", content: answer });
      await call[2]({ type: "done", status: "completed" });
      await call[2]({ type: "stream_end", userMessageId: "u1" });
    });
    expect(chat.messages.map(m => m.content)).toEqual(["u1", answer]);
    expect(chat.isStreaming).toBe(false);
  }
});

it("keeps the previous answer and ignores a cancelled attempt's late events during the next retry", async () => {
  vi.mocked(api.getConversation).mockResolvedValue(transcript());
  mount();
  await act(async () => chat.loadMessages("chat"));
  await act(async () => chat.regenerate());
  const first = vi.mocked(api.sendMessage).mock.calls[0];
  await act(async () => first[2]({ type: "text", content: "partial" }));
  await act(async () => chat.stop());
  expect(first[4]?.signal.aborted).toBe(true);
  expect(chat.messages.at(-1)).toMatchObject({ content: "partial", isStreaming: false, runStatus: "cancelled" });
  await act(async () => chat.regenerate());
  await act(async () => {
    await first[2]({ type: "text", content: "late" });
    await first[2]({ type: "done", status: "completed" });
    await first[2]({ type: "stream_end", userMessageId: "u1" });
  });
  expect(chat.isStreaming).toBe(true);
  expect(chat.messages.map(m => m.content)).toEqual(["u1", "a1", "partial"]);
  expect(vi.mocked(api.sendMessage).mock.calls[1][5]).toEqual({ regenerateFrom: "u1" });
});
