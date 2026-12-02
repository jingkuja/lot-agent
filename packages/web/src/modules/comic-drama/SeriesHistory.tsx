import { useEffect, useState } from "react";
import type {
  ComicDrama, ComicDramaEpisodeBrief, ComicDramaSeriesStatus, ComicDramaTreeEntry, ComicDramaTreeListing,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { ArchiveDeleteButton, ArchiveDeleteErrors, ArchiveDeleteItem, useArchiveDelete } from "./ArchiveDelete.js";
import { LibraryDialog, MediaPreview } from "./LibraryParts.js";
import { comicDramaApi } from "./api.js";

type EpisodeEntry = ComicDramaEpisodeBrief;
type ArchiveEntry = { id: string; name: string; parentId?: string; row: ComicDramaTreeEntry | EpisodeEntry };
const statusLabels: Record<ComicDramaSeriesStatus, string> = {
  draft: "草稿",
  in_progress: "制作中",
  exported: "已导出",
};

export function SeriesHistory({
  busy, refreshToken = 0, focusDramaId, open, derive, change, removeArchived,
  onCreateDrama, onOpenDrama, onOpenDramaEditor, onEditEpisode, onEditDrama, onAddEpisode, onDramaChange,
}: {
  busy: boolean;
  refreshToken?: number;
  focusDramaId?: string | null;
  open: (id: string) => void;
  derive: (id: string, action: "copy" | "sequel", inherit?: boolean) => Promise<boolean>;
  change: (entry: EpisodeEntry, action: "archive" | "remove") => Promise<boolean>;
  removeArchived: (entry: ComicDramaTreeEntry | EpisodeEntry) => Promise<void>;
  onCreateDrama?: () => void;
  onOpenDrama?: (dramaId: string) => void;
  onOpenDramaEditor?: (dramaId: string) => void;
  onEditEpisode?: (dramaId: string, episodeId: string) => void;
  onEditDrama?: (drama: ComicDrama) => void;
  onAddEpisode?: (drama: ComicDramaTreeEntry) => void;
  onDramaChange?: (drama: ComicDramaTreeEntry, action: "archive" | "remove") => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const [result, setResult] = useState<ComicDramaTreeListing | null>(null);
  const [failure, setFailure] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | ComicDramaSeriesStatus>("");
  const [archived, setArchived] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [sequel, setSequel] = useState<EpisodeEntry | null>(null);
  const cursor = cursors.at(-1);
  const archiveEntries: ArchiveEntry[] = [];
  if (archived) {
    for (const drama of result?.dramas ?? []) {
      if (drama.archivedAt) archiveEntries.push({ id: drama.id, name: drama.title, row: drama });
      for (const episode of drama.episodes) {
        if (episode.archivedAt) archiveEntries.push({ id: episode.id, name: episode.title, parentId: drama.id, row: episode });
      }
    }
  }
  const deletion = useArchiveDelete({
    scope: JSON.stringify([archived, search, statusFilter, cursor]),
    entries: archiveEntries,
    remove: entry => removeArchived(entry.row),
    describeError: error => error instanceof Error ? error.message : "删除失败，请稍后重试",
    blocked: busy,
    confirmMessage: (entries, batch) => {
      const includesDrama = entries.some(entry => "episodes" in entry.row);
      if (batch) return includesDrama
        ? t("删除所选 {0} 项？整部剧集的分集也将删除，已导出的正片会保留。", [entries.length])
        : t("删除所选 {0} 项？已导出的正片会保留。", [entries.length]);
      if (includesDrama) return t("删除整部剧集？其下所有分集也将被删除，已导出的正片不会删除。");
      return t(entries[0].row.clipCount > 0 ? "删除此剧集？已导出的正片不会删除。" : "删除此剧集？");
    },
    afterDelete: removed => {
      if (cursor && result && !result.nextCursor && result.dramas.every(drama => (
        removed.has(drama.id) || (!drama.archivedAt && drama.episodes.every(episode => removed.has(episode.id)))
      ))) setCursors(value => value.slice(0, -1));
      setRefresh(value => value + 1);
    },
  });
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ query: search, archived: String(archived) });
    if (statusFilter) params.set("status", statusFilter);
    if (cursor) params.set("cursor", cursor);
    setResult(null);
    setFailure(false);
    void comicDramaApi.listDramas(params, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => { if (!controller.signal.aborted) setFailure(true); });
    return () => controller.abort();
  }, [archived, cursor, refresh, refreshToken, search, statusFilter]);
  const update = async (entry: EpisodeEntry, action: "archive" | "remove") => {
    if (await change(entry, action)) setRefresh(value => value + 1);
  };
  const updateDrama = async (drama: ComicDramaTreeEntry, action: "archive" | "remove") => {
    if (onDramaChange && await onDramaChange(drama, action)) setRefresh(value => value + 1);
  };
  return <>
    <header className="comic-heading">
      <h1>{t("历史剧集")}</h1>
      {onCreateDrama && (
        <div className="comic-actions">
          <button type="button" className="primary" disabled={deletion.busy} onClick={onCreateDrama}>
            ＋ {t("新建新剧")}
          </button>
        </div>
      )}
    </header>
    <form className="comic-history-controls" onSubmit={event => {
      event.preventDefault();
      if (!deletion.busy) { setCursors([]); setSearch(query.trim()); }
    }}>
      <input aria-label={t("搜索剧集")} placeholder={t("搜索剧集")} maxLength={120} value={query}
        disabled={deletion.busy} onChange={event => setQuery(event.target.value)} />
      <select aria-label={t("剧集状态")} disabled={deletion.busy} value={statusFilter} onChange={event => {
        setStatusFilter(event.target.value as "" | ComicDramaSeriesStatus); setCursors([]);
      }}>
        <option value="">{t("全部状态")}</option>
        <option value="draft">{t("草稿")}</option>
        <option value="in_progress">{t("制作中")}</option>
        <option value="exported">{t("已导出")}</option>
      </select>
      <button type="submit" disabled={deletion.busy}>{t("搜索")}</button>
      {(search || query || statusFilter) && <button type="button" disabled={deletion.busy} onClick={() => {
        setQuery(""); setSearch(""); setStatusFilter(""); setCursors([]);
      }}>{t("清除筛选")}</button>}
      <label><input type="checkbox" checked={archived} disabled={deletion.busy}
        onChange={event => { setArchived(event.target.checked); setCursors([]); }} />{t("已归档")}</label>
      {archived && <ArchiveDeleteButton deletion={deletion} />}
    </form>
    <ArchiveDeleteErrors deletion={deletion} />
    {failure && <p role="alert">{t("剧集暂时无法读取")} <button type="button" onClick={() => setRefresh(value => value + 1)}>{t("重试")}</button></p>}
    {!result && !failure && <p role="status">{t("加载中…")}</p>}
    {result && result.dramas.length === 0 && <div className="comic-empty"><p>{t(search || statusFilter ? "没有匹配的剧集" : "暂无剧集")}</p></div>}
    {result && result.dramas.length > 0 && <div className="comic-drama-tree">
      {result.dramas.map(drama => (
        <section
          key={drama.id}
          className="comic-drama-group"
          data-current={focusDramaId === drama.id ? "true" : undefined}
        >
          <header className="comic-drama-group-head">
            <div className="comic-drama-group-meta">
              <div className="comic-cut-badges">
                <span className="comic-hierarchy-level">{t("整部剧集")}</span>
                <small className="comic-pill" data-tone={drama.status === "exported" ? "done" : drama.status === "in_progress" ? "busy" : "idle"}>
                  {t(statusLabels[drama.status])}
                </small>
                {drama.hasOutline && <small className="comic-pill" data-tone="done">{t("大纲已填")}</small>}
                {(drama.castCount ?? 0) > 0 && <small className="comic-pill" data-tone="frame">{t("角色 {0}", [drama.castCount ?? 0])}</small>}
                {drama.hasScript && <small className="comic-pill" data-tone="done">{t("总剧本已填")}</small>}
                <small className="comic-pill" data-tone="frame">{t("共 {0} 集", [drama.episodeCount])}</small>
                <small className="comic-pill" data-tone="idle">{t("{0} 个分镜", [drama.clipCount])}</small>
              </div>
              {onOpenDrama ? (
                <h2>
                  <button type="button" className="comic-drama-title-link" disabled={deletion.busy} onClick={() => onOpenDrama(drama.id)}>
                    {drama.title}
                  </button>
                </h2>
              ) : (
                <h2>{drama.title}</h2>
              )}
              {drama.synopsis && <p>{drama.synopsis}</p>}
            </div>
            <div className="comic-actions">
              {onOpenDrama && (
                <button type="button" disabled={deletion.busy} onClick={() => onOpenDrama(drama.id)}>
                  {t("全剧筹备")}
                </button>
              )}
              {!archived && !drama.archivedAt && onOpenDramaEditor && (
                <button type="button" disabled={busy} onClick={() => onOpenDramaEditor(drama.id)}>
                  {t("进入剪辑台")}
                </button>
              )}
              {!archived && !drama.archivedAt && onAddEpisode && (
                <button type="button" className="primary" disabled={busy} onClick={() => onAddEpisode(drama)}>
                  ＋ {drama.episodeCount === 0 ? t("创建第 1 集") : t("新增分集")}
                </button>
              )}
              {!archived && !drama.archivedAt && onEditDrama && (
                <button type="button" disabled={busy} onClick={() => onEditDrama(drama)}>{t("编辑整部剧集")}</button>
              )}
              {!archived && !drama.archivedAt && onDramaChange && (
                <button type="button" disabled={busy} onClick={() => void updateDrama(drama, "archive")}>{t("归档整部剧集")}</button>
              )}
              {!archived && onDramaChange && (
                <button type="button" disabled={busy} onClick={() => void updateDrama(drama, "remove")}>{t("删除整部剧集")}</button>
              )}
              {archived && drama.archivedAt && <ArchiveDeleteItem id={drama.id} name={drama.title} deletion={deletion} label="删除整部剧集" />}
            </div>
          </header>
          {drama.episodes.length === 0 ? (
            <p className="comic-generation-note">{t("该剧集下暂无分集")}</p>
          ) : (
            <div className="comic-library-grid comic-series-grid">
              {drama.episodes.map(entry => {
                const st: ComicDramaSeriesStatus = entry.status;
                return (
                  <article className="comic-library-card comic-series-card" key={entry.id}>
                    {entry.coverMediaId ? (
                      <MediaPreview media={{ id: entry.coverMediaId, hasThumbnail: true, durationMs: null }} title={entry.title} thumbOnly />
                    ) : (
                      <div className="comic-media-well comic-character-initial" aria-hidden="true">{Array.from(entry.title)[0] ?? "剧"}</div>
                    )}
                    <div className="comic-cut-badges">
                      <small className="comic-pill" data-tone="frame">{t("第 {0} 集", [entry.episodeNo])}</small>
                      <small className="comic-pill" data-tone={st === "exported" ? "done" : st === "in_progress" ? "busy" : "idle"}>
                        {t(statusLabels[st])}
                      </small>
                    </div>
                    <button type="button" className="comic-history-title" onClick={() => open(entry.id)} disabled={deletion.busy}>
                      <strong>{entry.title}</strong>
                      <small>
                        {t("{0} 个分镜", [entry.clipCount])}
                        {" · "}{t("已完成 {0}/{1}", [entry.completedCount, entry.clipCount])}
                        {entry.generatingCount > 0 ? <> · {t("生成中 {0}", [entry.generatingCount])}</> : null}
                        {" · "}{new Date(entry.updatedAt).toLocaleDateString(locale)}
                      </small>
                    </button>
                    <div className="comic-actions">
                      {!entry.archivedAt && <>
                        {onEditEpisode && (
                          <button type="button" disabled={busy} onClick={() => onEditEpisode(drama.id, entry.id)}>{t("去剪辑")}</button>
                        )}
                        <button type="button" disabled={busy} onClick={() => void derive(entry.id, "copy")}>{t("复制剧集")}</button>
                        <button type="button" disabled={busy} onClick={() => setSequel(entry)}>{t("续写下一集")}</button>
                        <button type="button" disabled={busy} onClick={() => void update(entry, "archive")}>{t("归档")}</button>
                      </>}
                      {archived && entry.archivedAt ? <ArchiveDeleteItem id={entry.id} name={entry.title} deletion={deletion} />
                        : <button type="button" disabled={busy} onClick={() => void update(entry, "remove")}>{t("删除")}</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>}
    {sequel && <LibraryDialog title={t("续写下一集")} submitLabel={t("创建并打开")} close={() => setSequel(null)} save={async form => {
      if (!await derive(sequel.id, "sequel", form.get("inherit") === "on")) throw new Error("Sequel could not be created");
    }}>
      <p>{sequel.title}</p>
      <label className="comic-sequel-option"><input type="checkbox" name="inherit" defaultChecked />{t("沿用上一集的角色与画风")}</label>
    </LibraryDialog>}
    {(!!cursor || !!result?.nextCursor) && <div className="comic-actions">
      <button type="button" disabled={deletion.busy || !cursor} onClick={() => setCursors(value => value.slice(0, -1))}>{t("上一页")}</button>
      <button type="button" disabled={deletion.busy || !result?.nextCursor} onClick={() => {
        if (result?.nextCursor) setCursors(value => [...value, result.nextCursor!]);
      }}>{t("下一页")}</button>
    </div>}
  </>;
}
