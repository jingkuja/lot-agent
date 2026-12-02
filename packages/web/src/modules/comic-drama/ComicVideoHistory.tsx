import { useEffect, useState } from "react";
import type {
  ComicCharacter, ComicDramaEditTaskEntry, ComicEditListEntry, ComicVideoHistory as VideoHistory, ComicVideoTake,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { ArchiveDeleteButton, ArchiveDeleteErrors, ArchiveDeleteItem, useArchiveDelete } from "./ArchiveDelete.js";
import { VideoTakeCard } from "./ComicVideoTakes.js";
import { comicEditApi, editError } from "./edit-api.js";
import { comicGenerationApi } from "./generation-api.js";
import { comicGenerationError } from "./GenerationQuoteDialog.js";
import { comicLibraryApi } from "./library-api.js";
import { LibraryDialog } from "./LibraryParts.js";

function filters(form: FormData) {
  const params = new URLSearchParams();
  const text = String(form.get("seriesQuery") ?? "").trim();
  const adopted = String(form.get("adopted") ?? "");
  const characterId = String(form.get("characterId") ?? "");
  const after = String(form.get("after") ?? "");
  const before = String(form.get("before") ?? "");
  if (text) params.set("seriesQuery", text);
  if (adopted) params.set("adopted", adopted);
  if (characterId) params.set("characterId", characterId);
  if (after) params.set("after", new Date(after + "T00:00:00").toISOString());
  if (before) {
    const end = new Date(before + "T00:00:00");
    end.setDate(end.getDate() + 1);
    params.set("before", end.toISOString());
  }
  return params.toString();
}

export function ComicVideoHistory({ open, choose, openEdit, openDramaEdit, picker = false }: {
  open: (seriesId: string, clipId: string) => void;
  choose: (id: string) => void;
  openEdit?: (editId: string) => void;
  openDramaEdit?: (dramaId: string, seriesId: string) => void;
  picker?: boolean;
}) {
  const { t } = useI18n();
  const [archivedTab, setArchivedTab] = useState(false);
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grouped" | "timeline">("grouped");
  const [characters, setCharacters] = useState<ComicCharacter[]>([]);
  const [cursors, setCursors] = useState<string[]>([]);
  const [data, setData] = useState<VideoHistory | "error" | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [addingTake, setAddingTake] = useState<ComicVideoTake | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const cursor = cursors.at(-1);
  const reload = () => setRefresh(value => value + 1);
  const showArchived = !picker && archivedTab;
  const takeName = (take: ComicVideoTake) => [
    take.dramaTitle, take.seriesTitle, take.ordinal === null ? null : t("分镜 {0}", [take.ordinal]), t("版本 {0}", [take.version]),
  ].filter(Boolean).join(" · ");
  const updateArchive = (removed: ReadonlySet<string>) => {
    if (cursor && data && data !== "error" && !data.nextCursor && data.entries.every(take => removed.has(take.id))) {
      setCursors(value => value.slice(0, -1));
    }
    reload();
  };
  const deletion = useArchiveDelete({
    scope: JSON.stringify([showArchived, query, cursor]),
    entries: showArchived && data && data !== "error" ? data.entries.map(take => ({ id: take.id, name: takeName(take) })) : [],
    remove: take => comicGenerationApi.deleteVideoTake(take.id),
    describeError: comicGenerationError,
    blocked: restoring,
    confirmMessage: (entries, batch) => batch ? t("确定删除所选 {0} 项？删除后无法恢复。", [entries.length])
      : t("确定永久删除该视频版本吗？删除后无法恢复，对应视频文件将一并清理。"),
    afterDelete: removed => {
      setRestoreError("");
      updateArchive(removed);
    },
  });
  const restore = async (id: string) => {
    setRestoring(true);
    setRestoreError("");
    try {
      await comicGenerationApi.restoreVideoTake(id);
      updateArchive(new Set([id]));
    } catch (reason) {
      setRestoreError(comicGenerationError(reason));
    } finally {
      setRestoring(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void comicLibraryApi.characters({ archived: "false", page: "1" }, controller.signal).then(res => {
      if (!controller.signal.aborted) setCharacters(res.entries);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(query);
    params.set("archived", showArchived ? "true" : "false");
    if (showArchived) params.delete("adopted");
    if (cursor) params.set("cursor", cursor);
    setPreviewId(null);
    setData(null);
    void comicGenerationApi.videoHistory(params, controller.signal).then(page => {
      if (!controller.signal.aborted) setData(page);
    }).catch(() => { if (!controller.signal.aborted) setData("error"); });
    return () => controller.abort();
  }, [cursor, query, refresh, showArchived]);

  const grouped = (entries: ComicVideoTake[]) => {
    const map = new Map<string, { title: string; dramaTitle?: string; episodeNo?: number | null; takes: ComicVideoTake[] }>();
    for (const take of entries) {
      const bucket = map.get(take.seriesId) ?? {
        title: take.seriesTitle, dramaTitle: take.dramaTitle, episodeNo: take.episodeNo, takes: [],
      };
      bucket.takes.push(take);
      map.set(take.seriesId, bucket);
    }
    return [...map.entries()];
  };

  const renderCard = (take: ComicVideoTake) => (
    <VideoTakeCard
      key={take.id}
      take={take}
      archivedActions={showArchived ? <>
        <button type="button" className="primary" disabled={deletion.busy} onClick={() => void restore(take.id)}>{t("还原")}</button>
        <ArchiveDeleteItem id={take.id} name={takeName(take)} deletion={deletion} label="永久删除" />
      </> : undefined}
      open={showArchived ? undefined : () => open(take.seriesId, take.targetId)}
      choose={showArchived ? undefined : () => choose(take.id)}
      addToEdit={!showArchived && !picker && openEdit ? () => setAddingTake(take) : undefined}
      previewOpen={previewId === take.id}
      togglePreview={() => setPreviewId(current => current === take.id ? null : take.id)}
      refresh={reload}
    />
  );

  return <>
    <header className="comic-heading">
      <div>
        <h1>{t(picker ? "选择剪辑片源" : "历史成片")}</h1>
        {!picker && (
          <div className="comic-history-tabs" role="tablist" aria-label={t("成片分类")}>
            <button type="button" role="tab" disabled={deletion.busy} aria-selected={!archivedTab} onClick={() => {
              setArchivedTab(false); setCursors([]); setPreviewId(null); setRestoreError("");
            }}>{t("全部成片")}</button>
            <button type="button" role="tab" disabled={deletion.busy} aria-selected={archivedTab} onClick={() => {
              setArchivedTab(true); setCursors([]); setPreviewId(null); setRestoreError("");
            }}>{t("已归档")}</button>
          </div>
        )}
      </div>
      <div className="comic-actions" role="group" aria-label={t("视图切换")}>
        <button type="button" aria-pressed={viewMode === "grouped"} onClick={() => setViewMode("grouped")}>{t("按剧集分组")}</button>
        <button type="button" aria-pressed={viewMode === "timeline"} onClick={() => setViewMode("timeline")}>{t("纯时间线")}</button>
      </div>
    </header>
    <form className="comic-history-controls" onSubmit={event => {
      event.preventDefault();
      if (deletion.busy) return;
      setCursors([]);
      setRestoreError("");
      setQuery(filters(new FormData(event.currentTarget)));
      reload();
    }}>
      <label>{t("剧集名称")}<input name="seriesQuery" maxLength={120} /></label>
      <label>{t("出镜人物")}<select name="characterId">
        <option value="">{t("全部角色")}</option>
        {characters.map(c => <option key={c.id} value={c.id}>{c.dramaTitle ? `${c.name}（《${c.dramaTitle}》）` : c.name}</option>)}
      </select></label>
      {!showArchived && (
        <label>{t("采用状态")}<select name="adopted">
          <option value="">{t("全部")}</option><option value="true">{t("已采用")}</option><option value="false">{t("未采用")}</option>
        </select></label>
      )}
      <label>{t("完成起始日期")}<input name="after" type="date" /></label>
      <label>{t("完成结束日期")}<input name="before" type="date" /></label>
      <button type="submit" disabled={deletion.busy}>{t("筛选")}</button>
      {showArchived && <ArchiveDeleteButton deletion={deletion} />}
    </form>
    <ArchiveDeleteErrors deletion={deletion} />
    {restoreError && <p className="comic-error" role="alert">{t(restoreError)}</p>}
    {data === "error" ? <button type="button" onClick={reload}>{t("重新读取")}</button> : data ? <>
      {!data.entries.length ? <p className="comic-empty">{t(showArchived ? "暂无已归档的视频版本" : "暂无匹配的成片")}</p>
        : viewMode === "timeline" ? (
          <div className="comic-library-grid">{data.entries.map(renderCard)}</div>
        ) : (
          <div className="comic-video-groups">
            {grouped(data.entries).map(([seriesId, group]) => (
              <section key={seriesId} className="comic-edit-card">
                <header>
                  <div>
                    {group.dramaTitle && (
                      <small className="comic-take-origin">
                        {group.dramaTitle}{group.episodeNo ? ` · ${t("第 {0} 集", [group.episodeNo])}` : ""}
                      </small>
                    )}
                    <h2>{group.title}</h2>
                  </div>
                  <small>{t("{0} 条成片", [group.takes.length])}</small>
                </header>
                <div className="comic-library-grid">{group.takes.map(renderCard)}</div>
              </section>
            ))}
          </div>
        )}
      {(cursors.length > 0 || data.nextCursor) && <div className="comic-actions comic-library-pagination">
        <button type="button" disabled={deletion.busy || !cursors.length} onClick={() => setCursors(values => values.slice(0, -1))}>
          {t("上一页")}
        </button>
        <button type="button" disabled={deletion.busy || !data.nextCursor} onClick={() => {
          if (data.nextCursor) setCursors(values => [...values, data.nextCursor!]);
        }}>{t("下一页")}</button>
      </div>}
    </> : <p role="status">{t("加载中…")}</p>}
    {addingTake && openEdit && (
      <AddToEditDialog take={addingTake} openEdit={openEdit} openDramaEdit={openDramaEdit} close={() => setAddingTake(null)} />
    )}
  </>;
}

function AddToEditDialog({ take, openEdit, openDramaEdit, close }: {
  take: ComicVideoTake;
  openEdit: (id: string) => void;
  openDramaEdit?: (dramaId: string, seriesId: string) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  const [edits, setEdits] = useState<ComicEditListEntry[] | null>(null);
  const [dramaTasks, setDramaTasks] = useState<ComicDramaEditTaskEntry[]>([]);
  const [lastEditId, setLastEditId] = useState<string | null>(null);
  const [target, setTarget] = useState<string>("__new__");
  useEffect(() => {
    const controller = new AbortController();
    void comicEditApi.list(undefined, controller.signal).then(res => {
      if (!controller.signal.aborted) {
        setEdits(res.entries);
        setDramaTasks(res.dramaTasks ?? []);
        setLastEditId(res.lastEditId ?? null);
        if (take.dramaId && take.seriesId) {
          const matchedDrama = (res.dramaTasks ?? []).find(d => d.dramaId === take.dramaId);
          if (matchedDrama?.episodes.some(ep => ep.seriesId === take.seriesId)) {
            setTarget(`drama:${take.dramaId}:${take.seriesId}`);
            return;
          }
        }
        if (res.lastEdit?.taskKind === "drama" && res.lastEdit.dramaId && res.lastEdit.seriesId) {
          setTarget(`drama:${res.lastEdit.dramaId}:${res.lastEdit.seriesId}`);
        } else if (res.lastEditId && res.entries.some(e => e.id === res.lastEditId)) {
          setTarget(`free:${res.lastEditId}`);
        } else if (res.entries[0]) {
          setTarget(`free:${res.entries[0].id}`);
        }
      }
    }).catch(() => { if (!controller.signal.aborted) setEdits([]); });
    return () => controller.abort();
  }, [take.dramaId, take.seriesId]);

  const dramaEpOptions = dramaTasks.flatMap(task =>
    task.episodes.map(ep => ({
      value: `drama:${task.dramaId}:${ep.seriesId}`,
      label: `《${task.dramaTitle}》· ${t("第 {0} 集", [ep.episodeNo])} ${ep.title}`,
      editId: ep.editId,
      dramaId: task.dramaId,
      seriesId: ep.seriesId,
    })),
  );

  return (
    <LibraryDialog title={t("加入剪辑台")} submitLabel={t("确认加入")} close={close} describeError={editError} save={async (form, signal) => {
      if (target === "__new__") {
        const title = String(form.get("title") ?? "").trim() || take.seriesTitle;
        const created = await comicEditApi.create({ title, takeId: take.id }, signal);
        if (!signal.aborted) openEdit(created.id);
        return;
      }
      if (target.startsWith("drama:")) {
        const [, dramaId, seriesId] = target.split(":");
        const opened = await comicEditApi.openDramaTask(dramaId, seriesId, signal);
        if (!opened.edit) throw new Error("Missing episode edit");
        if (!opened.edit.timeline.video.some(v => v.takeId === take.id)) {
          await comicEditApi.appendSource(opened.edit.id, { expectedRevision: opened.edit.revision, takeId: take.id }, signal);
        }
        if (!signal.aborted) {
          if (openDramaEdit) openDramaEdit(dramaId, seriesId);
          else openEdit(opened.edit.id);
        }
        return;
      }
      const freeId = target.startsWith("free:") ? target.slice(5) : target;
      const chosen = edits?.find(e => e.id === freeId);
      if (!chosen) throw new Error("Missing edit");
      const updated = await comicEditApi.appendSource(chosen.id, { expectedRevision: chosen.revision, takeId: take.id }, signal);
      if (!signal.aborted) openEdit(updated.id);
    }}>
      <p>{take.seriesTitle} · {t("版本 {0}", [take.version])}</p>
      <label>{t("目标剪辑工程")}
        <select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="__new__">{t("新建自由剪辑任务")}</option>
          {dramaEpOptions.length > 0 && (
            <optgroup label={t("剧集剪辑任务")}>
              {dramaEpOptions.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}{opt.editId && opt.editId === lastEditId ? " · " + t("上次打开") : ""}
                </option>
              ))}
            </optgroup>
          )}
          {!!edits?.length && (
            <optgroup label={t("自由剪辑任务")}>
              {edits.map(entry => (
                <option key={entry.id} value={`free:${entry.id}`}>
                  {entry.title}{entry.id === lastEditId ? " · " + t("上次打开") : ""}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {target === "__new__" && (
        <label>{t("任务名称")}<input name="title" required maxLength={120} defaultValue={take.seriesTitle} /></label>
      )}
    </LibraryDialog>
  );
}
