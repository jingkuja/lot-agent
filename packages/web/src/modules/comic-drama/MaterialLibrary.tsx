import { useCallback, useEffect, useState } from "react";
import { comicMaterialKinds, type ComicMaterial, type ComicMaterialImageKind, type ComicMaterialKind } from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { ArchiveDeleteButton, ArchiveDeleteErrors, ArchiveDeleteItem, useArchiveDelete } from "./ArchiveDelete.js";
import { useComicDramaOptions } from "./CharacterFormDialog.js";
import { comicLibraryApi, comicMaterialUploadAccept } from "./library-api.js";
import { ChoiceSelect, comicListWords, LibraryDialog, libraryError, LibraryPagination, LibrarySearch, MediaPreview, MediaVersions, useComicChoices } from "./LibraryParts.js";
import { comicGenerationApi } from "./generation-api.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { comicGenerationError } from "./GenerationQuoteDialog.js";
import { MaterialImageGeneration } from "./MaterialImageGeneration.js";
import { ComicVoiceLibrary } from "./ComicVoiceLibrary.js";

export const comicMaterialLabels = { scene: "场景", prop: "道具", sound: "音效", music: "背景音乐", other: "其他" } as const;
const materialTabs = ["scene", "prop", "voice", "sound", "music", "other", "tasks"] as const;
type MaterialTab = (typeof materialTabs)[number];
const materialUploadHints = {
  scene: "JPG、PNG 或 WebP，最多 20 MB",
  prop: "JPG、PNG 或 WebP，最多 20 MB",
  sound: "MP3 或 WAV，最多 15 MB / 30 秒",
  music: "MP3 或 WAV，最多 30 MB / 5 分钟",
  other: "图片最多 20 MB，音频最多 30 MB / 5 分钟，MP4 或 MOV 最多 200 MB / 5 分钟",
};
const isImageKind = (kind: ComicMaterialKind): kind is ComicMaterialImageKind => kind === "scene" || kind === "prop";
const isImageMaterial = (material: ComicMaterial): material is ComicMaterial & { kind: ComicMaterialImageKind } => isImageKind(material.kind);

