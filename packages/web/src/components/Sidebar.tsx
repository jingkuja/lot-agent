import { useI18n } from "../i18n/index.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ConversationProject, type Conversation } from "../api/client.js";
import { shouldAutoLoadMore } from "../lib/auto-page.js";
import { AccountMenu } from "./AccountMenu.js";

export type SidebarMode = "general" | "image" | "video";

interface SidebarProps {
  conversations: Conversation[];
  activeMode: SidebarMode;
  onNewChat: () => void;
  onOpenMode: (mode: "image" | "video") => void;
  switchDisabled?: boolean;
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onCreateInProject: (id: string) => void;
  onMove: (id: string, projectId: string | null) => Promise<void>;
  onOpenModelSettings: () => void;
  searchOpen: boolean;
  onCloseSearch: () => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
}

/** Trigger loadMore when the scroll position is within this many px of bottom. */
const LOAD_MORE_THRESHOLD = 80;

export function Sidebar({
  conversations,
  activeMode,
  onNewChat,
  onOpenMode,
  switchDisabled = false,
  activeId,
  onSelect,
  onDelete,
  onCreateInProject,
  onMove,
  onOpenModelSettings,
  searchOpen,
  onCloseSearch,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
}: SidebarProps) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<ConversationProject[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void api.listProjects().then(setProjects).catch(() => setError("项目加载失败，请刷新重试"));
  }, []);

  useEffect(() => {
    const projectId = conversations.find((conv) => conv.id === activeId)?.project_id;
    if (projectId) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        next.delete(projectId);
        return next;
      });
    }
  }, [activeId, conversations]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    } else {
      setSearchQuery("");
    }
  }, [searchOpen]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredConversations = useMemo(() => {
    if (!normalizedQuery) return conversations;
    return conversations.filter((conv) => (conv.title || t("新对话")).toLowerCase().includes(normalizedQuery));
  }, [conversations, normalizedQuery, t]);

  const pinnedConversations = useMemo(
    () => filteredConversations.filter((conv) => conv.channel === "feishu"),
    [filteredConversations]
  );

  const regularConversations = useMemo(
    () => filteredConversations.filter((conv) => conv.channel !== "feishu" && !conv.project_id),
    [filteredConversations]
  );

  const renderConversation = (conv: Conversation) => {
    const badge = conv.agent_id === "image" ? t("图") : conv.agent_id === "video" ? t("视") : null;
    return (
      <div key={conv.id} className={`sidebar-item ${conv.id === activeId ? "active" : ""}`}>
        <button
          type="button"
          className="sidebar-conversation-link sidebar-item-title"
          onClick={() => onSelect(conv.id)}
          title={conv.title || t("新对话")}
        >
          {conv.title || t("新对话")}
        </button>
        {badge && <span className="sidebar-item-badge">{badge}</span>}
        {conv.channel === "feishu" && (
          <span className="sidebar-channel-pin" title={t("置顶")}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <path d="m16 3 5 5-4 1-3 5v4l-8-8h4l5-3 1-4Z" />
              <path d="m10 14-7 7" />
            </svg>
          </span>
        )}
        {conv.channel !== "feishu" && (
          <>
            <select
              className="sidebar-project-move"
              aria-label={t("移动“{0}”到项目", [conv.title])}
              title={t("移入项目")}
              value={conv.project_id ?? ""}
              onChange={(e) => {
                setError("");
                void onMove(conv.id, e.target.value || null).catch(() => setError("移动失败，请重试"));
              }}
            >
              <option value="">{t("最近（无项目）")}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
            <button type="button" className="btn-delete" aria-label={t("删除对话")} onClick={() => onDelete(conv.id)}>
              ×
            </button>
          </>
        )}
      </div>
    );
  };

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!onLoadMore || !hasMore || loadingMore) return;
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= LOAD_MORE_THRESHOLD) {
        onLoadMore();
      }
    },
    [onLoadMore, hasMore, loadingMore]
  );

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el || !onLoadMore) return;
    if (
      shouldAutoLoadMore({
        hasMore,
        loadingMore,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      })
    ) {
      onLoadMore();
    }
  }, [filteredConversations, hasMore, loadingMore, onLoadMore]);

  return (
    <aside className="sidebar">
      {searchOpen && (
        <div className="sidebar-search-row">
          <input
            ref={searchInputRef}
            type="search"
            className="sidebar-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearchQuery("");
                onCloseSearch();
              }
            }}
            placeholder={t("搜索聊天记录")}
            aria-label={t("搜索聊天")}
          />
          {searchQuery && (
            <button
              type="button"
              className="sidebar-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label={t("清空搜索")}
            >
              ×
            </button>
          )}
        </div>
      )}

      <div className="sidebar-primary-actions">
        <button
          type="button"
          className={`sidebar-new-chat-btn${activeMode === "general" && !activeId ? " active" : ""}`}
          onClick={onNewChat}
          disabled={switchDisabled}
        >
          <span className="sidebar-new-chat-badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span>{t("新建聊天")}</span>
        </button>

        <nav className="sidebar-nav-group" aria-label={t("创作功能")}>
          <button
            type="button"
            className={`sidebar-nav-item${activeMode === "image" ? " active" : ""}`}
            onClick={() => onOpenMode("image")}
            disabled={switchDisabled}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <circle cx="8.5" cy="9.5" r="1.5" />
              <path d="m21 15-4.5-4.5L6 20" />
            </svg>
            <span>{t("创建图片")}</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item${activeMode === "video" ? " active" : ""}`}
            onClick={() => onOpenMode("video")}
            disabled={switchDisabled}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="14" height="14" rx="3" />
              <path d="m17 10 4-2.5v9L17 14" />
            </svg>
            <span>{t("创建视频")}</span>
          </button>
        </nav>
      </div>

      {creating && (
        <form
          className="sidebar-project-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim() || busy) return;
            setBusy(true);
            setError("");
            try {
              const project = await api.createProject(name.trim());
              setProjects((prev) => [project, ...prev]);
              setName("");
              setCreating(false);
            } catch {
              setError("创建失败，请重试");
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            autoFocus
            aria-label={t("项目名称")}
            placeholder={t("项目名称")}
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCreating(false);
            }}
          />
          <button type="submit" disabled={busy || !name.trim()}>{busy ? t("创建中…") : t("创建")}</button>
          <button type="button" disabled={busy} onClick={() => setCreating(false)}>{t("取消")}</button>
        </form>
      )}
      {error && <div className="sidebar-project-error" role="alert">{t(error)}</div>}

      <div className="sidebar-list" ref={listRef} onScroll={handleScroll}>
        {pinnedConversations.length > 0 && (
          <section aria-label={t("置顶")}>
            <div className="sidebar-section-label project-section-label">{t("置顶")}</div>
            {pinnedConversations.map(renderConversation)}
          </section>
        )}

        <div className="sidebar-section-label project-section-label">{t("项目")}</div>
        <button
          type="button"
          className="sidebar-action-row"
          onClick={() => {
            setCreating(true);
            setError("");
          }}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span>{t("新项目")}</span>
        </button>

        {projects.map((project) => {
          const items = filteredConversations.filter(
            (conv) => conv.channel !== "feishu" && conv.project_id === project.id
          );
          if (normalizedQuery && items.length === 0) return null;
          const expanded = !collapsed.has(project.id);
          return (
            <section key={project.id} className="sidebar-project">
              <div className="sidebar-project-header">
                <button
                  type="button"
                  className="sidebar-project-toggle"
                  aria-expanded={expanded}
                  onClick={() => {
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(project.id)) next.delete(project.id);
                      else next.add(project.id);
                      return next;
                    });
                  }}
                >
                  <span aria-hidden>{expanded ? "⌄" : "›"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                    <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                  </svg>
                  <span>{project.name}</span>
                </button>
                <button
                  type="button"
                  className="sidebar-project-add"
                  aria-label={t("在{0}中新建对话", [project.name])}
                  title={t("项目内新建对话")}
                  onClick={() => onCreateInProject(project.id)}
                >
                  +
                </button>
              </div>
              {expanded && (
                <div className="sidebar-project-conversations">
                  {items.map(renderConversation)}
                  {items.length === 0 && (
                    <button type="button" className="sidebar-project-empty" onClick={() => onCreateInProject(project.id)}>
                      {t("开始新对话")}
                    </button>
                  )}
                </div>
              )}
            </section>
          );
        })}

        <div className="sidebar-section-label project-section-label">{t("聊天")}</div>
        {regularConversations.map(renderConversation)}
        {!normalizedQuery && !loadingMore && conversations.length === 0 && (
          <div className="sidebar-history-hint">{t("对话会保存在这里")}</div>
        )}
        {normalizedQuery && filteredConversations.length === 0 && (
          <div className="sidebar-search-empty">{t("暂无匹配聊天")}</div>
        )}
        {loadingMore && <div className="sidebar-loading-more">{t("加载中…")}</div>}
      </div>

      <footer className="sidebar-footer">
        <button
          type="button"
          className="sidebar-settings-btn"
          onClick={onOpenModelSettings}
          title={t("模型设置")}
        >
          <span className="sidebar-settings-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
            </svg>
          </span>
          <span className="sidebar-settings-copy">
            <strong>{t("模型设置")}</strong>
            <small>{t("LLM · 图片 · 视频")}</small>
          </span>
        </button>
        <AccountMenu />
      </footer>
    </aside>
  );
}
