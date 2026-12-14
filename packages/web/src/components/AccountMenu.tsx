import { LanguageSelect, useI18n } from "../i18n/index.js";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type ManagedUpload } from "../api/client.js";
import { LegalModal } from "./LegalModal.js";
import { FeishuSettings } from "./FeishuSettings.js";

type Dialog = "files" | "privacy" | "terms" | "feishu" | null;

export function AccountMenu() {
  const { t, enabled: international } = useI18n();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setDialog(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const openDialog = (next: Exclude<Dialog, null>) => {
    setOpen(false);
    setDialog(next);
  };

  return (
    <>
      <div className="account-menu-root" ref={rootRef}>
        <button
          type="button"
          className={`account-chip ${open ? "active" : ""}`}
          onClick={() => setOpen((value) => !value)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t("更多菜单")}
          title={t("更多菜单")}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true">
            <circle cx="4.5" cy="10" r="1.4" />
            <circle cx="10" cy="10" r="1.4" />
            <circle cx="15.5" cy="10" r="1.4" />
          </svg>
        </button>

        {open && (
          <div className="account-popover" role="menu">
            <div className="account-popover-actions">
              <button type="button" role="menuitem" onClick={() => openDialog("feishu")}>
                <span aria-hidden>↗</span>{t("飞书接入")}</button>
              <button type="button" role="menuitem" onClick={() => openDialog("files")}>
                <span aria-hidden>▤</span>{t("文件管理")}</button>
              {international && (
                <label className="account-language-row">
                  <span aria-hidden>文</span>
                  <span>{t("语言")}</span>
                  <LanguageSelect />
                </label>
              )}
            </div>
            <div className="account-popover-legal">
              <button type="button" onClick={() => openDialog("privacy")}>{t("隐私政策")}</button>
              <span aria-hidden>·</span>
              <button type="button" onClick={() => openDialog("terms")}>{international ? t("服务条款") : t("用户协议")}</button>
            </div>
          </div>
        )}
      </div>

      {dialog && createPortal(
        <>
          {dialog === "feishu" && <FeishuSettings key="feishu" onClose={() => setDialog(null)} />}
          {dialog === "files" && <FileManagerModal onClose={() => setDialog(null)} />}
          {dialog === "privacy" && <LegalModal kind="privacy" onClose={() => setDialog(null)} />}
          {dialog === "terms" && <LegalModal kind="terms" onClose={() => setDialog(null)} />}
        </>,
        document.body
      )}
    </>
  );
}

function FileManagerModal({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const [files, setFiles] = useState<ManagedUpload[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    void api.listUploadedFiles()
      .then(({ data }) => setFiles(data))
      .catch((reason) => setError(reason instanceof Error ? reason.message : "文件加载失败"))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const remove = async (file: ManagedUpload) => {
    if (!window.confirm(t(`确定永久删除“${file.filename}”吗？删除后无法恢复。`))) return;
    setDeletingId(file.id);
    setError(null);
    try {
      await api.deleteUploadedFile(file.id);
      setFiles((current) => current.filter((item) => item.id !== file.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除失败，请稍后重试");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="account-dialog-overlay" onClick={onClose}>
      <section className="account-dialog file-manager-dialog" role="dialog" aria-modal="true" aria-labelledby="file-manager-title" onClick={(event) => event.stopPropagation()}>
        <header className="account-dialog-head">
          <span>
            <h2 id="file-manager-title">{t("文件管理")}</h2>
            <p>{t("上传文件默认持久化保存，你可以随时查看或永久删除。")}</p>
          </span>
          <button type="button" onClick={onClose} aria-label={t("关闭")}>×</button>
        </header>
        <div className="file-manager-body">
          {loading && <div className="account-dialog-state">{t("正在加载文件…")}</div>}
          {!loading && error && (
            <div className="account-dialog-state error"><span>{t(error)}</span><button type="button" onClick={load}>{t("重新加载")}</button></div>
          )}
          {!loading && !error && files.length === 0 && (
            <div className="account-dialog-state"><span className="file-empty-icon" aria-hidden>▤</span><strong>{t("暂无上传文件")}</strong><small>{t("通过对话上传的文件会显示在这里")}</small></div>
          )}
          {!loading && files.length > 0 && (
            <ul className="managed-file-list">
              {files.map((file) => (
                <li key={file.id}>
                  <span className="managed-file-icon" aria-hidden>{file.mime.startsWith("image/") ? "▧" : "▤"}</span>
                  <span className="managed-file-copy">
                    <a href={file.url} target="_blank" rel="noreferrer" title={file.filename}>{file.filename}</a>
                    <small>{formatBytes(file.size)} · {formatDate(file.createdAt, locale)}</small>
                  </span>
                  <button type="button" className="managed-file-delete" disabled={deletingId === file.id} onClick={() => void remove(file)}>
                    {deletingId === file.id ? t("删除中") : t("删除")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value: string, locale = "zh-CN") {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
