import type { PosterFields, PosterStyle, PosterTemplate } from "@lot-agent/core/poster";
import { DesktopWorkspace, DesktopWorkspaceBar, DesktopApprovalCards } from "./DesktopWorkspace.js";
import { useDesktopWorkspace } from "../hooks/useDesktopWorkspace.js";
import { useI18n } from "../i18n/index.js";
import { useCallback, useLayoutEffect, useRef } from "react";
import type { ComposeLayout, ExportPreset, RedoRequest } from "../lib/image-settings.js";
import { RunRecoveryCard } from "./RunRecoveryCard.js";
import { MessageBubble } from "./MessageBubble.js";
import { InputBox, type InputBoxHandle, type InputMode } from "./InputBox.js";
import type { ImageSettings } from "./MediaSettings.js";
import { TypingDots } from "./TypingDots.js";
import type { DisplayMessage } from "../hooks/useChat.js";
import type { GenerationSettings } from "../hooks/chat-reducer.js";
import type {
  Agent, CatalogModel, ExportPosterHandler, PreviewPosterHandler, RestorePosterHandler,
} from "../api/client.js";
import { INTERACTIVE_TOOL_NAMES, failedInteractiveNames } from "../lib/interactive-tools.js";

interface ChatPanelProps {
  readOnly?: boolean;
  onDraftChange?: (hasDraft: boolean) => void;
  messages: DisplayMessage[];
  imageDraftRevision?: number;
  onSend: NonNullable<React.ComponentProps<typeof InputBox>["onSend"]>;
  onStop: (taskId?: string) => void;
  isStreaming: boolean;
  activeConversationId: string | null;
  hasPendingOperations?: boolean;
  onRegenerate?: () => void;
  /** Called when an assistant reply is clicked, to open the preview. */
  onSelectForPreview?: (content: string) => void;
  agent?: Agent | null;
  inputAbove?: React.ReactNode;
  userName?: string;
  userId?: string;
  modelCatalog?: { llm: CatalogModel[]; image: CatalogModel[]; video: CatalogModel[] };
  selectedModel?: string | null;
  onModelChange?: (id: string) => void;
  onSwitchMode?: (mode: "image" | "video") => void;
  onExitMediaMode?: () => void;
  onOpenModelSettings?: (category: "llm" | "image" | "video") => void;
  onRedownloadGeneration?: (messageId: string, mediaType: "image" | "video") => void;
  onComposeGeneration?: (messageId: string, layout: ComposeLayout, gap: boolean) => Promise<string | undefined>;
  onRedoGeneration?: (messageId: string, request: RedoRequest) => Promise<string | undefined>;
  onExportGeneration?: (messageId: string, preset: ExportPreset, names: string[], compositeNames: string[]) => Promise<string | undefined>;
  onEditPoster?: (
    messageId: string, index: number, fields: PosterFields, template: PosterTemplate, style?: PosterStyle,
    titleOptions?: { titleLines?: string[]; manualTitleLines?: boolean },
  ) => Promise<string | undefined>;
  onPreviewPoster?: PreviewPosterHandler;
  onRestorePoster?: RestorePosterHandler;
  onExportPoster?: ExportPosterHandler;
  onWhiteBackground?: (messageId: string, index: number, restore: boolean) => Promise<string | undefined>;
  onEditImage?: (prompt: string, imageUrl: string, settings?: ImageSettings) => void;
  emptyDashboard?: React.ReactNode;
}

/** 按本地时间返回问候语：早上好 / 下午好 / 晚上好。 */
function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "早上好";
  if (h < 18) return "下午好";
  return "晚上好";
}

