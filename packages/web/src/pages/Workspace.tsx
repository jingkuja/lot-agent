import { useI18n } from "../i18n/index.js";
import { useEffect, useCallback, useRef, useState, useMemo, type ReactNode } from "react";
import { Sidebar, type SidebarMode } from "../components/Sidebar.js";
import { ChatPanel } from "../components/ChatPanel.js";
import { BrandHeader } from "../components/BrandHeader.js";
import { PreviewPanel } from "../components/PreviewPanel.js";
import { ArtifactGallery, type Artifact } from "../components/ArtifactGallery.js";
import { LlmModelRequiredModal } from "../components/LlmModelRequiredModal.js";
import { useConversations } from "../hooks/useConversations.js";
import { useChat } from "../hooks/useChat.js";
import { useAgents } from "../hooks/useAgents.js";
import type { ModelCatalog } from "../hooks/useModels.js";
import { useDesktopShortcuts } from "../hooks/useDesktopShortcuts.js";
import { ModelSettingsModal, type ModelSettingsCategory } from "../components/ModelSettingsModal.js";
import { api, type Conversation, type PickedFile } from "../api/client.js";
import { showAlert } from "../lib/notify.js";
import { GENERAL_ID } from "../lib/agent-order.js";
import { EMPTY_SELECTED, groupForKind, pickerModels, pickerSelection, selectedOption } from "../lib/model-defaults.js";
import { visibleImageModels, visibleVideoModels } from "../lib/model-filter.js";

/** Below this width the sidebar overlays the main area instead of sitting beside it. */
const NARROW_SCREEN = "(max-width: 760px)";

/** What a product built on the Workspace can see and do from its slots. */
export interface WorkspaceContext {
  conversations: Conversation[];
  activeConversation?: Conversation;
  activeConversationId: string | null;
  isStreaming: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  newConversation: () => void;
  openConversation: (id: string) => void;
  deleteConversation: (id: string) => void;
  refreshConversations: () => void;
  send: (prompt: string) => void;
  llmModelId: string | null;
}

type WorkspaceSlot = (context: WorkspaceContext) => ReactNode;

interface WorkspaceProps {
  modelCatalog: ModelCatalog;
  onReloadModels?: () => void;
  /** Agents with their own product entry, kept out of the launcher. */
  hiddenAgentIds?: string[];
  /** Serves this one Agent: no launcher, and the sidebar slot replaces the conversation list. */
  lockedAgentId?: string;
  /** Sent when a conversation is created; the server decides what it means. */
  newConversationScope?: string;
  /** A change starts a new chat unless keepConversation holds for the open one. */
  resetKey?: string;
  keepConversation?: (conversation: Conversation | undefined) => boolean;
  sidebar?: WorkspaceSlot;
  inputAbove?: WorkspaceSlot;
  emptyDashboard?: WorkspaceSlot;
  /** A page over the chat. The chat stays mounted beneath it, so its draft and stream survive. */
  overlay?: WorkspaceSlot;
  /** Runs as soon as the user sends, before anything is created. */
  onSendStart?: () => void;
  /** Runs once the conversation exists, before the message goes out. */
  beforeDispatch?: (conversationId: string) => Promise<void>;
  onActiveConversationChange?: (id: string | null) => void;
  requestedConversationId?: string | null;
  onRequestedConversationHandled?: () => void;
}

function toSidebarMode(agentKind: string | undefined): SidebarMode {
  if (agentKind === "image") return "image";
  if (agentKind === "video") return "video";
  return "general";
}

