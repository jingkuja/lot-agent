import { useI18n } from "../i18n/index.js";
import appIcon from "../assets/lot/app-icon.svg";

interface BrandHeaderProps {
  onCollapse?: () => void;
  searchOpen?: boolean;
  onToggleSearch?: () => void;
}

/** Top utility bar inside the sidebar: collapse toggle and inline chat search toggle. */
export function BrandHeader({
  onCollapse,
  searchOpen = false,
  onToggleSearch,
}: BrandHeaderProps) {
  const { t } = useI18n();

  return (
    <div className="sidebar-top-bar">
      <div className="sidebar-wordmark">
        <img src={appIcon} alt="" width="36" height="36" draggable={false} />
        Lot Agent
      </div>
      {onCollapse && (
        <button
          type="button"
          className="sidebar-icon-btn"
          onClick={onCollapse}
          title={t("收起侧栏")}
          aria-label={t("收起侧栏")}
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
      {onToggleSearch && (
        <button
          type="button"
          className={`sidebar-icon-btn${searchOpen ? " active" : ""}`}
          onClick={onToggleSearch}
          title={t("搜索聊天")}
          aria-label={t("搜索聊天")}
          aria-pressed={searchOpen}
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
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </button>
      )}
    </div>
  );
}
