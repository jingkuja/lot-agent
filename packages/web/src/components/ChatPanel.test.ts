// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { DisplayMessage } from "../hooks/chat-reducer.js";
import { ChatPanel } from "./ChatPanel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const prompt: DisplayMessage = { id: "prompt", role: "user", content: "生成一段 15 秒的短视频" };

it.each(["general", "image", "video"] as const)("offers setup for %s on a fresh installation", (id) => {
  const host = document.createElement("div");
  document.body.append(host);
  const chatRoot = createRoot(host);
  root = chatRoot;
  const onOpenModelSettings = vi.fn();
  const onSend = vi.fn();
  act(() => chatRoot.render(createElement(ChatPanel, {
    agent: { id, type: id, name: id, description: "", defaultModelId: "", toolNames: [] },
    messages: [], activeConversationId: null, isStreaming: false, onSend, onStop: vi.fn(),
    modelCatalog: { llm: [], image: [], video: [] }, onModelChange: vi.fn(), onOpenModelSettings,
  })));
  expect(host.querySelector(".chat-mascot")).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>(".model-setup-trigger")!.click());
  expect(onOpenModelSettings).toHaveBeenCalledWith(id === "general" ? "llm" : id);
  expect(onSend).not.toHaveBeenCalled();
});

function renderVideoChat() {
  const host = document.createElement("div");
  document.body.append(host);
  const chatRoot = createRoot(host);
  root = chatRoot;
  const onSend = vi.fn();
  const onStop = vi.fn();
  const agent = { id: "video", type: "video", name: "视频生成", description: "生成短视频", defaultModelId: "video", toolNames: [] };
  const render = (messages: DisplayMessage[], conversationId = "video-chat", isStreaming = true) => {
    act(() => chatRoot.render(createElement(ChatPanel, {
      messages, onSend, onStop, agent, isStreaming, activeConversationId: conversationId,
    })));
  };
  render([prompt]);
  const list = host.querySelector<HTMLDivElement>(".chat-messages")!;
  let height = 600;
  let top = 300;
  Object.defineProperties(list, {
    clientHeight: { value: 300 },
    scrollHeight: { get: () => height },
    scrollTop: { get: () => top, set: (value: number) => { top = Math.min(value, height - list.clientHeight); } },
  });
  const scrollTo = (position: number) => {
    list.scrollTop = position;
    act(() => { list.dispatchEvent(new Event("scroll")); });
  };
  return { list, render, scrollTo, resize: (value: number) => { height = value; } };
}

function videoProgress(progress: number): DisplayMessage[] {
  return [prompt, {
    id: "video", role: "assistant", content: "",
    generation: { mediaType: "video", status: "generating", progress, supportsProgress: true },
  }];
}

it("preserves the prompt position during video progress updates and completion", () => {
  const { list, render, scrollTo, resize } = renderVideoChat();
  render(videoProgress(10));
  scrollTo(120);

  render(videoProgress(35));
  expect(list.textContent).toContain("视频生成中 35%");
  expect(list.scrollTop).toBe(120);

  resize(800);
  render([prompt, {
    id: "video", role: "assistant", content: "",
    generation: { mediaType: "video", status: "completed", assets: [{ url: "/result.mp4", mime: "video/mp4" }] },
  }], "video-chat", false);
  expect(list.querySelector("video")).not.toBeNull();
  expect(list.scrollTop).toBe(120);
});

it("follows updates again at the bottom and starts another conversation at its latest message", () => {
  const { list, render, scrollTo, resize } = renderVideoChat();
  render(videoProgress(10));
  scrollTo(120);
  scrollTo(300);

  resize(700);
  const messages = videoProgress(50);
  render(messages);
  expect(list.scrollTop).toBe(400);

  scrollTo(120);
  render(messages, "another-video-chat");
  expect(list.scrollTop).toBe(400);
});