export function Workspace({
  modelCatalog,
  onReloadModels,
  hiddenAgentIds,
  lockedAgentId,
  newConversationScope,
  resetKey,
  keepConversation,
  sidebar,
  inputAbove,
  emptyDashboard,
  overlay,
  onSendStart,
  beforeDispatch,
  onActiveConversationChange,
  requestedConversationId,
  onRequestedConversationHandled,
}: WorkspaceProps) {
  const { t } = useI18n();
  const { agents } = useAgents(true);
  const isLocked = Boolean(lockedAgentId);
  const assistantAgents = useMemo(
    () => agents.filter((agent) => !hiddenAgentIds?.includes(agent.id)),
    [agents, hiddenAgentIds]
  );
  const lockedAgent = agents.find((agent) => agent.id === lockedAgentId) ?? null;

  const orderedAgents = useMemo(() => {
    if (isLocked) return lockedAgent ? [lockedAgent] : [];
    const general = assistantAgents.find((a) => a.type === "general" || a.id === GENERAL_ID);
    if (!general) return assistantAgents;
    return [general, ...assistantAgents.filter((a) => a !== general)];
  }, [assistantAgents, lockedAgent, isLocked]);

  const defaultAgentId = lockedAgentId ?? orderedAgents[0]?.id ?? GENERAL_ID;
  const [activeAgentId, setActiveAgentId] = useState(defaultAgentId);

  // newAgentId: page-only "new chat" state. No server conversation exists yet.
  // null = viewing a real conversation; string = pending new chat for that agent.
  const [newAgentId, setNewAgentId] = useState<string | null>(null);

  const {
    conversations,
    activeId,
    setActiveId,
    remove,
    loadingMore,
    hasMore,
    loadMore,
    refresh,
    updateTitle,
    addLocal,
  } = useConversations();

  const openConversation = conversations.find((c) => c.id === activeId);
  const openAgentId =
    newAgentId ??
    openConversation?.agent_id ??
    activeAgentId;
  const openAgent = agents.find((a) => a.id === openAgentId) ?? lockedAgent;
  const activeMode = toSidebarMode(openAgent?.type || openAgent?.id);

  const [artifacts] = useState<Artifact[]>([]);
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.matchMedia?.(NARROW_SCREEN).matches ?? false);
  useEffect(() => {
    const screen = window.matchMedia?.(NARROW_SCREEN);
    const onChange = () => { if (screen?.matches) setSidebarCollapsed(true); };
    screen?.addEventListener?.("change", onChange);
    return () => screen?.removeEventListener?.("change", onChange);
  }, []);
  useEffect(() => {
    if (window.matchMedia?.(NARROW_SCREEN).matches) setSidebarCollapsed(true);
  }, [openAgentId, activeId]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);
  const [modelSettingsCategory, setModelSettingsCategory] = useState<ModelSettingsCategory>("llm");
  const [llmRequiredOpen, setLlmRequiredOpen] = useState(false);
  const creatingConversation = useRef(false);
  const [isCreatingConversation, setIsCreatingConversation] = useState(false);

  const openModelSettings = useCallback((category: ModelSettingsCategory = "llm") => {
    setModelSettingsCategory(category);
    setModelSettingsOpen(true);
  }, []);

  const handleStreamEnd = useCallback(() => {
    refresh();
  }, [refresh]);

  const activeIdRef = useRef(activeId);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;

  const handleTitle = useCallback(
    (conversationId: string, title: string) => {
      updateTitle(conversationId, title);
      if (conversationId === activeIdRef.current) {
        const conv = conversationsRef.current.find((c) => c.id === conversationId);
        if (conv) setActiveAgentId(conv.agent_id || defaultAgentId);
      }
    },
    [updateTitle, defaultAgentId]
  );

  const {
    channel, messages, conversationModel, conversationProvider, hasPendingOperations, send, stop, isStreaming, loadMessages, clear,
    regenerate, generateMedia, redownloadGeneration, composeGeneration, redoGenerationImages, exportGeneration,
    editPoster, previewPoster, restorePoster, exportPoster, whiteBackground,
  } = useChat(activeId, handleStreamEnd, activeIdRef, handleTitle);

  const [selectedModels, setSelectedModels] = useState(EMPTY_SELECTED);
  const pickerCatalog = useMemo(() => ({
    llm: pickerModels(modelCatalog.llm),
    image: pickerModels(visibleImageModels(modelCatalog.image), t),
    video: pickerModels(visibleVideoModels(modelCatalog.video)),
  }), [modelCatalog, t]);
  const selectedMedia = useMemo(() => ({
    image: selectedOption(pickerCatalog.image, selectedModels.image, modelCatalog.defaults?.image_default),
    video: selectedOption(pickerCatalog.video, selectedModels.video, modelCatalog.defaults?.video_default),
  }), [pickerCatalog, selectedModels, modelCatalog.defaults]);
  const defaultLlm = modelCatalog.defaults?.llm_default;
  const boundModel = newAgentId ? defaultLlm?.modelId : conversationModel ?? openConversation?.model;
  const boundProvider = newAgentId ? defaultLlm?.providerId : conversationProvider ?? openConversation?.provider;
  const [llmPick, setLlmPick] = useState<{ conversationId: string | null; key: string }>();
  const llmKey = llmPick && llmPick.conversationId === activeId
    ? llmPick.key
    : pickerSelection(pickerCatalog.llm, boundModel, modelCatalog.defaults ? boundProvider : null);
  const selectedLlm = pickerCatalog.llm.find(m => m.id === llmKey);
  const choice = useMemo(() => selectedLlm && ({
    modelId: selectedLlm.modelId, providerId: modelCatalog.defaults ? selectedLlm.provider : undefined,
  }), [selectedLlm, modelCatalog.defaults]);

  const prevActiveId = useRef<string | null>(null);
  useEffect(() => {
    if (activeId !== prevActiveId.current) {
      prevActiveId.current = activeId;
      setPreviewContent(null);
    }
  }, [activeId]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const didInit = useRef(false);
  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    setNewAgentId(defaultAgentId);
  }, [defaultAgentId]);

  const [newProjectId, setNewProjectId] = useState<string | null>(null);
  const linkedAgentId = useRef(isLocked ? null : new URLSearchParams(window.location.search).get("agent"));

  const [imageDraftRevision, setImageDraftRevision] = useState(0);
  const handleStartNewChat = useCallback(
    (agentId: string) => {
      if (creatingConversation.current) return;
      setActiveAgentId(agentId);
      setImageDraftRevision((value) => value + 1);
      setNewProjectId(null);
      setNewAgentId(agentId);
      setLlmPick(undefined);
      activeIdRef.current = null;
      setActiveId(null);
      clear();
      setPreviewContent(null);
    },
    [setActiveId, clear]
  );

  const previousResetKey = useRef(resetKey);
  useEffect(() => {
    const previous = previousResetKey.current;
    previousResetKey.current = resetKey;
    if (!lockedAgentId || previous === resetKey || keepConversation?.(openConversation)) return;
    handleStartNewChat(lockedAgentId);
  }, [resetKey, handleStartNewChat, lockedAgentId, keepConversation, openConversation]);

  useDesktopShortcuts({
    onNewChat: () => handleStartNewChat(openAgentId),
  });

  useEffect(() => {
    const agentId = linkedAgentId.current;
    if (!agentId || !assistantAgents.some((agent) => agent.id === agentId)) return;
    linkedAgentId.current = null;
    handleStartNewChat(agentId);
  }, [assistantAgents, handleStartNewChat]);

  const handleSelect = useCallback(
    (id: string) => {
      if (creatingConversation.current || id === activeId) return;
      const conv = conversations.find((c) => c.id === id);
      if (conv) setActiveAgentId(conv.agent_id || defaultAgentId);
      setNewAgentId(null);
      activeIdRef.current = id;
      setLlmPick(undefined);
      setActiveId(id);
      setImageDraftRevision((value) => value + 1);
      clear();
      loadMessages(id);
      setPreviewContent(null);
    },
    [conversations, activeId, defaultAgentId, setActiveId, loadMessages, clear]
  );

  const handledConversationRequest = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedConversationId) {
      handledConversationRequest.current = null;
      return;
    }
    if (!isLocked || handledConversationRequest.current === requestedConversationId) return;
    handledConversationRequest.current = requestedConversationId;
    handleSelect(requestedConversationId);
    onRequestedConversationHandled?.();
  }, [handleSelect, isLocked, onRequestedConversationHandled, requestedConversationId]);

  useEffect(() => {
    onActiveConversationChange?.(activeId);
  }, [activeId, onActiveConversationChange]);

  const createNewConversation = useCallback(async (): Promise<string | null> => {
    if (!newAgentId || creatingConversation.current) return null;
    const featureScope = newAgentId === lockedAgentId ? newConversationScope : undefined;
    creatingConversation.current = true;
    setIsCreatingConversation(true);
    let conv;
    try {
      const llm = newAgentId !== "image" && newAgentId !== "video" && choice?.providerId ? choice : undefined;
      conv = await api.createConversation(undefined, newAgentId, featureScope, newProjectId ?? undefined, llm);
      if (newAgentId === GENERAL_ID) await window.lotDesktop?.bindLocalPermission(conv.id);
    } catch (error) {
      showAlert(error instanceof Error ? t(error.message) : String(error));
      return null;
    } finally {
      creatingConversation.current = false;
      setIsCreatingConversation(false);
    }
    activeIdRef.current = conv.id;
    setLlmPick(prev => prev && { ...prev, conversationId: conv.id });
    setActiveId(conv.id);
    setNewAgentId(null);
    addLocal(conv);
    return conv.id;
  }, [newAgentId, newProjectId, lockedAgentId, newConversationScope, setActiveId, addLocal, choice, t]);

  const doSend = useCallback(
    async (
      content: string,
      files: PickedFile[] = [],
      settings?: unknown,
      requestId?: string,
    ) => {
      if (!newAgentId && activeIdRef.current !== activeId) return "rejected" as const;
      const kind = openAgent?.type || openAgent?.id;
      if (kind !== "image" && kind !== "video" && modelCatalog.llm.length === 0) {
        setLlmRequiredOpen(true);
        return "rejected" as const;
      }
      if (!(kind === "image" || kind === "video" ? selectedMedia[kind] : choice)) {
        showAlert(t("所选模型已失效或存在同名模型，请重新选择。"));
        return "rejected" as const;
      }
      const dispatch = () => {
        if (kind === "image" || kind === "video") {
          const target = selectedMedia[kind]!;
          const model = { modelId: target.modelId, providerId: modelCatalog.defaults ? target.provider : undefined };
          return generateMedia(content, kind, settings, files, model, [], requestId);
        }
        send(content, files, choice);
      };
      if (newAgentId) {
        if (creatingConversation.current) return;
        onSendStart?.();
        const id = await createNewConversation();
        if (!id) return "rejected" as const;
        await beforeDispatch?.(id);
        if (activeIdRef.current !== id) return;
        return dispatch();
      }
      onSendStart?.();
      const id = activeIdRef.current;
      if (id) await beforeDispatch?.(id);
      if (activeIdRef.current !== id) return;
      return dispatch();
    },
    [activeId, newAgentId, send, generateMedia, openAgent, selectedMedia, choice, t, modelCatalog, onSendStart, beforeDispatch, createNewConversation]
  );

  const handleEditImage = useCallback(
    (prompt: string, imageUrl: string, settings?: unknown) => {
      const target = selectedMedia.image;
      if (!target) return showAlert(t("所选模型已失效或存在同名模型，请重新选择。"));
      const model = { modelId: target.modelId, providerId: modelCatalog.defaults ? target.provider : undefined };
      generateMedia(prompt, "image", settings, [], model, [imageUrl]);
    },
    [generateMedia, selectedMedia.image, modelCatalog.defaults, t]
  );

  const handleDelete = useCallback(
    (id: string) => {
      remove(id);
      if (id === activeId) {
        activeIdRef.current = null;
        clear();
        setPreviewContent(null);
        setNewAgentId(activeAgentId);
      }
    },
    [remove, activeId, clear, activeAgentId]
  );

  const modelGroup = groupForKind(openAgent?.type || openAgent?.id);
  const handleModelChange = useCallback(
    (id: string) => {
      if (modelGroup === "llm") setLlmPick({ conversationId: activeId, key: id });
      else setSelectedModels(prev => ({ ...prev, [modelGroup]: id }));
    },
    [activeId, modelGroup]
  );

  const context: WorkspaceContext = {
    conversations,
    activeConversation: openConversation,
    activeConversationId: activeId,
    isStreaming,
    hasMore,
    loadingMore,
    loadMore,
    newConversation: () => handleStartNewChat(openAgentId),
    openConversation: handleSelect,
    deleteConversation: handleDelete,
    refreshConversations: () => void refresh(),
    send: (prompt) => void doSend(prompt),
    llmModelId: selectedLlm?.modelId ?? null,
  };

  return (
    <div className="workspace">
      {modelSettingsOpen && (
        <ModelSettingsModal
          key={modelSettingsCategory}
          modelCatalog={modelCatalog}
          initialCategory={modelSettingsCategory}
          onSaved={onReloadModels}
          onClose={() => setModelSettingsOpen(false)}
        />
      )}
      {llmRequiredOpen && (
        <LlmModelRequiredModal
          title="需要配置 LLM 模型"
          onClose={() => setLlmRequiredOpen(false)}
          onOpenModelSettings={() => openModelSettings("llm")}
        />
      )}
      <div className={`workspace-sidebar ${sidebarCollapsed ? "collapsed" : ""}`} inert={sidebarCollapsed}>
        <BrandHeader
          onCollapse={() => setSidebarCollapsed(true)}
          searchOpen={searchOpen}
          onToggleSearch={() => setSearchOpen((value) => !value)}
        />
        {sidebar ? sidebar(context) : (
          <Sidebar
            conversations={conversations}
            activeMode={activeMode}
            onNewChat={() => handleStartNewChat(GENERAL_ID)}
            onOpenMode={(mode) => handleStartNewChat(mode)}
            switchDisabled={isCreatingConversation}
            activeId={newAgentId ? null : activeId}
            onSelect={handleSelect}
            onDelete={handleDelete}
            onCreateInProject={(projectId) => {
              handleStartNewChat(GENERAL_ID);
              setNewProjectId(projectId);
            }}
            onMove={async (id, projectId) => {
              await api.moveConversation(id, projectId);
              await refresh();
            }}
            onOpenModelSettings={() => openModelSettings("llm")}
            searchOpen={searchOpen}
            onCloseSearch={() => setSearchOpen(false)}
            onLoadMore={loadMore}
            hasMore={hasMore}
            loadingMore={loadingMore}
          />
        )}
      </div>

      {/* Pointer-only: the sidebar's own collapse button serves the keyboard. */}
      {!sidebarCollapsed && (
        <div className="workspace-sidebar-backdrop" aria-hidden="true" onClick={() => setSidebarCollapsed(true)} />
      )}
      <div className="workspace-main">
        {sidebarCollapsed && (
          <button
            type="button"
            className="sidebar-expand"
            onClick={() => setSidebarCollapsed(false)}
            title={t("展开侧栏")}
            aria-label={t("展开侧栏")}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <line x1="9" y1="4" x2="9" y2="20" />
            </svg>
          </button>
        )}
        <div className={`workspace-chat ${overlay ? "has-overlay" : ""}`}>
          {overlay && <div className="workspace-overlay">{overlay(context)}</div>}
          <ChatPanel
            key={openAgentId}
            messages={messages}
            onSend={doSend}
            imageDraftRevision={imageDraftRevision}
            onStop={stop}
            isStreaming={isStreaming}
            activeConversationId={activeId}
            hasPendingOperations={hasPendingOperations}
            readOnly={channel === "feishu"}
            onRegenerate={channel === "feishu" || !choice ? undefined : () => regenerate(choice)}
            onRedownloadGeneration={redownloadGeneration}
            onComposeGeneration={composeGeneration}
            onRedoGeneration={redoGenerationImages}
            onExportGeneration={exportGeneration}
            onEditPoster={editPoster}
            onPreviewPoster={previewPoster}
            onRestorePoster={restorePoster}
            onExportPoster={exportPoster}
            onWhiteBackground={whiteBackground}
            onEditImage={handleEditImage}
            onSelectForPreview={
              openAgent?.type === "copywriting" || openAgent?.id === "copywriting"
                ? setPreviewContent
                : undefined
            }
            agent={openAgent}
            inputAbove={inputAbove?.(context)}
            userName={t("本地用户")}
            userId="local"
            modelCatalog={pickerCatalog}
            selectedModel={modelGroup === "llm" ? selectedLlm?.id ?? "" : selectedMedia[modelGroup]?.id ?? ""}
            onModelChange={handleModelChange}
            onSwitchMode={(mode) => handleStartNewChat(mode)}
            onExitMediaMode={() => handleStartNewChat(GENERAL_ID)}
            onOpenModelSettings={openModelSettings}
            emptyDashboard={emptyDashboard?.(context)}
          />
        </div>

        {previewContent !== null && (
          <div className="workspace-right">
            <PreviewPanel
              content={previewContent}
              onClose={() => setPreviewContent(null)}
            />
            <ArtifactGallery artifacts={artifacts} />
          </div>
        )}
      </div>
    </div>
  );
}