export function MaterialLibrary({ initialVoiceTab = false }: { initialVoiceTab?: boolean } = {}) {
  const { locale, t } = useI18n();
  const [kind, setKind] = useState<ComicMaterialKind>("scene");
  const [tab, setTab] = useState<MaterialTab>(initialVoiceTab ? "voice" : "scene");
  const [query, setQuery] = useState("");
  const [dramaFilter, setDramaFilter] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<Awaited<ReturnType<typeof comicLibraryApi.materials>> | "error" | null>(null);
  const [uploading, setUploading] = useState<"new" | ComicMaterial | null>(null);
  const [editing, setEditing] = useState<ComicMaterial | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [generating, setGenerating] = useState<{ kind: ComicMaterialImageKind; material?: ComicMaterial } | null>(null);
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const choices = useComicChoices(kind);
  const dramas = useComicDramaOptions(refresh);
  const reload = () => setRefresh(i => i + 1);
  const deletion = useArchiveDelete({
    scope: JSON.stringify([tab, archived, query, dramaFilter, page]),
    entries: archived && tab !== "tasks" && tab !== "voice" && list && list !== "error" ? list.entries.filter(row => row.archived) : [],
    remove: material => comicLibraryApi.deleteMaterial(material.id, true),
    describeError: comicGenerationError,
    blocked: restoring,
    afterDelete: removed => {
      setError("");
      if (page > 1 && list && list !== "error" && !list.more && list.entries.every(row => removed.has(row.id))) setPage(page - 1);
      reload();
    },
  });
  const restore = async (material: ComicMaterial) => {
    setRestoring(true);
    setError("");
    try {
      await comicLibraryApi.unarchiveMaterial(material.id);
      if (page > 1 && list && list !== "error" && !list.more && list.entries.length === 1) setPage(page - 1);
      reload();
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setRestoring(false);
    }
  };
  const generation = useGenerationHistory(comicGenerationApi.materialTakes, 5_000, 0, {
    shouldPoll: data => hasActiveComicTakes(data),
  });
  const taskCount = generation.current?.length ?? 0;
  const readyKey = generation.current?.filter(take => take.state === "ready").map(take => take.id).join(",");
  useEffect(() => { if (readyKey) setRefresh(value => value + 1); }, [readyKey]);
  useEffect(() => {
    if (tab === "voice" || tab === "tasks") return;
    const controller = new AbortController();
    setList(null);
    void comicLibraryApi.materials({
      kind,
      query,
      archived: String(archived),
      page: String(page),
      ...(dramaFilter ? { dramaId: dramaFilter } : {}),
    }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setList(rows);
    }).catch(() => { if (!controller.signal.aborted) setList("error"); });
    return () => controller.abort();
  }, [kind, query, dramaFilter, archived, page, refresh, tab]);
  const versions = useCallback((signal: AbortSignal) => versionId ?
    comicLibraryApi.materialVersions(versionId, signal) : Promise.resolve([]), [versionId]);
  const tabs = <nav className="comic-steps" aria-label={t("素材分类")}>
    {materialTabs.map(value => value === "voice" ? (
      <button key={value} type="button" aria-pressed={tab === "voice"} disabled={deletion.busy} onClick={() => setTab("voice")}>
        {t("人物配音")}
      </button>
    ) : value === "tasks" ? (
      <button key={value} type="button" aria-pressed={tab === "tasks"} disabled={deletion.busy} onClick={() => setTab("tasks")}>
        <span>{t("素材图片任务")}</span>
        {taskCount > 0 && <small className="comic-step-badge">{taskCount}</small>}
      </button>
    ) : (
      <button key={value} type="button" aria-pressed={tab === value} disabled={deletion.busy} onClick={() => {
        setTab(value);
        setKind(value);
        setPage(1);
      }}>{t(comicMaterialLabels[value])}</button>
    ))}
  </nav>;

  if (tab === "voice") return <ComicVoiceLibrary tabs={tabs} />;

  return <>
    <header className="comic-heading comic-material-heading"><h1>{t("素材库")}</h1>
      <div className="comic-actions">
        {tab !== "tasks" && isImageKind(kind) && !archived && (
          <button type="button" onClick={() => setGenerating({ kind })}>{t("生成素材图片")}</button>
        )}
        <button type="button" className="primary" disabled={deletion.busy} onClick={() => setUploading("new")}>＋ {t("上传素材")}</button>
      </div>
    </header>
    {tabs}
    {tab === "tasks" ? (
      <section className="comic-edit-card">
        <header>
          <h2>{t("素材图片任务")}</h2>
          <button type="button" onClick={generation.refresh}>{t(generation.failed ? "重新读取" : "刷新")}</button>
        </header>
        {generation.failed && <p className="comic-error" role="alert">{t("读取失败")}</p>}
        {!generation.current && !generation.failed ? <p role="status">{t("加载中…")}</p> :
          generation.current && generation.current.length === 0 ? <div className="comic-empty">{t("暂无素材图片任务")}</div> :
          generation.current ? <ul className="comic-generation-status-list">{generation.current.map(take => <li key={take.id}>
            <strong>{take.materialName}</strong><ComicTakeStatus take={take} />
            <ImageTakeActions take={take} refreshed={generation.refresh} />
          </li>)}</ul> : null}
      </section>
    ) : <>
    <LibrarySearch query={query} search={value => { setQuery(value); setPage(1); }} archived={archived}
      onArchived={value => { setArchived(value); setPage(1); }} disabled={deletion.busy}
      placeholder={t("搜索名称、标签或归属剧目")}
      archiveAction={<ArchiveDeleteButton deletion={deletion} />}>
      <label className="comic-character-drama-filter">
        <span>{t("归属剧目")}</span>
        <select
          aria-label={t("按归属剧目筛选")}
          value={dramaFilter}
          disabled={deletion.busy}
          onChange={event => { setDramaFilter(event.target.value); setPage(1); }}
        >
          <option value="">{t("全部剧目")}</option>
          <option value="unassigned">{t("通用素材")}</option>
          {dramas.map(item => (
            <option key={item.id} value={item.id}>
              {`《${item.title}》${item.archived ? ` (${t("已归档")})` : ""}`}
            </option>
          ))}
        </select>
      </label>
    </LibrarySearch>
    <ArchiveDeleteErrors deletion={deletion} />
    {error && <p className="comic-error" role="alert">{t(error)}</p>}
    {list === "error" ? <button onClick={reload}>{t("重新读取")}</button> : list ? <>
      {list.entries.length === 0 && <div className="comic-empty">{t("暂无匹配的素材")}</div>}
      <div className="comic-library-grid">{list.entries.map(material => <article className="comic-library-card" key={material.id}>
        <MediaPreview key={material.media.id} media={material.media} title={material.name} />
        <strong>{material.name}</strong>
        <small className="comic-drama-origin-tag" data-unassigned={!material.dramaTitle ? "true" : undefined}>
          {material.dramaTitle ? `《${material.dramaTitle}》` : t("通用素材")}
        </small>
        <small>{[choices.find(entry => entry.key === material.categoryKey)?.labels[locale] ?? material.categoryKey,
          ...material.tags, t("版本 {0}", [material.version])].filter(Boolean).join(" · ")}</small>
        <div className="comic-actions">
          <button type="button" onClick={() => setVersionId(material.id)}>{t("版本历史")}</button>
          {!material.archived ? <>
            <button type="button" onClick={() => setEditing(material)}>{t("编辑")}</button>
            <button type="button" onClick={() => setUploading(material)}>{t("替换文件")}</button>
            <button type="button" onClick={() => {
              if (window.confirm(t("归档此素材？"))) void comicLibraryApi.archiveMaterial(material.id)
                .then(reload).catch(reason => setError(libraryError(reason)));
            }}>{t("归档")}</button>
          </> : <button type="button" disabled={deletion.busy} onClick={() => void restore(material)}>{t("取消归档")}</button>}
          {!material.archived && isImageMaterial(material) && <button type="button" onClick={() => {
            setGenerating({ kind: material.kind, material });
          }}>{t("生成图片")}</button>}
          {archived && material.archived ? <ArchiveDeleteItem id={material.id} name={material.name} deletion={deletion} />
            : <button type="button" onClick={() => {
              if (window.confirm(t("彻底删除此素材？已被剪辑或画风参考使用的素材无法删除。"))) void comicLibraryApi.deleteMaterial(material.id)
                .then(reload).catch(reason => setError(comicGenerationError(reason)));
            }}>{t("删除")}</button>}
        </div>
      </article>)}</div>
      <LibraryPagination page={page} more={list.more} change={setPage} disabled={deletion.busy} />
    </> : <p role="status">{t("加载中…")}</p>}
    </>}
    {editing && <LibraryDialog title={t("编辑素材")} submitLabel={t("保存")} close={() => setEditing(null)} save={async form => {
      await comicLibraryApi.editMaterial(editing.id, {
        name: String(form.get("name") ?? "").trim(),
        categoryKey: String(form.get("category") ?? "") || null,
        tags: comicListWords(String(form.get("tags") ?? "")),
        dramaId: String(form.get("dramaId") ?? "") || null,
      });
      reload();
    }}>
      <label>{t("素材名称")}<input name="name" autoFocus required maxLength={120} defaultValue={editing.name} /></label>
      <label>
        {t("归属剧目")}
        <select name="dramaId" aria-label={t("归属剧目")} defaultValue={editing.dramaId ?? ""}>
          <option value="">{t("通用（不归属特定剧目）")}</option>
          {dramas.map(item => (
            <option key={item.id} value={item.id}>
              {`《${item.title}》${item.archived ? ` (${t("已归档")})` : ""}`}
            </option>
          ))}
        </select>
      </label>
      <label>{t("分类")}<ChoiceSelect domain={editing.kind} name="category" aria-label={t("分类")} existing={editing.categoryKey}
        defaultValue={editing.categoryKey ?? ""} empty={t("未分类")} /></label>
      <label>{t("标签")}<input name="tags" maxLength={2400} defaultValue={editing.tags.join(", ")} placeholder={t("用逗号分隔")} /></label>
    </LibraryDialog>}
    {uploading && <MaterialUpload
      initialKind={kind}
      material={uploading === "new" ? undefined : uploading}
      defaultDramaId={dramaFilter && dramaFilter !== "unassigned" ? dramaFilter : null}
      dramas={dramas}
      close={() => setUploading(null)} done={nextKind => {
        if (uploading === "new") { setTab(nextKind); setKind(nextKind); setArchived(false); setQuery(""); setPage(1); }
        reload();
      }} />}
    {versionId && <MediaVersions list={versions} close={() => setVersionId(null)} />}
    {generating && <MaterialImageGeneration {...generating}
      dramaId={generating.material ? undefined : (dramaFilter && dramaFilter !== "unassigned" ? dramaFilter : undefined)}
      close={() => setGenerating(null)} submitted={generation.refresh} />}
  </>;
}

