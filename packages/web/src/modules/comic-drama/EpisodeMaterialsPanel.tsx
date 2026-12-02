import { useCallback, useEffect, useRef, useState } from "react";
import type { ComicMaterial, ComicMaterialImageKind } from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { useComicDramaOptions } from "./CharacterFormDialog.js";
import { AudioWaveIcon, PropCubeIcon, SceneFrameIcon, SparklesIcon } from "./ComicStudioIcons.js";
import type { ComicStyleSelection } from "./ComicStylePicker.js";
import { comicGenerationApi } from "./generation-api.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { comicGenerationError } from "./GenerationQuoteDialog.js";
import { comicLibraryApi, comicMaterialUploadAccept } from "./library-api.js";
import {
  ChoiceSelect, comicListWords, LibraryDialog, libraryError, LibraryPagination, MediaPreview, MediaVersions, useComicChoices,
} from "./LibraryParts.js";
import { MaterialImageGeneration } from "./MaterialImageGeneration.js";

const episodeMaterialTabs = [
  { kind: "scene", label: "场地", Icon: SceneFrameIcon },
  { kind: "prop", label: "道具", Icon: PropCubeIcon },
  { kind: "sound", label: "音效", Icon: AudioWaveIcon },
] as const;

export type EpisodeMaterialKind = (typeof episodeMaterialTabs)[number]["kind"];

const uploadHints: Record<EpisodeMaterialKind, string> = {
  scene: "JPG、PNG 或 WebP，最多 20 MB",
  prop: "JPG、PNG 或 WebP，最多 20 MB",
  sound: "MP3 或 WAV，最多 15 MB / 30 秒",
};

const isImageKind = (kind: EpisodeMaterialKind): kind is ComicMaterialImageKind => kind === "scene" || kind === "prop";