export function ChatPanel({
  readOnly,
  activeConversationId,
  hasPendingOperations,
  messages,
  onSend,
  imageDraftRevision,
  onStop,
  isStreaming,
  onRegenerate,
  onSelectForPreview,
  agent,
  inputAbove,
  onDraftChange,
  modelCatalog,
  selectedModel,
  onModelChange,
  onSwitchMode,
  onExitMediaMode,
  onOpenModelSettings,
  onRedownloadGeneration,
  onComposeGeneration,
  onRedoGeneration,
  onExportGeneration,
  onEditPoster,
  onPreviewPoster,
  onRestorePoster,
  onExportPoster,
  onWhiteBackground,
  onEditImage,
  emptyDashboard,
}: ChatPanelProps) {
  const { t } = useI18n();
  const desktopControl = useDesktopWorkspace(activeConversationId, !readOnly && agent?.id === "general");
  const pendingApprovalId = desktopControl.state?.approvals[0]?.id;
  const messagesRef = useRef<HTMLDivElement>(null);
  const followLatestRef = useRef(true);
  const scrollConversationRef = useRef(activeConversationId);
  const inputRef = useRef<InputBoxHandle>(null);

  const last = messages[messages.length - 1];
  const awaitingResponse =
    isStreaming && (!last || last.role === "user" || last.role === "tool");

  useLayoutEffect(() => {
    const list = messagesRef.current;
    if (scrollConversationRef.current !== activeConversationId || !list) {
      followLatestRef.current = true;
      scrollConversationRef.current = activeConversationId;
    }
    if (list && followLatestRef.current) list.scrollTop = list.scrollHeight;
  }, [activeConversationId, messages, awaitingResponse, pendingApprovalId]);

  const handleSend = useCallback<ChatPanelProps["onSend"]>((...args) => {
    followLatestRef.current = true;
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    return onSend(...args);
  }, [onSend]);

  const lastUserIndex = messages.map((message) => message.role).lastIndexOf("user");
  const replies = messages.slice(lastUserIndex + 1);
  // An empty cancellation after a retry must not hide the previous answer's action.
  const lastAssistantId = replies.reverse().find(m => m.role === "assistant" && !m.isStreaming && m.content && !m.toolCalls?.length)?.id;
  const hasProtectedAction = replies.some(m => m.generation?.background || m.runStatus === "unknown_outcome");

  const isEmpty = messages.length === 0 && !hasPendingOperations;
  const agentKind = agent?.type || agent?.id;
  const mode: InputMode =
    agentKind === "image"
      ? "image"
      : agentKind === "video"
        ? "video"
        : "default";

  const editImage = mode === "image" && !readOnly && onEditImage
    ? async (imageUrl: string, prompt: string, original?: GenerationSettings): Promise<string | void> => {
      if (isStreaming) return "当前有任务正在进行，请完成后再修改";
      const prepared = await inputRef.current?.prepareImageSend(original, imageUrl) ?? {};
      if (prepared.error) return prepared.error;
      onEditImage(prompt, imageUrl, prepared.settings);
    }
    : undefined;

  const modelList =
    mode === "image"
      ? modelCatalog?.image
      : mode === "video"
        ? modelCatalog?.video
        : modelCatalog?.llm;

  const inputEl = readOnly ? (
    <p className="feishu-transcript-hint">
      {t("飞书任务与结果会自动同步到此处。请在飞书私聊机器人发送任务，输入 /cancel 可取消任务。")}
    </p>
  ) : (
    <>
      {inputAbove && <div className="input-switcher">{inputAbove}</div>}
      <DesktopWorkspaceBar disabled={isStreaming} control={desktopControl} />
      <InputBox
        key={mode === "image" || mode === "video" ? imageDraftRevision : undefined}
        ref={inputRef}
        toolbarStart={<DesktopWorkspace key={activeConversationId ?? "new"} disabled={isStreaming} control={desktopControl} />}
        onDraftChange={onDraftChange}
        onSend={handleSend}
        onStop={onStop}
        disabled={isStreaming}
        autoFocus={isEmpty}
        mode={mode}
        models={modelList ?? []}
        selectedModel={selectedModel ?? null}
        onModelChange={onModelChange}
        onExitMode={isEmpty ? onExitMediaMode : undefined}
        onOpenModelSettings={onOpenModelSettings}
      />
    </>
  );

  const emptyHeroTitle = mode === "image"
    ? "描述您想创作的画面"
    : mode === "video"
      ? "描述您想生成的视频"
      : "有什么可以帮您？";

  const emptyGreeting = (
    <header className="chat-empty-header">
      <p className="chat-empty-greeting">{t(timeGreeting())}</p>
      <h1 className="chat-empty-title">{t(emptyHeroTitle)}</h1>
    </header>
  );

  const quickActions = mode === "default" && !readOnly && (
    <div className="chat-quick-actions" aria-label={t("快捷功能")}>
      <button type="button" className="chat-quick-chip" onClick={() => onSwitchMode?.("image")}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m21 15-4.5-4.5L6 20" />
        </svg>
        <span>{t("创建图片")}</span>
      </button>
      <button type="button" className="chat-quick-chip" onClick={() => onSwitchMode?.("video")}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5" width="14" height="14" rx="3" />
          <path d="m17 10 4-2.5v9L17 14" />
        </svg>
        <span>{t("创建视频")}</span>
      </button>
      <button
        type="button"
        className="chat-quick-chip"
        onClick={() => inputRef.current?.setPrompt?.(t("帮我制作一份 PPT，主题是："))}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="13" rx="2" />
          <path d="M8 21h8M12 17v4" />
        </svg>
        <span>{t("制作 PPT")}</span>
      </button>
      <button
        type="button"
        className="chat-quick-chip"
        onClick={() => inputRef.current?.setPrompt?.(t("请帮我对比这两份合同的条款、金额与风险差异："))}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6M9 14l2 2 4-4" />
        </svg>
        <span>{t("合同对比")}</span>
      </button>
    </div>
  );

  const emptyMedia = isEmpty && (mode === "image" || mode === "video");
  if (isEmpty && !emptyMedia) {
    if (emptyDashboard) {
      return (
        <div className="chat-panel chat-panel--empty chat-panel--digital-home">
          <div className="digital-home-scroll">
            {emptyDashboard}
            <div className="input-area input-area--digital-home">{inputEl}</div>
          </div>
        </div>
      );
    }
    return (
      <div className="chat-panel chat-panel--empty">
        <div className="chat-empty-hero">
          {emptyGreeting}
          <div className="input-area input-area--centered">{inputEl}</div>
          {quickActions}
        </div>
      </div>
    );
  }

  return (
    <div className={emptyMedia ? "chat-panel chat-panel--empty" : "chat-panel"}>
      {!emptyMedia && (
        <div
          className="chat-messages"
          ref={messagesRef}
          onScroll={({ currentTarget: list }) => {
            followLatestRef.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 2;
          }}
        >
          {messages.map((msg, i) => {
            const hasInteractive =
              msg.role === "assistant" &&
              !!msg.toolCalls?.some((tc) => INTERACTIVE_TOOL_NAMES.includes(tc.name));
            const askAnswer = hasInteractive
              ? messages.slice(i + 1).find((m) => m.role === "user")?.content
              : undefined;
            const failedTools = hasInteractive ? failedInteractiveNames(messages, i) : [];
            return (
              <MessageBubble
                key={msg.id}
                message={msg}
                onRegenerate={
                  msg.id === lastAssistantId && messages[lastUserIndex]?.dbId && !isStreaming && !hasProtectedAction ? onRegenerate : undefined
                }
                onSelectForPreview={onSelectForPreview}
                onQuickReply={isStreaming || readOnly ? undefined : (text) => { void handleSend(text, []); }}
                askAnswer={askAnswer}
                askInteractive={hasInteractive && askAnswer === undefined && !isStreaming}
                failedToolNames={failedTools}
                onRedownloadGeneration={onRedownloadGeneration}
                onComposeGeneration={readOnly ? undefined : onComposeGeneration}
                onRedoGeneration={readOnly ? undefined : onRedoGeneration}
                onExportGeneration={onExportGeneration}
                onEditPoster={readOnly ? undefined : onEditPoster}
                onPreviewPoster={readOnly ? undefined : onPreviewPoster}
                onRestorePoster={readOnly ? undefined : onRestorePoster}
                onExportPoster={onExportPoster}
                onWhiteBackground={readOnly ? undefined : onWhiteBackground}
                onEditImage={editImage}
                onCancelGeneration={onStop}
              />
            );
          })}
          {hasPendingOperations && activeConversationId && (
            <div className="message-wrapper message-assistant">
              <div className="message-wrapper-inner">
                <RunRecoveryCard key={activeConversationId} conversationId={activeConversationId} />
              </div>
            </div>
          )}
          {awaitingResponse && (
            <div className="message-wrapper message-assistant">
              <div className="message-wrapper-inner">
                <TypingDots />
              </div>
            </div>
          )}
          <DesktopApprovalCards control={desktopControl} />
        </div>
      )}
      <div className={emptyMedia ? "chat-empty-hero" : "chat-composer"}>
        {emptyMedia && emptyGreeting}
        <div className={`input-area${emptyMedia ? " input-area--centered" : ""}`}>{inputEl}</div>
      </div>
    </div>
  );
}