function MaterialUpload({ initialKind, material, defaultDramaId, dramas, close, done }: {
  initialKind: ComicMaterialKind;
  material?: ComicMaterial;
  defaultDramaId?: string | null;
  dramas: ReturnType<typeof useComicDramaOptions>;
  close: () => void;
  done: (kind: ComicMaterialKind) => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState(material?.kind ?? initialKind);
  return <LibraryDialog title={t(material ? "替换文件" : "上传素材")} submitLabel={t("上传")} close={close} save={async (form, signal) => {
    const file = form.get("file") as File;
    if (material) await comicLibraryApi.replaceMaterial(material.id, file, signal);
    else await comicLibraryApi.materialUpload({
      kind, name: String(form.get("name") ?? "").trim(), categoryKey: String(form.get("category") ?? "") || null,
      tags: comicListWords(String(form.get("tags") ?? "")),
      dramaId: String(form.get("dramaId") ?? "") || null,
    }, file, signal);
    if (!signal.aborted) done(kind);
  }}>
    {material ? <strong>{material.name}</strong> : <>
      <label>{t("素材名称")}<input name="name" autoFocus required maxLength={120} /></label>
      <label>
        {t("归属剧目")}
        <select name="dramaId" aria-label={t("归属剧目")} defaultValue={defaultDramaId ?? ""}>
          <option value="">{t("通用（不归属特定剧目）")}</option>
          {dramas.map(item => (
            <option key={item.id} value={item.id}>
              {`《${item.title}》${item.archived ? ` (${t("已归档")})` : ""}`}
            </option>
          ))}
        </select>
      </label>
      <div className="comic-fields">
        <label>{t("素材分类")}<select value={kind} onChange={event => setKind(event.target.value as ComicMaterialKind)}>
          {comicMaterialKinds.map(value => <option key={value} value={value}>{t(comicMaterialLabels[value])}</option>)}
        </select></label>
        <label>{t("分类")}<ChoiceSelect key={kind} domain={kind} name="category" aria-label={t("分类")} empty={t("未分类")} /></label>
      </div>
      <label>{t("标签")}<input name="tags" maxLength={2400} placeholder={t("用逗号分隔")} /></label>
    </>}
    <label>{t("选择文件")}<input key={kind} name="file" required type="file" accept={comicMaterialUploadAccept[kind]} /></label>
    <small>{t(materialUploadHints[kind])}</small>
  </LibraryDialog>;
}