export function EpisodeMaterialsPanel({
  dramaId,
  dramaTitle,
  style,
  disabled,
  onOpenLibrary,
  onMaterialsChanged,
}: {
  dramaId: string;
  dramaTitle: string;
  style?: ComicStyleSelection;
  disabled: boolean;
  onOpenLibrary?: () => void;
  onMaterialsChanged?: (totalCount: number) => void;
}) {
  const { locale, t } = useI18n();
  const [kind, setKind] = useState<EpisodeMaterialKind>("scene");
  const [query, setQuery] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [page1ByKind, setPage1ByKind] = useState<Partial<Record<EpisodeMaterialKind, Awaited<ReturnType<typeof comicLibraryApi.materials>>>>>({});
  const [page1Error, setPage1Error] = useState(false);
  const [filteredList, setFilteredList] = useState<Awaited<ReturnType<typeof comicLibraryApi.materials>> | "error" | null>(null);
  const [uploading, setUploading] = useState<"new" | ComicMaterial | null>(null);
  const [editing, setEditing] = useState<ComicMaterial | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [generating, setGenerating] = useState<{ kind: ComicMaterialImageKind; material?: ComicMaterial } | null>(null);
  const [submittedRequests, setSubmittedRequests] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const choices = useComicChoices(kind);
  const onChangedRef = useRef(onMaterialsChanged);
  onChangedRef.current = onMaterialsChanged;

  const reload = useCallback(() => setRefresh(i => i + 1), []);

  const generation = useGenerationHistory(comicGenerationApi.materialTakes, 5_000, 0, {
    shouldPoll: data => hasActiveComicTakes(data),
  });
  const matchingTakes = (generation.current ?? []).filter(take => take.dramaId === dramaId || submittedRequests.has(take.requestId));
  const visibleTakes = matchingTakes.filter(take => take.state !== "ready").slice(0, 8);
  const readyKey = generation.current ? matchingTakes.filter(take => take.state === "ready").map(take => take.id).join(",") : null;
  const prevReadyKey = useRef<string | null>(null);
  useEffect(() => {
    if (readyKey === null) return;
    if (prevReadyKey.current !== null && prevReadyKey.current !== readyKey) {
      reload();
    }
    prevReadyKey.current = readyKey;
  }, [readyKey, reload]);

  useEffect(() => {
    setQuery("");
    setSearchDraft("");
    setPage(1);
    setError("");
  }, [dramaId]);

  useEffect(() => {
    const controller = new AbortController();
    setPage1Error(false);
    setPage1ByKind({});
    void Promise.all(episodeMaterialTabs.map(async tab => {
      const res = await comicLibraryApi.materials(
        { kind: tab.kind, dramaId, archived: "false", page: "1" },
        controller.signal,
      );
      return [tab.kind, res] as const;
    })).then(entries => {
      if (controller.signal.aborted) return;
      const nextByKind: Partial<Record<EpisodeMaterialKind, Awaited<ReturnType<typeof comicLibraryApi.materials>>>> = {};
      let total = 0;
      for (const [entryKind, res] of entries) {
        nextByKind[entryKind] = res;
        total += res.entries.length;
      }
      setPage1ByKind(nextByKind);
      onChangedRef.current?.(total);
    }).catch(() => {
      if (!controller.signal.aborted) setPage1Error(true);
    });
    return () => controller.abort();
  }, [dramaId, refresh]);

  useEffect(() => {
    if (!query && page === 1) return;
    const controller = new AbortController();
    setFilteredList(null);
    void comicLibraryApi.materials(
      { kind, dramaId, query, archived: "false", page: String(page) },
      controller.signal,
    ).then(rows => {
      if (!controller.signal.aborted) setFilteredList(rows);
    }).catch(() => {
      if (!controller.signal.aborted) setFilteredList("error");
    });
    return () => controller.abort();
  }, [kind, dramaId, query, page, refresh]);

  const list = !query && page === 1 ? (page1Error ? "error" : (page1ByKind[kind] ?? null)) : filteredList;

  const versions = useCallback((signal: AbortSignal) => (
    versionId ? comicLibraryApi.materialVersions(versionId, signal) : Promise.resolve([])
  ), [versionId]);

  const activeTab = episodeMaterialTabs.find(tab => tab.kind === kind)!;
  const activeKindLabel = t(activeTab.label);

  const removeFromDrama = async (material: ComicMaterial) => {
    if (!window.confirm(t("将「{0}」移出本剧？素材仍保留在全局素材库中，分镜已引用的资源不受影响。", [material.name]))) return;
    setError("");
    try {
      await comicLibraryApi.editMaterial(material.id, {
        name: material.name,
        categoryKey: material.categoryKey,
        tags: material.tags,
        dramaId: null,
      });
      if (page > 1 && list && list !== "error" && !list.more && list.entries.length === 1) setPage(page - 1);
      reload();
    } catch (reason) {
      setError(libraryError(reason));
    }
  };

  return (
    <section className="comic-episode-materials">
      <header className="comic-cast-heading">
        <div>
          <h2>{t("本集素材")}</h2>
          <small>{t("管理《{0}》的场地、道具与音效，上传或 AI 生成后直接归属到这部剧集，全剧各分集共享。", [dramaTitle])}</small>
        </div>
        <div className="comic-actions">
          {onOpenLibrary && (
            <button type="button" onClick={onOpenLibrary}>{t("管理素材库")}</button>
          )}
          <button type="button" disabled={disabled} onClick={() => { setError(""); setAdopting(true); }}>
            ＋ {t("从素材库归入本剧")}
          </button>
          {isImageKind(kind) && (
            <button type="button" disabled={disabled} onClick={() => setGenerating({ kind })}>
              <SparklesIcon size={15} />
              <span>{t(kind === "scene" ? "AI 生成场地" : "AI 生成道具")}</span>
            </button>
          )}
          <button type="button" className="primary" disabled={disabled} onClick={() => setUploading("new")}>
            ＋ {t(kind === "scene" ? "上传场地" : kind === "prop" ? "上传道具" : "上传音效")}
          </button>
        </div>
      </header>

      <nav className="comic-steps comic-episode-material-tabs" aria-label={t("本集素材分类")}>
        {episodeMaterialTabs.map(({ kind: tabKind, label, Icon }) => {
          const stat = page1ByKind[tabKind];
          const badge = stat ? (stat.more ? `${stat.entries.length}+` : stat.entries.length > 0 ? String(stat.entries.length) : null) : null;
          return (
            <button
              key={tabKind}
              type="button"
              aria-pressed={kind === tabKind}
              onClick={() => { setKind(tabKind); setPage(1); setError(""); }}
            >
              <span className="comic-step-icon" aria-hidden="true"><Icon size={14} /></span>
              <span>{t(label)}</span>
              {badge && <small className="comic-step-badge">{badge}</small>}
            </button>
          );
        })}
      </nav>

      {kind === "sound" && (
        <p className="comic-episode-material-note" role="note">
          {t("音效支持本地上传（MP3 / WAV，最多 15 MB / 30 秒）或从素材库选用；暂不支持 AI 生成音效。")}
        </p>
      )}

      {visibleTakes.length > 0 && (
        <div className="comic-episode-material-tasks">
          <strong>{t("素材生成任务")}</strong>
          <ul className="comic-generation-status-list">
            {visibleTakes.map(take => (
              <li key={take.id}>
                <strong>{take.materialName}</strong>
                <ComicTakeStatus take={take} />
                <ImageTakeActions take={take} refreshed={generation.refresh} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <form
        className="comic-history-controls comic-episode-material-search"
        onSubmit={event => {
          event.preventDefault();
          setQuery(searchDraft.trim());
          setPage(1);
        }}
      >
        <input
          aria-label={t("搜索本剧素材名称或标签")}
          value={searchDraft}
          maxLength={120}
          placeholder={t("搜索本剧素材名称或标签")}
          onChange={event => setSearchDraft(event.target.value)}
        />
        <button type="submit">{t("搜索")}</button>
        {query && (
          <button type="button" onClick={() => { setSearchDraft(""); setQuery(""); setPage(1); }}>
            {t("清空")}
          </button>
        )}
      </form>

      {error && <p className="comic-error" role="alert">{t(error)}</p>}

      {list === "error" ? (
        <div className="comic-empty">
          <p>{t("读取失败")}</p>
          <button type="button" onClick={reload}>{t("重新读取")}</button>
        </div>
      ) : list ? (
        <>
          {list.entries.length === 0 ? (
            <div className="comic-empty comic-episode-material-empty">
              <p>{t(query ? "暂无匹配的素材" : "本剧暂无{0}素材", [activeKindLabel])}</p>
              {!disabled && (
                <div className="comic-actions">
                  <button type="button" className="primary" onClick={() => setUploading("new")}>
                    ＋ {t(kind === "scene" ? "上传场地" : kind === "prop" ? "上传道具" : "上传音效")}
                  </button>
                  {isImageKind(kind) && (
                    <button type="button" onClick={() => setGenerating({ kind })}>
                      <SparklesIcon size={15} />
                      <span>{t(kind === "scene" ? "AI 生成场地" : "AI 生成道具")}</span>
                    </button>
                  )}
                  <button type="button" onClick={() => setAdopting(true)}>
                    {t("从素材库归入本剧")}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="comic-library-grid">
              {list.entries.map(material => (
                <article className="comic-library-card" key={material.id}>
                  <MediaPreview key={material.media.id} media={material.media} title={material.name} openOriginal />
                  <strong>{material.name}</strong>
                  <small className="comic-drama-origin-tag">
                    {t("归属 · 《{0}》", [material.dramaTitle ?? dramaTitle])}
                  </small>
                  <small>
                    {[
                      choices.find(entry => entry.key === material.categoryKey)?.labels[locale] ?? material.categoryKey,
                      ...material.tags,
                      material.media.durationMs ? `${(material.media.durationMs / 1000).toFixed(1)} s` : null,
                      t("版本 {0}", [material.version]),
                    ].filter(Boolean).join(" · ")}
                  </small>
                  <div className="comic-actions">
                    <button type="button" onClick={() => setVersionId(material.id)}>{t("版本历史")}</button>
                    {!disabled && (
                      <>
                        <button type="button" onClick={() => setEditing(material)}>{t("编辑")}</button>
                        <button type="button" onClick={() => setUploading(material)}>{t("替换文件")}</button>
                        {isImageKind(kind) && (
                          <button type="button" onClick={() => setGenerating({ kind, material })}>
                            {t("AI 重新生成")}
                          </button>
                        )}
                        <button type="button" onClick={() => void removeFromDrama(material)}>{t("移出本剧")}</button>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          <LibraryPagination page={page} more={list.more} change={setPage} />
        </>
      ) : (
        <p role="status">{t("加载中…")}</p>
      )}

      {editing && (
        <EpisodeMaterialEditDialog
          material={editing}
          close={() => setEditing(null)}
          saved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {uploading && (
        <EpisodeMaterialUploadDialog
          dramaId={dramaId}
          dramaTitle={dramaTitle}
          initialKind={kind}
          material={uploading === "new" ? undefined : uploading}
          close={() => setUploading(null)}
          done={nextKind => {
            if (uploading === "new") {
              setKind(nextKind);
              setQuery("");
              setSearchDraft("");
              setPage(1);
            }
            reload();
          }}
        />
      )}

      {adopting && (
        <EpisodeMaterialAdoptDialog
          kind={kind}
          dramaId={dramaId}
          dramaTitle={dramaTitle}
          close={() => setAdopting(false)}
          adopted={reload}
        />
      )}

      {versionId && <MediaVersions list={versions} close={() => setVersionId(null)} />}

      {generating && (
        <MaterialImageGeneration
          kind={generating.kind}
          material={generating.material}
          dramaId={dramaId}
          dramaTitle={dramaTitle}
          lockDrama
          styleKey={style?.styleKey}
          styleProfile={style?.styleProfile}
          styleReferenceMediaId={style?.styleReferenceMediaId}
          styleReferenceMedia={style?.styleReferenceMedia}
          close={() => setGenerating(null)}
          submitted={result => {
            setSubmittedRequests(prev => new Set(prev).add(result.id));
            generation.refresh();
          }}
        />
      )}
    </section>
  );
}

function EpisodeMaterialEditDialog({
  material,
  close,
  saved,
}: {
  material: ComicMaterial;
  close: () => void;
  saved: () => void;
}) {
  const { t } = useI18n();
  const dramas = useComicDramaOptions();
  const [dramaId, setDramaId] = useState(material.dramaId ?? "");
  return (
    <LibraryDialog
      title={t("编辑素材")}
      submitLabel={t("保存")}
      close={close}
      save={async form => {
        await comicLibraryApi.editMaterial(material.id, {
          name: String(form.get("name") ?? "").trim(),
          categoryKey: String(form.get("category") ?? "") || null,
          tags: comicListWords(String(form.get("tags") ?? "")),
          dramaId: dramaId || null,
        });
        saved();
      }}
    >
      <label>{t("素材名称")}<input name="name" autoFocus required maxLength={120} defaultValue={material.name} /></label>
      <label>
        {t("归属剧目")}
        <select name="dramaId" aria-label={t("归属剧目")} value={dramaId} onChange={event => setDramaId(event.target.value)}>
          <option value="">{t("通用（不归属特定剧目）")}</option>
          {dramas.map(item => (
            <option key={item.id} value={item.id}>
              {`《${item.title}》${item.archived ? ` (${t("已归档")})` : ""}`}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("分类")}
        <ChoiceSelect
          domain={material.kind}
          name="category"
          aria-label={t("分类")}
          existing={material.categoryKey}
          defaultValue={material.categoryKey ?? ""}
          empty={t("未分类")}
        />
      </label>
      <label>{t("标签")}<input name="tags" maxLength={2400} defaultValue={material.tags.join(", ")} placeholder={t("用逗号分隔")} /></label>
    </LibraryDialog>
  );
}

function EpisodeMaterialUploadDialog({
  dramaId,
  dramaTitle,
  initialKind,
  material,
  close,
  done,
}: {
  dramaId: string;
  dramaTitle: string;
  initialKind: EpisodeMaterialKind;
  material?: ComicMaterial;
  close: () => void;
  done: (kind: EpisodeMaterialKind) => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState<EpisodeMaterialKind>(
    material && (material.kind === "scene" || material.kind === "prop" || material.kind === "sound")
      ? material.kind
      : initialKind,
  );
  const [name, setName] = useState(material?.name ?? "");

  return (
    <LibraryDialog
      title={t(material ? "替换文件" : "上传本剧素材")}
      submitLabel={t("上传")}
      close={close}
      save={async (form, signal) => {
        const file = form.get("file") as File;
        if (material) {
          await comicLibraryApi.replaceMaterial(material.id, file, signal);
        } else {
          await comicLibraryApi.materialUpload({
            kind,
            name: name.trim(),
            categoryKey: String(form.get("category") ?? "") || null,
            tags: comicListWords(String(form.get("tags") ?? "")),
            dramaId,
          }, file, signal);
        }
        if (!signal.aborted) done(kind);
      }}
    >
      {material ? (
        <strong>{material.name}</strong>
      ) : (
        <>
          <p className="comic-material-drama-note">
            {t("归属剧目")}：《{dramaTitle}》 · {t("上传后直接归属到这部剧集")}
          </p>
          <label>
            {t("素材名称")}
            <input
              name="name"
              autoFocus
              required
              maxLength={120}
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </label>
          <div className="comic-fields">
            <label>
              {t("素材分类")}
              <select value={kind} onChange={event => setKind(event.target.value as EpisodeMaterialKind)}>
                {episodeMaterialTabs.map(tab => (
                  <option key={tab.kind} value={tab.kind}>{t(tab.label)}</option>
                ))}
              </select>
            </label>
            <label>
              {t("分类")}
              <ChoiceSelect key={kind} domain={kind} name="category" aria-label={t("分类")} empty={t("未分类")} />
            </label>
          </div>
          <label>{t("标签")}<input name="tags" maxLength={2400} placeholder={t("用逗号分隔")} /></label>
        </>
      )}
      <label>
        {t("选择文件")}
        <input
          key={kind}
          name="file"
          required
          type="file"
          accept={comicMaterialUploadAccept[kind]}
          onChange={event => {
            if (material || name.trim()) return;
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            const stem = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120).trim();
            if (stem) setName(stem);
          }}
        />
      </label>
      <small>{t(uploadHints[kind])}</small>
    </LibraryDialog>
  );
}

function EpisodeMaterialAdoptDialog({
  kind,
  dramaId,
  dramaTitle,
  close,
  adopted,
}: {
  kind: EpisodeMaterialKind;
  dramaId: string;
  dramaTitle: string;
  close: () => void;
  adopted: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const [scope, setScope] = useState<"unassigned" | "all">("unassigned");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<Awaited<ReturnType<typeof comicLibraryApi.materials>> | "error" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => { ref.current?.showModal(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    setList(null);
    void comicLibraryApi.materials({
      kind,
      query,
      archived: "false",
      page: String(page),
      ...(scope === "unassigned" ? { dramaId: "unassigned" } : {}),
    }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setList(rows);
    }).catch(() => {
      if (!controller.signal.aborted) setList("error");
    });
    return () => controller.abort();
  }, [kind, scope, query, page, refresh]);

  const adopt = async (item: ComicMaterial) => {
    if (busyId) return;
    if (item.dramaId && item.dramaId !== dramaId) {
      const ok = window.confirm(t("「{0}」当前归属《{1}》，确认改归到《{2}》？", [item.name, item.dramaTitle ?? item.dramaId, dramaTitle]));
      if (!ok) return;
    }
    setBusyId(item.id);
    setError("");
    setNote("");
    try {
      await comicLibraryApi.editMaterial(item.id, {
        name: item.name,
        categoryKey: item.categoryKey,
        tags: item.tags,
        dramaId,
      });
      setNote(t("已将「{0}」归入本剧", [item.name]));
      setRefresh(v => v + 1);
      adopted();
    } catch (reason) {
      setError(comicGenerationError(reason));
    } finally {
      setBusyId(null);
    }
  };

  const candidates = list && list !== "error" ? list.entries.filter(item => item.dramaId !== dramaId) : [];

  return (
    <dialog
      className="comic-dialog comic-dialog--wide"
      ref={ref}
      aria-label={t("从素材库归入本剧")}
      onCancel={event => { event.preventDefault(); close(); }}
    >
      <h2>{t("从素材库归入本剧")}</h2>
      <p className="comic-material-drama-note">
        {t("选择已有{0}素材归入《{1}》", [t(episodeMaterialTabs.find(tab => tab.kind === kind)!.label), dramaTitle])}
      </p>
      <div className="comic-history-controls">
        <label className="comic-character-drama-filter">
          <span>{t("来源范围")}</span>
          <select
            aria-label={t("来源范围")}
            value={scope}
            onChange={event => { setScope(event.target.value as "unassigned" | "all"); setPage(1); }}
          >
            <option value="unassigned">{t("通用素材")}</option>
            <option value="all">{t("全部剧目")}</option>
          </select>
        </label>
        <input
          aria-label={t("搜索素材")}
          value={query}
          maxLength={120}
          placeholder={t("搜索名称、标签或归属剧目")}
          onChange={event => { setQuery(event.target.value); setPage(1); }}
        />
      </div>
      {error && <p className="comic-error" role="alert">{t(error)}</p>}
      {note && <p role="status">{note}</p>}
      {list === "error" ? (
        <button type="button" onClick={() => setRefresh(v => v + 1)}>{t("重新读取")}</button>
      ) : !list ? (
        <p role="status">{t("加载中…")}</p>
      ) : candidates.length === 0 ? (
        <div className="comic-empty">{t("暂无可归入的素材")}</div>
      ) : (
        <div className="comic-library-grid">
          {candidates.map(item => (
            <article className="comic-library-card" key={item.id}>
              <MediaPreview key={item.media.id} media={item.media} title={item.name} thumbOnly />
              <strong>{item.name}</strong>
              <small className="comic-drama-origin-tag" data-unassigned={!item.dramaTitle ? "true" : undefined}>
                {item.dramaTitle ? `《${item.dramaTitle}》` : t("通用素材")}
              </small>
              <div className="comic-actions">
                <button type="button" className="primary" disabled={busyId === item.id} onClick={() => void adopt(item)}>
                  {t(busyId === item.id ? "保存中…" : "归入本剧")}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {list && list !== "error" && <LibraryPagination page={page} more={list.more} change={setPage} />}
      <div className="comic-actions comic-dialog-actions">
        <button type="button" onClick={close}>{t("关闭")}</button>
      </div>
    </dialog>
  );
}
