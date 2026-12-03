import { useCallback, useEffect, useRef, useState } from "react";
import {
  adaptComicClipDraftForModel, checkComicClipIssues, COMIC_DRAMA_ROOT, comicVideoModel, formatComicStyleSummary,
  isComicClipDraftBlank, resolveComicClipAudioMode, resolveComicEpisodeMasterScript,
  type ComicCurrencyAmount, type ComicDirectorApplyInput, type ComicDirectorDecision, type ComicDirectorProposal,
  type ComicDirectorRoleOutcome, type ComicDrama, type ComicDramaContent, type ComicDramaCreateInput,
  type ComicDramaCurrentState, type ComicDramaDetail, type ComicDramaEpisodeBrief, type ComicDramaEpisodeSummary,
  type ComicDramaScriptVersion, type ComicDramaTreeEntry, type ComicDramaUpdateInput, type ComicDramaView,
  type ComicGenerationMode,
} from "@lot-agent/core/comic-drama";
import { ApiClientError, type User } from "../../api/client.js";
import { BrandHeader } from "../../components/BrandHeader.js";
import { useI18n } from "../../i18n/index.js";
import { comicDramaApi } from "./api.js";
import { computeComicBatchPlan } from "./batch-plan.js";
import { comicEditApi, editError } from "./edit-api.js";
import { ComicWorkspaceHierarchyBar } from "./ComicHierarchyBar.js";
import { DramaDialog } from "./DramaDialog.js";
import { DramaHub, type DramaHubTab } from "./DramaHub.js";
import { EpisodeMaterialsPanel } from "./EpisodeMaterialsPanel.js";
import {
  SeriesDialog, type ComicDramaModel, type EpisodeDialogPayload, type PresetDramaTarget, type SeriesModelAdaptOptions,
} from "./SeriesDialog.js";
import { describeComicClipCheckIssue } from "./clip-check-copy.js";
import { SeriesHistory } from "./SeriesHistory.js";
import { CastPanel } from "./CastPanel.js";
import { MediaPreview, useComicChoices } from "./LibraryParts.js";
import { CharacterLibrary } from "./CharacterLibrary.js";
import { MaterialLibrary } from "./MaterialLibrary.js";
import { ComicSettingsPage } from "./ComicSettingsPage.js";
import { Storyboard } from "./Storyboard.js";
import type { MonitorPreviewKind } from "./StoryboardPreview.js";
import { ComicImageGeneration } from "./ComicImageGeneration.js";
import { ComicVideoHistory } from "./ComicVideoHistory.js";
import { ComicEditorSource } from "./ComicEditorSource.js";
import { ComicEditsIndex } from "./ComicEditList.js";
import { ComicDramaEditWorkspace } from "./ComicDramaEditWorkspace.js";
import { ComicEditWorkspace } from "./ComicEditWorkspace.js";
import { ComicDirectorPanel } from "./ComicDirectorPanel.js";
import type { DirectorEnhanceIntent } from "./ComicEnhanceProposal.js";
import type { DirectorRoleChoiceInput } from "./DirectorConfirmations.js";
import { ComicRenderPanel } from "./ComicRenderPanel.js";
import { ComicStudioLanding } from "./ComicStudioLanding.js";
import { ComicEpisodeBudgetDialog } from "./ComicEpisodeBudgetDialog.js";
import { ComicVideoCreditPauses } from "./ComicVideoCreditPauses.js";
import { ComicUsdRateContext, comicCurrencyPoints, formatComicPoints } from "./cost-points.js";
import { comicGenerationApi } from "./generation-api.js";
import { useGenerationHistory } from "./GenerationHistory.js";
import {
  CharactersIcon, ClapperboardIcon, EpisodesIcon, ExportBoxIcon, MaterialsIcon, NewEpisodeIcon,
  ScriptIcon, SettingsIcon, SparklesIcon, StoryboardIcon, TimelineEditIcon, VideoReelIcon,
} from "./ComicStudioIcons.js";
import { comicDirectorApi, comicDirectorError } from "./director-api.js";
import { useComicDramaDraft } from "./useComicDramaDraft.js";
import "./comic-drama.css";
import "./comic-workbench.css";

const dramasPath = COMIC_DRAMA_ROOT + "/dramas";
const dramaPath = (id: string) => dramasPath + "/" + id;
const historyPath = COMIC_DRAMA_ROOT + "/series";
const seriesPath = (id: string) => historyPath + "/" + id;

type Props = {
  user: User;
  pathname: string;
  active: boolean;
  navigate: (path: string) => void;
  replacePath: (path: string) => void;
  onOpenAssistant: () => void;
  onOpenDigitalEmployee: () => void;
  onLogout: () => void;
  models: readonly ComicDramaModel[];
  imageModels?: readonly ComicDramaModel[];
};

const steps = [
  { key: "剧本", label: "本集剧本", Icon: ScriptIcon },
  { key: "选角", label: "本集选角", Icon: CharactersIcon },
  { key: "素材", label: "本集素材", Icon: MaterialsIcon },
  { key: "分镜", label: "分镜", Icon: StoryboardIcon },
  { key: "生成", label: "生成", Icon: SparklesIcon },
  { key: "剪辑", label: "剪辑", Icon: TimelineEditIcon },
] as const;
const libraryPaths = [
  { suffix: "/characters", label: "角色素材库", tone: "violet", Icon: CharactersIcon },
  { suffix: "/materials", label: "素材库", tone: "azure", Icon: MaterialsIcon },
  { suffix: "/settings", label: "设置", tone: "slate", Icon: SettingsIcon },
] as const;
const videosPath = COMIC_DRAMA_ROOT + "/clips";
const voiceLibraryPath = COMIC_DRAMA_ROOT + "/materials/voices";
const editorPath = COMIC_DRAMA_ROOT + "/editor";
const editorSourcesPath = editorPath + "/sources";
const editorSourcePrefix = editorSourcesPath + "/";
const renderHistoryPath = editorPath + "/exports";
const legacyProjectPrefix = editorPath + "/projects/";
const editorDramasPrefix = editorPath + "/dramas/";
const dramaEditorPath = (id: string) => editorDramasPrefix + id;
const dramaEditorEpisodePath = (id: string, epId: string) => `${dramaEditorPath(id)}/episodes/${epId}`;

function hasActiveGeneration(detail: ComicDramaDetail) {
  const isActive = (state: string | undefined) => state === "pending" || state === "running";
  return (detail.summary?.generatingCount ?? 0) > 0 || detail.clips.some(({ progress }) =>
    isActive(progress?.keyframeState) || isActive(progress?.latestVideoState ?? progress?.videoState));
}

export function ComicDramaWorkspace({
  user, pathname, active, navigate, replacePath, onOpenAssistant, onOpenDigitalEmployee, onLogout,
  models, imageModels = [],
}: Props) {
  const { t, locale } = useI18n();
  const [usdToCnyRate, setUsdToCnyRate] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const load = () => void comicGenerationApi.costRate(controller.signal).then(({ usdToCnyRate: rate }) => {
      if (!controller.signal.aborted && Number.isFinite(rate) && rate > 0) setUsdToCnyRate(rate);
    }).catch(() => {});
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [active]);
  const formatCost = (entries: readonly ComicCurrencyAmount[]) => {
    const points = comicCurrencyPoints(entries, usdToCnyRate);
    return points === null ? t("费用待核实") : t("{0} 积分", [formatComicPoints(points, locale)]);
  };
  const styles = useComicChoices("style");
  const { editor, load, refreshDetail, flush, editClip, editScript, reapply, dirty, getDetail } = useComicDramaDraft();
  const detail = editor.detail;
  const series = detail?.series;
  const batchVideoMode = detail?.clips.some(clip =>
    resolveComicClipAudioMode((editor.clips[clip.id]?.draft ?? clip.draft).videoInputs) === "audio_driven") ? "references" : "from_keyframe";
  const [sidebarSummary, setSidebarSummary] = useState<ComicDramaEpisodeSummary | null>(null);
  const [sidebarDrama, setSidebarDrama] = useState<ComicDramaCurrentState | null>(null);
  const [dramaView, setDramaView] = useState<ComicDramaView | null>(null);
  const dramaViewRef = useRef<ComicDramaView | null>(null);
  dramaViewRef.current = dramaView;
  const [dramaTabHint, setDramaTabHint] = useState<DramaHubTab | undefined>(undefined);
  const dramaFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  const setDramaFlush = useCallback((fn: (() => Promise<boolean>) | null) => { dramaFlushRef.current = fn; }, []);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [bgNotice, setBgNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"edit" | "addEpisode" | "videoModel" | null>(null);
  const [presetDrama, setPresetDrama] = useState<PresetDramaTarget | undefined>(undefined);
  const [dramaDialog, setDramaDialog] = useState<{ mode: "create" | "edit"; drama?: ComicDrama; focusVideoModel?: boolean } | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [budgetSeriesId, setBudgetSeriesId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [stage, setStage] = useState<"剧本" | "选角" | "素材" | "分镜" | "生成">("分镜");
  const [dramaMaterialCountOverride, setDramaMaterialCountOverride] = useState<{ dramaId: string; count: number } | null>(null);
  const [openKeyframes, setOpenKeyframes] = useState(false);
  const [quickAction, setQuickAction] = useState<{ mode: ComicGenerationMode; token: number; autoPreview?: boolean } | null>(null);
  const editStoryboardClip = (clipId: string) => { setSelected(clipId); setStage("分镜"); };
  const [selected, setSelected] = useState<string | null>(null);
  const [monitorPreviewKind, setMonitorPreviewKind] = useState<MonitorPreviewKind>("auto");
  const [latest, setLatest] = useState<ComicDramaDetail | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<"detail" | "director" | null>(null);
  const activeDrawerTab = drawerTab ?? (stage === "分镜" ? "detail" : "director");
  const [enhanceIntent, setEnhanceIntent] = useState<DirectorEnhanceIntent | null>(null);
  const [scriptSelection, setScriptSelection] = useState<{ start: number; end: number } | null>(null);
  const clearEnhanceIntent = useCallback(() => setEnhanceIntent(null), []);
  const [breakdownBusy, setBreakdownBusy] = useState(false);
  const [breakdownError, setBreakdownError] = useState<string | null>(null);
  const [breakdownNotice, setBreakdownNotice] = useState<string | null>(null);
  const [breakdownProposal, setBreakdownProposal] = useState<ComicDirectorProposal | null>(null);
  const [directorRefreshToken, setDirectorRefreshToken] = useState(0);
  const [seriesRefresh, setSeriesRefresh] = useState<{ seriesId: string; revision: number } | null>(null);
  const breakdownAbortRef = useRef<AbortController | null>(null);
  const [pendingAutoDialogueEditId, setPendingAutoDialogueEditId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const routeQueue = useRef<Promise<void>>(Promise.resolve());
  const loadedPath = useRef(COMIC_DRAMA_ROOT);
  const history = pathname === historyPath;
  const videoHistory = pathname === videosPath;
  const legacyEditId = pathname.startsWith(legacyProjectPrefix) ? pathname.slice(legacyProjectPrefix.length) : "";
  const pickingSource = pathname === editorSourcesPath;
  const renderHistory = pathname === renderHistoryPath;
  const takeId = pathname.startsWith(editorSourcePrefix) ? pathname.slice(editorSourcePrefix.length) : "";
  const isEditorDramaRoute = pathname.startsWith(editorDramasPrefix);
  const editorDramaSegments = isEditorDramaRoute ? pathname.slice(editorDramasPrefix.length).split("/") : [];
  const editorDramaId = isEditorDramaRoute ? (editorDramaSegments[0] ?? "") : "";
  const editorEpisodeId = isEditorDramaRoute && editorDramaSegments[1] === "episodes"
    ? editorDramaSegments[2]
    : undefined;
  const editId = !legacyEditId && !pickingSource && !renderHistory && !takeId && !isEditorDramaRoute
    && pathname.startsWith(editorPath + "/")
    ? pathname.slice(editorPath.length + 1) : "";
  const editorRoute = pathname === editorPath || pathname.startsWith(editorPath + "/");
  const editGuard = useRef<(() => boolean) | null>(null);
  const setEditGuard = useCallback((guard: (() => boolean) | null) => { editGuard.current = guard; }, []);
  const directDramaId = pathname.startsWith(dramasPath + "/") ? pathname.slice(dramasPath.length + 1) : null;
  const directId = pathname.startsWith(historyPath + "/") ? pathname.slice(historyPath.length + 1) : null;
  const library = libraryPaths.find(({ suffix }) => pathname === COMIC_DRAMA_ROOT + suffix ||
    (suffix === "/materials" && pathname === voiceLibraryPath) ||
    (suffix === "/characters" && pathname.startsWith(COMIC_DRAMA_ROOT + suffix + "/")))?.suffix;
  const characterId = library === "/characters" ? pathname.split("/")[3] : undefined;
  const workspace = !history && !editorRoute && !library && !videoHistory;
  const locked = !!series?.archivedAt || busy;
  const generating = !!detail && hasActiveGeneration(detail);
  const refreshRevision = seriesRefresh && seriesRefresh.seriesId === series?.id ? seriesRefresh.revision : 0;
  const refreshSeriesId = active && workspace && !loading && loadedPath.current === pathname ? series?.id : undefined;
  const refreshSeries = useCallback(async (signal: AbortSignal) => {
    const current = getDetail();
    if (!refreshSeriesId || current?.series.id !== refreshSeriesId) return false;
    const fresh = await comicDramaApi.get(refreshSeriesId, signal);
    if (signal.aborted) return false;
    return !refreshDetail(current, fresh) || hasActiveGeneration(fresh);
  }, [getDetail, refreshDetail, refreshSeriesId]);
  useGenerationHistory(refreshSeriesId && (generating || refreshRevision) ? refreshSeries : null, 5_000, refreshRevision, {
    shouldPoll: active => active,
  });
  const notifySeriesChanged = useCallback(() => {
    const seriesId = getDetail()?.series.id;
    if (!seriesId) return;
    setSeriesRefresh(previous => ({ seriesId, revision: (previous?.revision ?? 0) + 1 }));
  }, [getDetail]);

  // Redirect legacy /comic-drama/editor/projects/:editId to aligned /comic-drama/editor/:editId
  useEffect(() => {
    if (active && legacyEditId) replacePath(editorPath + "/" + legacyEditId);
  }, [active, legacyEditId, replacePath]);

  // Always keep sidebar's current drama and episode summary populated, even on direct subroutes
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void comicDramaApi.currentSummary(controller.signal).then(res => {
      if (!controller.signal.aborted) setSidebarSummary(res.summary);
    }).catch(() => {});
    if (!(workspace && !directDramaId && !directId)) {
      void comicDramaApi.currentDrama(controller.signal).then(res => {
        if (!controller.signal.aborted) setSidebarDrama(res);
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [active, retry, historyRefresh, workspace, directDramaId, directId]);

  useEffect(() => {
    if (detail?.summary && !detail.series.archivedAt) {
      setSidebarSummary(detail.summary);
    }
  }, [detail?.series.archivedAt, detail?.summary]);

  useEffect(() => {
    setScriptSelection(null);
    breakdownAbortRef.current?.abort();
    breakdownAbortRef.current = null;
    setBreakdownBusy(false);
    setBreakdownError(null);
    setBreakdownNotice(null);
    setBreakdownProposal(null);
  }, [series?.id]);

  useEffect(() => () => breakdownAbortRef.current?.abort(), []);

  const flushAll = useCallback(async () => {
    if (!await flush()) return false;
    if (dramaFlushRef.current && !await dramaFlushRef.current()) return false;
    return true;
  }, [flush]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    setNotice(null);
    routeQueue.current = routeQueue.current.then(async () => {
      if (!live) return;
      if (!await flushAll()) {
        if (live && pathname !== loadedPath.current) replacePath(loadedPath.current);
        return;
      }
      if (!live || !workspace) return;
      if (directDramaId) {
        let view = await comicDramaApi.getDrama(directDramaId, controller.signal);
        if (!view.drama.archivedAt && live) view = await comicDramaApi.openDrama(directDramaId);
        if (live) {
          loadedPath.current = pathname;
          setLatest(null);
          load(null);
          setDramaView(view);
          if (!view.drama.archivedAt) {
            setSidebarDrama({
              dramaId: view.drama.id, seriesId: null, drama: view.drama,
              episodeCount: view.episodes.length, castCount: view.cast.length,
            });
          }
        }
        return;
      }
      if (directId) {
        let result = await comicDramaApi.get(directId, controller.signal);
        if (result && !result.series.archivedAt && live) result = await comicDramaApi.open(directId);
        if (live) {
          loadedPath.current = pathname;
          setLatest(null);
          setDramaView(null);
          load(result);
          if (result?.summary && !result.series.archivedAt) setSidebarSummary(result.summary);
        }
        return;
      }
      const cur = await comicDramaApi.currentDrama(controller.signal);
      if (!live) return;
      if (cur.seriesId) {
        const result = await comicDramaApi.get(cur.seriesId, controller.signal);
        if (live) {
          loadedPath.current = pathname;
          setLatest(null);
          setDramaView(null);
          load(result);
          if (result?.summary && !result.series.archivedAt) setSidebarSummary(result.summary);
        }
      } else if (cur.dramaId) {
        const view = await comicDramaApi.getDrama(cur.dramaId, controller.signal);
        if (live) {
          loadedPath.current = pathname;
          setLatest(null);
          load(null);
          setDramaView(view);
          setSidebarDrama(cur);
        }
      } else if (live) {
        loadedPath.current = pathname;
        setLatest(null);
        setDramaView(null);
        load(null);
      }
    }).catch(() => { if (live) setLoadError(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; controller.abort(); };
  }, [active, directDramaId, directId, flushAll, getDetail, load, pathname, replacePath, retry, workspace]);

  const leave = async (callback: () => void) => {
    if (!busyRef.current && (editGuard.current?.() ?? true) && await flushAll()) callback();
  };
  const warnGeneratingIfSwitching = (targetId?: string) => {
    const activeSum = detail?.summary ?? sidebarSummary;
    if (activeSum && activeSum.generatingCount > 0 && (!targetId || activeSum.seriesId !== targetId)) {
      setBgNotice(t("当前剧集仍有 {0} 个成片在生成，会在后台继续", [activeSum.generatingCount]));
    } else {
      setBgNotice(null);
    }
  };
  const handleError = (error: unknown) => {
    if (error instanceof ApiClientError && error.status === 429) return t("操作太频繁，请稍后再试");
    if (error instanceof ApiClientError && error.code === "MODEL_UNAVAILABLE") return t("视频模型不可用，请重新选择");
    if (error instanceof ApiClientError && error.code === "DIRECTOR_PROPOSAL_STALE") return t("剧集已更新，请基于最新修订生成提案");
    if (error instanceof ApiClientError && error.status === 409) return t("剧集已更新，请读取最新版本");
    return t("操作失败，请重试");
  };
  async function run(operation: () => Promise<void>, report: (message: string | null) => void = setNotice) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    report(null);
    try {
      if (!await flushAll()) return false;
      await operation();
      return true;
    } catch (error) {
      report(handleError(error));
      return false;
    } finally { busyRef.current = false; setBusy(false); }
  }
  const saved = (result: ComicDramaDetail) => {
    warnGeneratingIfSwitching(result.series.id);
    setDramaView(null);
    load(result);
    if (result.clips.length === 0 && result.script?.content?.trim()) {
      setStage("剧本");
    }
    if (result.summary && !result.series.archivedAt) setSidebarSummary(result.summary);
    loadedPath.current = seriesPath(result.series.id);
    navigate(loadedPath.current);
  };
  const openDramaHub = (id: string, tab?: DramaHubTab) => void leave(() => {
    setDramaTabHint(tab);
    navigate(dramaPath(id));
  });
  const reloadDramaView = useCallback(async () => {
    const id = dramaView?.drama.id;
    if (!id) return;
    try {
      const fresh = await comicDramaApi.getDrama(id);
      setDramaView(fresh);
    } catch { /* ignore */ }
  }, [dramaView?.drama.id]);
  const changeContent = (apply: (id: string, revision: number) => Promise<ComicDramaContent>, then?: (result: ComicDramaContent) => void) =>
    run(async () => {
      const current = getDetail();
      if (!current) return;
      const result = await apply(current.series.id, current.series.revision);
      const refreshed = await comicDramaApi.get(current.series.id).catch(() => null);
      if (refreshed) load(refreshed);
      else load({ ...current, series: { ...current.series, revision: result.seriesRevision }, script: result.script, clips: result.clips, cast: result.cast });
      then?.(result);
    });
  const showDialog = (next: NonNullable<typeof dialog>, preset?: PresetDramaTarget) => void leave(() => {
    setModalError(null);
    const latestDrama = dramaViewRef.current?.drama;
    const resolvedPreset = preset && latestDrama && preset.id === latestDrama.id && preset.scriptContent === undefined
      ? { ...preset, scriptContent: latestDrama.scriptContent }
      : preset && latestDrama && preset.id === latestDrama.id && latestDrama.scriptContent !== preset.scriptContent
        ? { ...preset, scriptContent: latestDrama.scriptContent }
        : preset;
    setPresetDrama(resolvedPreset);
    setDialog(next);
  });
  const showDramaDialog = (mode: "create" | "edit", drama?: ComicDrama, focusVideoModel = false) => void leave(() => {
    setModalError(null);
    const current = dramaViewRef.current?.drama;
    setDramaDialog({ mode, drama: current && current.id === drama?.id ? current : drama, focusVideoModel });
  });
  const saveDialog = (fields: EpisodeDialogPayload, modelAdapt?: SeriesModelAdaptOptions) => run(async () => {
    const current = getDetail();
    if ((dialog === "edit" || dialog === "videoModel") && current) {
      const { initialScript: _ignored, ...updateFields } = fields;
      const updated = await comicDramaApi.update(current.series.id, updateFields, current.series.revision);
      if (modelAdapt?.apply && fields.videoModel) {
        for (const clip of current.clips) {
          const adapted = adaptComicClipDraftForModel(clip.draft, fields.videoModel, {
            clampDuration: modelAdapt.clampDuration,
            cast: current.cast,
          });
          if (adapted.changed) {
            await comicDramaApi.saveClip(updated.id, clip.id, adapted.draft, clip.revision);
          }
        }
      }
      const fresh = await comicDramaApi.get(updated.id).catch(() => null);
      if (fresh) {
        load(fresh);
        if (fresh.summary && !fresh.series.archivedAt) setSidebarSummary(fresh.summary);
      } else {
        load({ ...current, series: updated });
        if (sidebarSummary?.seriesId === updated.id) {
          setSidebarSummary({ ...sidebarSummary, title: updated.title, episodeNo: updated.episodeNo ?? 1 });
        }
      }
      setHistoryRefresh(v => v + 1);
    } else if (dialog === "addEpisode" && presetDrama) {
      const created = await comicDramaApi.createEpisode(presetDrama.id, {
        title: fields.title,
        logline: fields.logline,
        episodeNo: fields.episodeNo,
        styleKey: fields.styleKey,
        styleProfile: fields.styleProfile,
        styleReferenceMediaId: fields.styleReferenceMediaId,
        aspectRatio: fields.aspectRatio,
        videoModel: fields.videoModel,
        sourceSeriesId: fields.sourceSeriesId,
        inheritCastAndStyle: fields.inheritCastAndStyle,
        ...(fields.initialScript !== undefined ? { initialScript: fields.initialScript } : {}),
      });
      setHistoryRefresh(v => v + 1);
      saved(created);
    }
  }, setModalError);

  const saveDramaDialog = (fields: ComicDramaCreateInput | ComicDramaUpdateInput) => run(async () => {
    if (dramaDialog?.mode === "edit" && dramaDialog.drama) {
      const updated = await comicDramaApi.updateDrama(dramaDialog.drama.id, fields as ComicDramaUpdateInput);
      if (dramaView && dramaView.drama.id === updated.id) {
        setDramaView({ ...dramaView, drama: updated });
      }
      const current = getDetail();
      if (current && current.series.dramaId === dramaDialog.drama.id) {
        const fresh = await comicDramaApi.get(current.series.id).catch(() => null);
        if (fresh) {
          load(fresh);
          if (fresh.summary && !fresh.series.archivedAt) setSidebarSummary(fresh.summary);
        }
      }
      setHistoryRefresh(v => v + 1);
    } else {
      const created = await comicDramaApi.createDrama(fields as ComicDramaCreateInput);
      setHistoryRefresh(v => v + 1);
      if (created.detail) {
        saved(created.detail);
      } else {
        const initialView: ComicDramaView = { drama: created.drama, episodes: [], cast: [] };
        load(null);
        setDramaView(initialView);
        setDramaTabHint("outline");
        setSidebarDrama({
          dramaId: created.drama.id, seriesId: null, drama: created.drama, episodeCount: 0, castCount: 0,
        });
        loadedPath.current = dramaPath(created.drama.id);
        navigate(loadedPath.current);
      }
    }
  }, setModalError);

  const commitInlineTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!series || !trimmed || trimmed === series.title) return;
    void run(async () => {
      const current = getDetail();
      if (!current) return;
      const updated = await comicDramaApi.update(current.series.id, {
        title: trimmed, logline: current.series.logline, seriesGroup: current.series.seriesGroup,
        episodeNo: current.series.episodeNo, styleKey: current.series.styleKey,
        styleProfile: current.series.styleProfile ?? null,
        styleReferenceMediaId: current.series.styleReferenceMediaId ?? null,
        aspectRatio: current.series.aspectRatio, videoModel: current.series.videoModel,
      }, current.series.revision);
      load({ ...current, series: updated });
      if (sidebarSummary?.seriesId === updated.id) setSidebarSummary({ ...sidebarSummary, title: updated.title });
    });
  };

  const checkLatest = async () => {
    if (!series) return;
    try { setLatest(await comicDramaApi.get(series.id)); }
    catch { setNotice(t("读取最新版本失败，请重试")); }
  };
  const issueClip = latest?.clips.find(clip => clip.id === editor.issue?.target);
  const issueIsScript = editor.issue?.target === "script";
  const [preTtsBusyClipId, setPreTtsBusyClipId] = useState<string | null>(null);
  const [preTtsSeriesBusy, setPreTtsSeriesBusy] = useState(false);
  const [preTtsNotice, setPreTtsNotice] = useState<string | null>(null);
  const [preTtsError, setPreTtsError] = useState<string | null>(null);
  const [preTtsRetry, setPreTtsRetry] = useState<{ clipId: string; lineId: string; attemptId: string | null } | null>(null);

  const dismissPreTtsFeedback = () => {
    setPreTtsNotice(null);
    setPreTtsError(null);
    setPreTtsRetry(null);
  };

  const handlePreTtsClip = async (clipId: string, retry?: NonNullable<typeof preTtsRetry>) => {
    if (preTtsBusyClipId || preTtsSeriesBusy) return;
    dismissPreTtsFeedback();
    setPreTtsBusyClipId(clipId);
    try {
      if (!await flushAll()) return;
      const current = getDetail();
      if (!current) return;
      const target = current.clips.find(entry => entry.id === clipId);
      if (!target) return;
      const revisions = {
        expectedSeriesRevision: current.series.revision,
        expectedClipRevision: target.revision,
      };
      const res = retry
        ? await comicEditApi.releasePreTtsLine(current.series.id, target.id, retry.lineId, {
          ...revisions, expectedAttemptId: retry.attemptId, acknowledgePossibleCharge: true,
        })
        : await comicEditApi.preTtsClip(current.series.id, target.id, revisions);
      const fresh = await comicDramaApi.get(current.series.id);
      load(fresh);
      const speechSec = +(res.preTts.speechDurationMs / 1000).toFixed(1);
      const targetSec = +(res.preTts.recommendedDurationMs / 1000).toFixed(0);
      setPreTtsNotice(
        res.preTts.exceedsMaxSeconds
          ? t("预合成完成：实测语音 {0} 秒加上余量超出当前模型单镜上限，建议拆分台词或切换长时长模型。", [speechSec])
          : t("分镜 {0} 预合成定轴完成：实测语音 {1} 秒，已锁定分镜 {2} 秒（复用缓存 {3} / 新合成 {4}）。", [
            target.ordinal, speechSec, targetSec, res.cachedCount, res.synthesizedCount,
          ]),
      );
    } catch (reason) {
      setPreTtsError(editError(reason));
      if (reason instanceof ApiClientError && reason.code === "EDIT_SPEECH_UNKNOWN") {
        const { lineId, attemptId } = reason.details;
        if (typeof lineId === "string" && (typeof attemptId === "string" || attemptId === null)) {
          setPreTtsRetry({ clipId, lineId, attemptId });
        }
      }
    } finally {
      setPreTtsBusyClipId(null);
    }
  };

  const retryPreTtsClip = () => {
    if (!preTtsRetry || preTtsBusyClipId || preTtsSeriesBusy) return;
    if (!window.confirm(t("原配音可能已计费。重新合成可能再次计费，确定继续？"))) return;
    void handlePreTtsClip(preTtsRetry.clipId, preTtsRetry);
  };

  const handlePreTtsSeries = async () => {
    if (preTtsBusyClipId || preTtsSeriesBusy) return;
    dismissPreTtsFeedback();
    setPreTtsSeriesBusy(true);
    try {
      if (!await flushAll()) return;
      const current = getDetail();
      if (!current) return;
      const res = await comicEditApi.preTtsSeries(current.series.id, {
        expectedSeriesRevision: current.series.revision,
      });
      const fresh = await comicDramaApi.get(current.series.id);
      load(fresh);
      setPreTtsNotice(t(
        "全集预合成定轴完成：已处理 {0} 镜（新合成 {1} / 缓存 {2}），无台词跳过 {3} 镜{4}。",
        [
          res.processedCount,
          res.synthesizedCount,
          res.cachedCount,
          res.skippedNoLinesCount,
          res.exceededMaxCount > 0 ? `，${t("{0} 镜超时长上限", [res.exceededMaxCount])}` : "",
        ],
      ));
      if (res.failedCount > 0) {
        const failures = res.items.filter(item => item.status === "failed").map(item => {
          const code = item.errorCode ?? "EDIT_SPEECH_UNAVAILABLE";
          const message = editError(new ApiClientError(code, 503, code));
          return t("分镜 {0}：{1}", [item.ordinal, t(message)]);
        });
        setPreTtsError(failures.join(" / "));
      }
    } catch (reason) {
      setPreTtsError(editError(reason));
    } finally {
      setPreTtsSeriesBusy(false);
    }
  };

  const openVideo = (id: string, clipId: string) => void leave(() => {
    setSelected(clipId);
    setOpenKeyframes(false);
    setStage("生成");
    setQuickAction({ mode: "from_keyframe", token: Date.now(), autoPreview: false });
    navigate(seriesPath(id));
  });
  const openClipGeneration = (clipId: string, videoMode: boolean) => void leave(() => {
    setSelected(clipId);
    setOpenKeyframes(!videoMode);
    setStage("生成");
    setQuickAction({ mode: videoMode ? "from_keyframe" : "keyframe", token: Date.now(), autoPreview: false });
  });
  const choose = (id: string) => void leave(() => navigate(editorSourcePrefix + id));
  const openEdit = (id: string) => navigate(editorPath + "/" + id);
  const openDramaEditor = (dId: string, epId?: string) =>
    void leave(() => navigate(epId ? dramaEditorEpisodePath(dId, epId) : dramaEditorPath(dId)));
  const openCreateEpisodeFromEditor = (dId: string) => void leave(async () => {
    try {
      const fresh = await comicDramaApi.getDrama(dId);
      setModalError(null);
      setPresetDrama({
        id: fresh.drama.id,
        title: fresh.drama.title,
        styleKey: fresh.drama.styleKey,
        styleProfile: fresh.drama.styleProfile ?? null,
        styleReferenceMediaId: fresh.drama.styleReferenceMediaId ?? null,
        styleReferenceMedia: fresh.drama.styleReferenceMedia ?? null,
        aspectRatio: fresh.drama.aspectRatio,
        videoModel: fresh.drama.videoModel,
        nextEpisodeNo: Math.max(0, ...fresh.episodes.map(ep => ep.episodeNo)) + 1,
        latestEpisodeId: fresh.episodes.at(-1)?.id ?? null,
        castCount: fresh.cast.length,
        episodes: fresh.episodes,
        scriptContent: fresh.drama.scriptContent,
      });
      setDialog("addEpisode");
    } catch {
      openDramaHub(dId, "episodes");
    }
  });
  const applyProposal = async (
    proposal: ComicDirectorProposal,
    decision?: ComicDirectorDecision | Omit<ComicDirectorApplyInput, "expectedRevision">,
  ) => {
    let result: ComicDirectorProposal | undefined;
    await run(async () => {
      const current = getDetail();
      const expectedRevision = proposal.input.action === "enhance"
        ? (proposal.appliedRevision ?? proposal.baseRevision)
        : proposal.baseRevision;
      if (!current || current.series.revision !== expectedRevision) {
        setNotice(t("剧集已更新，请基于最新修订生成提案"));
        if (current) load(await comicDramaApi.get(current.series.id));
        return;
      }
      try {
        result = await comicDirectorApi.apply(current.series.id, proposal.id, expectedRevision, decision);
      } catch (error) {
        if (error instanceof ApiClientError && (error.code === "DIRECTOR_PROPOSAL_STALE" || error.code === "REVISION_CONFLICT")) {
          load(await comicDramaApi.get(current.series.id));
        }
        throw error;
      }
      if (result.sequelId) saved(await comicDramaApi.get(result.sequelId));
      else load(await comicDramaApi.get(current.series.id));
      if (breakdownProposal?.id === proposal.id) setBreakdownProposal(null);
    });
    return result;
  };
  const cancelBreakdown = () => {
    breakdownAbortRef.current?.abort();
    breakdownAbortRef.current = null;
    setBreakdownBusy(false);
  };
  const generateStoryboardFromScript = async () => {
    if (locked || breakdownBusy) return;
    const savedDetail = await flush() ? getDetail() : null;
    if (!savedDetail) return;
    const scriptSource = savedDetail.script?.content?.trim() ?? "";
    if (!scriptSource) {
      setBreakdownError(t("当前剧集暂无剧本内容，请先编写或生成剧本"));
      return;
    }
    breakdownAbortRef.current?.abort();
    const controller = new AbortController();
    breakdownAbortRef.current = controller;
    setStage("分镜");
    setBreakdownBusy(true);
    setBreakdownError(null);
    setBreakdownNotice(null);
    setBreakdownProposal(null);
    const language = locale === "en" || locale === "id" ? locale : "zh";
    try {
      const proposal = await comicDirectorApi.propose(savedDetail.series.id, {
        requestId: crypto.randomUUID(),
        expectedRevision: savedDetail.series.revision,
        mode: "paste",
        language,
        text: scriptSource,
        action: "breakdown",
      }, controller.signal);
      if (controller.signal.aborted) return;
      setDirectorRefreshToken(v => v + 1);
      if (proposal.status !== "ready" || !proposal.proposal?.clips?.length) {
        setBreakdownError(t("未生成可用分镜，请检查模型账号或剧本内容后重试"));
        return;
      }
      const latestDetail = getDetail() ?? savedDetail;
      const allBlank = latestDetail.clips.length === 0
        || latestDetail.clips.every(clip => isComicClipDraftBlank(clip.draft));
      if (allBlank) {
        const decision = latestDetail.clips.length > 0 ? "replace" : "append";
        await comicDirectorApi.apply(savedDetail.series.id, proposal.id, proposal.baseRevision, decision);
        if (controller.signal.aborted) return;
        const fresh = await comicDramaApi.get(savedDetail.series.id);
        if (controller.signal.aborted) return;
        load(fresh);
        if (fresh.summary && !fresh.series.archivedAt) setSidebarSummary(fresh.summary);
        setSelected(fresh.clips[0]?.id ?? null);
        setBreakdownNotice(t("AI 已根据本集剧本生成 {0} 个分镜并自动填入，可直接微调。", [fresh.clips.length]));
        setDirectorRefreshToken(v => v + 1);
        setHistoryRefresh(v => v + 1);
      } else {
        setBreakdownProposal(proposal);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setBreakdownError(t(comicDirectorError(error)));
      if (error instanceof ApiClientError && (error.status === 409 || error.code === "DIRECTOR_PROPOSAL_STALE")) {
        notifySeriesChanged();
      }
    } finally {
      if (breakdownAbortRef.current === controller) breakdownAbortRef.current = null;
      if (!controller.signal.aborted) setBreakdownBusy(false);
    }
  };
  const applyBreakdownPreview = async (decision: "append" | "replace") => {
    if (!breakdownProposal) return;
    const applied = await applyProposal(breakdownProposal, decision);
    if (applied) {
      setBreakdownProposal(null);
      setDirectorRefreshToken(v => v + 1);
      setHistoryRefresh(v => v + 1);
      const fresh = getDetail();
      if (fresh?.clips.length) {
        setSelected(decision === "replace" ? fresh.clips[0]!.id : fresh.clips.at(-1)!.id);
      }
      setBreakdownNotice(t("已应用 AI 拆分分镜，可直接调整参数。"));
    }
  };
  const dismissBreakdownPreview = async () => {
    if (!breakdownProposal || !series) return;
    try {
      await comicDirectorApi.dismiss(series.id, breakdownProposal.id);
      setBreakdownProposal(null);
      setDirectorRefreshToken(v => v + 1);
    } catch (error) {
      setBreakdownError(t(comicDirectorError(error)));
    }
  };
  const applyDirectorRole = async (proposal: ComicDirectorProposal, index: number, input: DirectorRoleChoiceInput) => {
    let outcome: ComicDirectorRoleOutcome | undefined;
    await run(async () => {
      const current = getDetail();
      if (!current) return;
      const targetId = proposal.sequelId ?? current.series.id;
      const targetDetail = targetId === current.series.id ? current : await comicDramaApi.get(targetId);
      outcome = await comicDirectorApi.role(current.series.id, proposal.id, index, { ...input, expectedRevision: targetDetail.series.revision });
      load(await comicDramaApi.get(current.series.id));
    });
    return outcome;
  };

  const activeNavSummary = series && !series.archivedAt
    ? (detail?.summary ?? {
      dramaId: series.dramaId, dramaTitle: detail?.drama?.title ?? series.seriesGroup ?? series.title,
      episodeNo: series.episodeNo ?? 1, episodeCount: detail?.episodes?.length ?? 1,
      seriesId: series.id, title: series.title, archived: false, clipCount: detail.clips.length,
      completedCount: detail.clips.filter(c => c.progress?.videoState === "ready").length, generatingCount: 0,
      totalDurationMs: detail.clips.reduce((s, c) => s + c.draft.durationMs, 0),
      estimatedMicros: null, estimatedUnverifiedCount: 0, spentMicros: 0, spentUnverifiedCount: 0, currency: "CNY" as const,
    })
    : sidebarSummary;

  const activeClip = detail ? (detail.clips.find(clip => clip.id === selected) ?? detail.clips[0] ?? null) : null;
  const activeClipId = activeClip?.id ?? null;
  useEffect(() => {
    setMonitorPreviewKind("auto");
  }, [activeClipId]);
  const episodeSummary = detail?.summary;
  const dramaTitle = dramaView?.drama.title ?? detail?.drama?.title ?? series?.seriesGroup ?? series?.title ?? "";
  const episodeNo = series?.episodeNo ?? 1;
  const episodeVideoLabel = comicVideoModel(series?.videoModel)?.label ?? series?.videoModel;
  const siblingEpisodes = dramaView?.episodes ?? detail?.episodes ?? [];
  const activeClipScene = activeClip ? (editor.clips[activeClip.id]?.draft.scene ?? activeClip.draft.scene) : "";
  const activeDramaId = dramaView?.drama.id ?? series?.dramaId ?? sidebarDrama?.dramaId ?? sidebarSummary?.dramaId ?? null;
  const activeDramaName = dramaView?.drama.title ?? detail?.drama?.title ?? sidebarDrama?.drama?.title ?? sidebarSummary?.dramaTitle ?? null;
  const activeDramaPreset: PresetDramaTarget | undefined = dramaView ? {
    id: dramaView.drama.id,
    title: dramaView.drama.title,
    styleKey: dramaView.drama.styleKey,
    styleProfile: dramaView.drama.styleProfile ?? null,
    styleReferenceMediaId: dramaView.drama.styleReferenceMediaId ?? null,
    styleReferenceMedia: dramaView.drama.styleReferenceMedia ?? null,
    aspectRatio: dramaView.drama.aspectRatio,
    videoModel: dramaView.drama.videoModel,
    nextEpisodeNo: Math.max(0, ...dramaView.episodes.map(ep => ep.episodeNo)) + 1,
    latestEpisodeId: dramaView.episodes.at(-1)?.id ?? null,
    castCount: dramaView.cast.length,
    episodes: dramaView.episodes,
    scriptContent: dramaView.drama.scriptContent,
  } : series ? {
    id: series.dramaId,
    title: dramaTitle,
    styleKey: detail?.drama?.styleKey ?? series.styleKey,
    styleProfile: detail?.drama?.styleProfile ?? series.styleProfile ?? null,
    styleReferenceMediaId: detail?.drama?.styleReferenceMediaId ?? series.styleReferenceMediaId ?? null,
    styleReferenceMedia: detail?.drama?.styleReferenceMedia ?? series.styleReferenceMedia ?? null,
    aspectRatio: detail?.drama?.aspectRatio ?? series.aspectRatio,
    videoModel: detail?.drama?.videoModel ?? series.videoModel,
    nextEpisodeNo: Math.max(0, ...siblingEpisodes.map(ep => ep.episodeNo), episodeNo) + 1,
    latestEpisodeId: siblingEpisodes.at(-1)?.id ?? series.id,
    castCount: detail?.dramaCastCount ?? 0,
    episodes: siblingEpisodes,
    scriptContent: detail?.drama?.scriptContent,
  } : undefined;
  const presetFromTree = (drama: ComicDramaTreeEntry): PresetDramaTarget => ({
    id: drama.id,
    title: drama.title,
    styleKey: drama.styleKey,
    styleProfile: drama.styleProfile ?? null,
    styleReferenceMediaId: drama.styleReferenceMediaId ?? null,
    styleReferenceMedia: drama.styleReferenceMedia ?? null,
    aspectRatio: drama.aspectRatio,
    videoModel: drama.videoModel,
    nextEpisodeNo: Math.max(0, ...drama.episodes.map(ep => ep.episodeNo)) + 1,
    latestEpisodeId: drama.episodes.at(-1)?.id ?? null,
    castCount: drama.castCount ?? 0,
    episodes: drama.episodes,
    scriptContent: drama.scriptContent,
  });
  const changeEpisode = async (entry: ComicDramaEpisodeBrief, action: "archive" | "remove") => {
    await comicDramaApi[action](entry.id, entry.revision);
    if (getDetail()?.series.id === entry.id) load(null);
    if (sidebarSummary?.seriesId === entry.id) setSidebarSummary(null);
    if (dramaView && dramaView.drama.id === entry.dramaId) {
      const fresh = await comicDramaApi.getDrama(dramaView.drama.id).catch(() => null);
      if (fresh) setDramaView(fresh);
    }
  };
  const changeDrama = async (drama: ComicDramaTreeEntry, action: "archive" | "remove") => {
    if (action === "archive") await comicDramaApi.archiveDrama(drama.id, drama.revision);
    else await comicDramaApi.removeDrama(drama.id, drama.revision);
    if (getDetail()?.series.dramaId === drama.id) load(null);
    if (dramaView?.drama.id === drama.id) setDramaView(null);
    if (sidebarSummary?.dramaId === drama.id) setSidebarSummary(null);
    if (sidebarDrama?.dramaId === drama.id) setSidebarDrama(null);
  };
  const handleChangeEpisode = async (entry: ComicDramaEpisodeBrief, action: "archive" | "remove") => {
    if (action === "remove" && !window.confirm(t(entry.clipCount > 0 ? "删除此剧集？已导出的正片不会删除。" : "删除此剧集？"))) return false;
    return run(async () => {
      await changeEpisode(entry, action);
      setHistoryRefresh(v => v + 1);
    });
  };
  const removeArchived = async (entry: ComicDramaTreeEntry | ComicDramaEpisodeBrief) => {
    let failure: string | null = null;
    const removed = await run(
      () => "episodes" in entry ? changeDrama(entry, "remove") : changeEpisode(entry, "remove"),
      message => { failure = message; },
    );
    if (!removed) throw new Error(failure ?? t("操作失败，请重试"));
  };

  return <ComicUsdRateContext value={usdToCnyRate}><div className="comic-workspace">
    <aside className="comic-sidebar">
      <BrandHeader user={user} onLogout={() => void leave(onLogout)} onOpenAssistant={() => void leave(onOpenAssistant)}
        onOpenDigitalEmployee={() => void leave(onOpenDigitalEmployee)} onOpenComicDrama={() => void leave(() => navigate(COMIC_DRAMA_ROOT))}
        activeModule="comicDrama" />
      <nav className="comic-nav" aria-label={t("漫剧工厂")}>
        <button className="comic-nav-new primary" type="button" onClick={() => showDramaDialog("create")}>
          <span className="comic-nav-new-icon" aria-hidden="true"><NewEpisodeIcon size={16} /></span>
          <span>{t("新建新剧")}</span>
        </button>

        <div className="comic-nav-group">
          <span className="comic-nav-section" aria-hidden="true">{t("创作工坊")}</span>
          <button
            type="button"
            className={`comic-nav-current${activeDramaName || activeNavSummary ? " has-series" : ""}`}
            aria-current={workspace && !series ? "page" : undefined}
            onClick={() => void leave(() => navigate(activeDramaId ? dramaPath(activeDramaId) : COMIC_DRAMA_ROOT))}
          >
            <span className="comic-nav-icon" data-tone="jade" aria-hidden="true"><ClapperboardIcon size={16} /></span>
            <span className="comic-nav-current-copy">
              <small className="comic-nav-drama-name">
                {activeDramaName ? t("当前剧目 · 全剧筹备") : t("当前剧目")}
              </small>
              <strong>
                {activeDramaName ? `《${activeDramaName}》` : t("工作区")}
              </strong>
              {dramaView ? (
                <small className="comic-nav-progress">
                  {t("角色 {0}", [dramaView.cast.length])} · {t("共 {0} 集", [dramaView.episodes.length])}
                </small>
              ) : activeNavSummary ? (
                <small className="comic-nav-progress">
                  {`${t("第 {0} 集", [activeNavSummary.episodeNo ?? 1])} · `}
                  {series && activeClip ? `${t("分镜 {0}/{1}", [activeClip.ordinal, detail.clips.length])} · ` : ""}
                  {t("已完成 {0}/{1}", [activeNavSummary.completedCount, activeNavSummary.clipCount])}
                  {activeNavSummary.generatingCount > 0 && <> · {t("生成中 {0}", [activeNavSummary.generatingCount])}</>}
                </small>
              ) : sidebarDrama?.drama ? (
                <small className="comic-nav-progress">
                  {t("角色 {0}", [sidebarDrama.castCount])} · {t("共 {0} 集", [sidebarDrama.episodeCount])}
                </small>
              ) : null}
            </span>
          </button>
          {workspace && (dramaView || series) && activeDramaPreset && (
            <div className="comic-nav-episodes" aria-label={t("本剧分集")}>
              {siblingEpisodes.map(ep => (
                <button
                  key={ep.id}
                  type="button"
                  className="comic-nav-ep-item"
                  aria-current={ep.id === series?.id ? "true" : undefined}
                  onClick={() => void leave(() => {
                    if (ep.id !== series?.id) {
                      warnGeneratingIfSwitching(ep.id);
                      navigate(seriesPath(ep.id));
                    }
                  })}
                >
                  <span className="comic-nav-ep-no">{t("第 {0} 集", [ep.episodeNo])}</span>
                  <span className="comic-nav-ep-title">{ep.title}</span>
                </button>
              ))}
              {!locked && !(dramaView?.drama.archivedAt) && (
                <button type="button" className="comic-nav-ep-add" onClick={() => showDialog("addEpisode", activeDramaPreset)}>
                  ＋ {siblingEpisodes.length === 0 ? t("创建第 1 集") : t("新增分集")}
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="comic-nav-item"
            aria-current={history ? "page" : undefined}
            onClick={() => void leave(() => navigate(historyPath))}
          >
            <span className="comic-nav-icon" data-tone="jade" aria-hidden="true"><EpisodesIcon size={15} /></span>
            <span>{t("历史剧集")}</span>
          </button>
        </div>

        <div className="comic-nav-group">
          <span className="comic-nav-section" aria-hidden="true">{t("美术与资产")}</span>
          {libraryPaths.map(({ suffix, label, tone, Icon }) => (
            <button
              type="button"
              key={suffix}
              className="comic-nav-item"
              aria-current={library === suffix ? "page" : undefined}
              onClick={() => void leave(() => navigate(COMIC_DRAMA_ROOT + suffix))}
            >
              <span className="comic-nav-icon" data-tone={tone} aria-hidden="true"><Icon size={15} /></span>
              <span>{t(label)}</span>
            </button>
          ))}
        </div>

        <div className="comic-nav-group">
          <span className="comic-nav-section" aria-hidden="true">{t("成片与剪辑")}</span>
          <button
            type="button"
            className="comic-nav-item"
            aria-current={videoHistory ? "page" : undefined}
            onClick={() => void leave(() => navigate(videosPath))}
          >
            <span className="comic-nav-icon" data-tone="gold" aria-hidden="true"><VideoReelIcon size={15} /></span>
            <span>{t("历史成片")}</span>
          </button>
          <button
            type="button"
            className="comic-nav-item"
            aria-current={editorRoute && !renderHistory ? "page" : undefined}
            onClick={() => void leave(() => navigate(editorPath))}
          >
            <span className="comic-nav-icon" data-tone="coral" aria-hidden="true"><TimelineEditIcon size={15} /></span>
            <span>{t("剪辑工作台")}</span>
          </button>
          <button
            type="button"
            className="comic-nav-item"
            aria-current={renderHistory ? "page" : undefined}
            onClick={() => void leave(() => navigate(renderHistoryPath))}
          >
            <span className="comic-nav-icon" data-tone="slate" aria-hidden="true"><ExportBoxIcon size={15} /></span>
            <span>{t("导出历史")}</span>
          </button>
        </div>
      </nav>
    </aside>
    <main className="comic-page" aria-busy={loading || busy}>
      {bgNotice && (
        <div className="comic-generation-note comic-bg-notice" role="status">
          <span>{bgNotice}</span>
          <button type="button" onClick={() => setBgNotice(null)}>{t("知道了")}</button>
        </div>
      )}
      {notice && <div className="comic-error" role="alert">{notice} <button type="button" onClick={() => {
        loadedPath.current = "";
        load(null);
        setRetry(value => value + 1);
      }} disabled={dirty}>{t("重新读取")}</button></div>}
      {editor.issue && <div className="comic-error" role="alert">
        {t(editor.issue.kind === "conflict" ? "其他窗口已更新，未保存的编辑仍在本页" : "自动保存失败，未保存的编辑仍在本页")}
        {editor.issue.kind === "failed" ? <button type="button" onClick={() => void flush(true)}>{t("重试保存")}</button>
          : <button type="button" onClick={() => void checkLatest()}>{t("对比最新版本")}</button>}
        {latest && editor.issue.kind === "conflict" && <div className="comic-compare">
          <strong>{t("服务器版本")}</strong>
          <pre>{issueIsScript ? latest.script?.content || "—" : issueClip ? [
            issueClip.draft.scene, t("{0} 秒", [issueClip.draft.durationMs / 1000]), ...issueClip.draft.shots.map(shot => shot.description),
            ...issueClip.draft.lines.map(line => line.text),
          ].join("\n") : t("分镜已被删除")}</pre>
          <div className="comic-actions">
            <button type="button" onClick={() => { load(latest); setLatest(null); }}>{t("放弃本地改动并载入")}</button>
            <button type="button" disabled={!!latest.series.archivedAt || (!issueIsScript && !issueClip)}
              onClick={() => { reapply(latest); setLatest(null); }}>{t("使用本地改动重新保存")}</button>
          </div>
        </div>}
      </div>}
      {loading ? <p role="status">{t("加载中…")}</p> : loadError ?
        <div className="comic-empty"><p>{t("剧集暂时无法读取")}</p>
          <button type="button" onClick={() => setRetry(value => value + 1)}>{t("重试")}</button></div>
        : history ? <SeriesHistory busy={busy} refreshToken={historyRefresh} focusDramaId={activeDramaId}
          open={id => void leave(() => { warnGeneratingIfSwitching(id); navigate(seriesPath(id)); })}
          derive={(id, action, inherit) => run(async () => saved(await comicDramaApi.derive(id, action, inherit)))}
          change={handleChangeEpisode}
          removeArchived={removeArchived}
          onCreateDrama={() => showDramaDialog("create")}
          onOpenDrama={id => openDramaHub(id)}
          onOpenDramaEditor={dId => openDramaEditor(dId)}
          onEditEpisode={(dId, epId) => openDramaEditor(dId, epId)}
          onEditDrama={drama => showDramaDialog("edit", drama)}
          onAddEpisode={drama => showDialog("addEpisode", presetFromTree(drama))}
          onDramaChange={async (drama, action) => {
            const msg = action === "remove"
              ? t("删除整部剧集？其下所有分集也将被删除，已导出的正片不会删除。")
              : t("归档整部剧集？其下所有分集也将一并归档。");
            if (!window.confirm(msg)) return false;
            return run(async () => {
              await changeDrama(drama, action);
              setHistoryRefresh(v => v + 1);
            });
          }} />
        : library === "/characters" ? <CharacterLibrary characterId={characterId}
          open={id => navigate(COMIC_DRAMA_ROOT + "/characters" + (id ? "/" + id : ""))} />
        : library === "/materials" ? <MaterialLibrary key={pathname} initialVoiceTab={pathname === voiceLibraryPath} />
        : library === "/settings" ? <ComicSettingsPage videoModels={models} imageModels={imageModels} />
        : renderHistory ? <ComicRenderPanel />
        : isEditorDramaRoute ? <ComicDramaEditWorkspace
          key={editorDramaId}
          dramaId={editorDramaId}
          seriesId={editorEpisodeId}
          setGuard={setEditGuard}
          openVideo={openVideo}
          openVoiceLibrary={() => void leave(() => navigate(voiceLibraryPath))}
          openDramaHub={(dId, tab) => openDramaHub(dId, tab)}
          openEpisodeProduction={epId => void leave(() => { warnGeneratingIfSwitching(epId); navigate(seriesPath(epId)); })}
          openDramaTaskSelect={dId => void leave(() => navigate(dramaEditorPath(dId)))}
          openEpisodeEditor={(dId, epId) => navigate(dramaEditorEpisodePath(dId, epId))}
          openCreateEpisode={openCreateEpisodeFromEditor}
          exit={() => void leave(() => navigate(editorPath))}
        />
        : editId ? <ComicEditWorkspace key={editId} id={editId} setGuard={setEditGuard} openVideo={openVideo}
          openVoiceLibrary={() => void leave(() => navigate(voiceLibraryPath))}
          autoOpenDialogue={pendingAutoDialogueEditId === editId}
          onAutoDialogueOpened={() => setPendingAutoDialogueEditId(null)}
          onOpenDramaSelect={dId => void leave(() => navigate(dramaEditorPath(dId)))}
          onEpisodeProduction={epId => void leave(() => { warnGeneratingIfSwitching(epId); navigate(seriesPath(epId)); })}
          onSwitchEpisode={(dId, epId) => navigate(dramaEditorEpisodePath(dId, epId))}
          exit={() => void leave(() => navigate(editorPath))} />
        : editorRoute && takeId ? <ComicEditorSource key={takeId} takeId={takeId} open={openVideo} openEdit={openEdit}
          openDramaEdit={(dId, epId) => openDramaEditor(dId, epId)}
          browse={() => navigate(editorSourcesPath)} />
        : videoHistory || pickingSource ? <ComicVideoHistory key={pathname} picker={pickingSource} open={openVideo}
          choose={choose} openEdit={openEdit} openDramaEdit={(dId, epId) => navigate(dramaEditorEpisodePath(dId, epId))} />
        : editorRoute ? <ComicEditsIndex
          currentDramaId={activeDramaId}
          currentSeries={activeNavSummary?.seriesId ?? series?.id}
          open={(nextId, opts) => {
            if (opts?.openAutoDialogue) setPendingAutoDialogueEditId(nextId);
            openEdit(nextId);
          }}
          openDramaTask={(dId, epId) => navigate(epId ? dramaEditorEpisodePath(dId, epId) : dramaEditorPath(dId))}
          openDramaHub={dId => openDramaHub(dId, "episodes")}
          browse={() => navigate(editorSourcesPath)} />
        : dramaView ? (
          <DramaHub
            view={dramaView}
            busy={busy}
            initialTab={dramaTabHint}
            onUpdated={next => {
              dramaViewRef.current = next;
              setDramaView(next);
              if (!next.drama.archivedAt) {
                setSidebarDrama({
                  dramaId: next.drama.id, seriesId: null, drama: next.drama,
                  episodeCount: next.episodes.length, castCount: next.cast.length,
                });
              }
            }}
            onReload={reloadDramaView}
            onEditDrama={(drama, focusVideoModel) => showDramaDialog("edit", drama, focusVideoModel)}
            onAddEpisode={options => {
              if (!activeDramaPreset) return;
              showDialog("addEpisode", {
                ...activeDramaPreset,
                ...(options?.episodeNo !== undefined ? { nextEpisodeNo: options.episodeNo } : {}),
                ...(options?.scriptContent !== undefined ? { scriptContent: options.scriptContent } : {}),
              });
            }}
            onOpenEpisode={epId => void leave(() => { warnGeneratingIfSwitching(epId); navigate(seriesPath(epId)); })}
            onOpenEditor={() => openDramaEditor(dramaView.drama.id)}
            onEditEpisode={epId => openDramaEditor(dramaView.drama.id, epId)}
            onDeriveEpisode={(epId, action, inherit) => run(async () => saved(await comicDramaApi.derive(epId, action, inherit)))}
            onChangeEpisode={handleChangeEpisode}
            onOpenHistory={() => void leave(() => navigate(historyPath))}
            onOpenCharacters={charId => void leave(() => navigate(COMIC_DRAMA_ROOT + "/characters" + (charId ? "/" + charId : "")))}
            onRegisterFlush={setDramaFlush}
          />
        ) : !series || !detail ? (
          <ComicStudioLanding
            onCreateSeries={() => showDramaDialog("create")}
            onOpenHistory={() => void leave(() => navigate(historyPath))}
            onOpenCharacters={() => void leave(() => navigate(COMIC_DRAMA_ROOT + "/characters"))}
            onOpenMaterials={() => void leave(() => navigate(COMIC_DRAMA_ROOT + "/materials"))}
            onOpenEditor={() => void leave(() => navigate(editorPath))}
          />
        ) : <>
          <header className="comic-heading comic-episode-slate">
            <div className="comic-episode-meta">
              {editingTitle && !locked ? (
                <input
                  className="comic-inline-title-input"
                  aria-label={t("剧集名称")}
                  maxLength={120}
                  autoFocus
                  value={titleDraft}
                  onChange={e => setTitleDraft(e.target.value)}
                  onBlur={commitInlineTitle}
                  onKeyDown={e => {
                    if (e.key === "Enter") commitInlineTitle();
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                />
              ) : (
                <h1
                  className={!locked ? "comic-editable-title" : undefined}
                  title={!locked ? t("点击编辑标题") : undefined}
                  onClick={() => { if (!locked) { setTitleDraft(series.title); setEditingTitle(true); } }}
                >
                  {series.title}
                </h1>
              )}
              {series.logline && <p>{series.logline}</p>}
              {episodeSummary && (() => {
                const costs = episodeSummary.costs;
                return <div className="comic-episode-stats" aria-label={t("本集进度与费用")}>
                  <span>{t("{0} 个分镜", [episodeSummary.clipCount])}</span>
                  <span>{t("已完成 {0}/{1}", [episodeSummary.completedCount, episodeSummary.clipCount])}</span>
                  {episodeSummary.generatingCount > 0 && <span>{t("生成中 {0}", [episodeSummary.generatingCount])}</span>}
                  <span>{t("总时长 {0} 秒", [+(episodeSummary.totalDurationMs / 1000).toFixed(1)])}</span>
                  <span>
                    {costs.settled.length > 0
                      ? t("已花费 {0}", [formatCost(costs.settled)])
                      : t("已花费 暂无实扣")}
                  </span>
                  {costs.quotedUnbilled.length > 0 && (
                    <span>{t("未出账估算 {0}", [formatCost(costs.quotedUnbilled)])}</span>
                  )}
                  {(costs.pendingReconcileCount > 0 || (costs.unbilledReadyCount > 0 && costs.quotedUnbilled.length === 0)) && (
                    <span>{t("待核对 {0} 笔", [costs.pendingReconcileCount])}</span>
                  )}
                </div>;
              })()}
            </div>
            <ComicWorkspaceHierarchyBar
              dramaTitle={dramaTitle}
              episodeCount={siblingEpisodes.length || 1}
              episodeId={series.id}
              episodeNo={episodeNo}
              episodeTitle={series.title}
              episodes={siblingEpisodes}
              activeClipOrdinal={activeClip?.ordinal ?? null}
              activeClipScene={activeClipScene}
              totalClips={detail.clips.length}
              locked={locked}
              onSelectEpisode={targetId => void leave(() => {
                warnGeneratingIfSwitching(targetId);
                navigate(seriesPath(targetId));
              })}
              onAddEpisode={() => { if (activeDramaPreset) showDialog("addEpisode", activeDramaPreset); }}
              onOpenDrama={() => openDramaHub(series.dramaId, "outline")}
              onEditDrama={() => {
                if (detail.drama) showDramaDialog("edit", detail.drama);
                else showDialog("edit");
              }}
              onOpenDramaHistory={() => void leave(() => navigate(historyPath))}
              onFocusClip={activeClip ? () => editStoryboardClip(activeClip.id) : undefined}
            />
            <div className="comic-actions">
              <span className="comic-ratio">
                {series.aspectRatio} · {formatComicStyleSummary(series.styleKey, series.styleProfile, locale, {
                  dictionaryLabel: styles.find(style => style.key === series.styleKey)?.labels[locale],
                })}{series.styleReferenceMediaId ? ` · ${t("参考图")}` : ""}
              </span>
              {locked ? episodeVideoLabel && <span className="comic-ratio">{episodeVideoLabel}</span> : (
                <button type="button" className="comic-ratio comic-model-trigger" onClick={() => showDialog("videoModel")}>
                  {episodeVideoLabel ? t("更换视频模型 · {0}", [episodeVideoLabel]) : t("更换视频模型")}
                </button>
              )}
              <small
                className="comic-save-pill"
                data-state={series.archivedAt ? "archived" : editor.issue ? "issue" : editor.saving || dirty ? "saving" : "saved"}
                role="status"
              >
                {t(series.archivedAt ? "已归档" : editor.saving || dirty && !editor.issue ? "保存中…" : editor.issue ? "未保存" : "已保存")}
              </small>
              {(() => {
                const kfPlan = computeComicBatchPlan(detail.clips, "keyframe");
                const vidPlan = computeComicBatchPlan(detail.clips, batchVideoMode);
                const kfLabel = kfPlan.allCompleted
                  ? t("首帧已完成")
                  : kfPlan.remainingCount > 0
                    ? t("生成首帧（{0} + 余 {1}）", [kfPlan.batchIds.length, kfPlan.remainingCount])
                    : kfPlan.batchIds.length > 0
                      ? t("生成首帧（{0}）", [kfPlan.batchIds.length])
                      : t("生成全部首帧");
                const vidLabel = vidPlan.allCompleted
                  ? t("视频已完成")
                  : vidPlan.remainingCount > 0
                    ? t("生成视频（{0} + 余 {1}）", [vidPlan.batchIds.length, vidPlan.remainingCount])
                    : vidPlan.batchIds.length > 0
                      ? t("生成视频（{0}）", [vidPlan.batchIds.length])
                      : t("生成全部视频");
                return <>
                  <button type="button" disabled={locked || !detail.clips.length} onClick={() => void leave(() => {
                    setOpenKeyframes(true); setStage("生成"); setQuickAction({ mode: "keyframe", token: Date.now() });
                  })}>{kfLabel}</button>
                  <button type="button" disabled={locked || !detail.clips.length} onClick={() => void leave(() => {
                    setOpenKeyframes(false);
                    setStage("生成");
                    setQuickAction({ mode: batchVideoMode, token: Date.now() });
                  })}>{vidLabel}</button>
                </>;
              })()}
               <button type="button" onClick={() => openDramaEditor(series.dramaId, series.id)}>{t("去剪辑")}</button>
               <button type="button" onClick={() => void leave(() => setBudgetSeriesId(series.id))}>{t("整集费用预估")}</button>
              <button type="button" disabled={locked} onClick={() => showDialog("edit")}>{t("编辑分集")}</button>
              <button type="button" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(v => !v)}>
                {t(drawerOpen ? "收起侧栏" : "展开助手")}
              </button>
            </div>
          </header>

          <ComicVideoCreditPauses
            key={series.id}
            seriesId={series.id}
            active={generating}
            revision={refreshRevision}
            onResumed={notifySeriesChanged}
            label={id => {
              const clip = detail.clips.find(clip => clip.id === id);
              return clip ? t("分镜 {0}", [clip.ordinal]) : t("视频");
            }}
          />
          {budgetSeriesId === series.id && <ComicEpisodeBudgetDialog detail={detail} close={() => setBudgetSeriesId(null)} />}

          <nav className="comic-steps comic-stage-dock" aria-label={t("制作步骤")}>
            {steps.map(({ key: step, label, Icon }, index) => {
              const materialBadgeCount = dramaMaterialCountOverride?.dramaId === series.dramaId
                ? dramaMaterialCountOverride.count
                : (detail.dramaMaterialCount ?? 0);
              const stepBadge = step === "剧本" ? (detail.script ? `v${detail.script.version}` : null)
                : step === "选角" ? (detail.cast.length ? String(detail.cast.length) : null)
                  : step === "素材" ? (materialBadgeCount ? String(materialBadgeCount) : null)
                    : step === "分镜" ? (detail.clips.length ? String(detail.clips.length) : null)
                      : step === "生成" && episodeSummary ? `${episodeSummary.completedCount}/${episodeSummary.clipCount}`
                        : null;
              return (
                <button
                  key={step}
                  type="button"
                  aria-pressed={stage === step}
                  onClick={() => {
                    if (step === "生成") void leave(() => { if (stage !== step) setOpenKeyframes(false); setStage(step); });
                    else if (step === "剪辑") openDramaEditor(series.dramaId, series.id);
                    else setStage(step);
                  }}
                >
                  <span className="comic-step-index">{index + 1}</span>
                  <span className="comic-step-icon" aria-hidden="true"><Icon size={14} /></span>
                  <span>{t(label)}</span>
                  {stepBadge && <small className="comic-step-badge">{stepBadge}</small>}
                </button>
              );
            })}
          </nav>

          {stage !== "分镜" && stage !== "素材" && <div className="comic-cast-strip" aria-label={t("本集角色")}>
            <strong className="comic-cast-strip-label">{t("本集选角")}</strong>
            {detail.cast.length === 0 ? <small>{t("尚未为本集选角")}</small> : (
              <div className="comic-cast-strip-chips">
                {detail.cast.map(entry => (
                  <button key={entry.snapshot.characterId} type="button" className="comic-cast-chip" onClick={() => setStage("选角")}>
                    <span>{entry.snapshot.name}</span>
                    <small>{entry.snapshot.outfitName}</small>
                    {entry.hasUpdates && <i className="comic-update-dot" title={t("角色库有更新")} />}
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="comic-cast-strip-manage" onClick={() => setStage("选角")}>{t("管理选角")}</button>
          </div>}

          <div className={`comic-workbench-body${drawerOpen ? "" : " drawer-collapsed"}`} data-storyboard={stage === "分镜" || undefined}>
            <div className="comic-workbench-main">
              {stage === "剧本" ? (() => {
                const scriptText = editor.script?.content ?? detail.script?.content ?? "";
                const matchedMaster = detail.drama?.scriptContent?.trim()
                  ? resolveComicEpisodeMasterScript(detail.drama.scriptContent, episodeNo)
                  : null;
                const refScriptText = matchedMaster?.matched === "episode"
                  ? matchedMaster.content
                  : (detail.drama?.scriptContent ?? "");
                const copyEpisodeLabel = matchedMaster?.matched === "episode"
                  ? t("带入第 {0} 集剧本到本集", [episodeNo])
                  : t("带入全剧剧本到本集");
                const hasSelection = !!scriptSelection
                  && scriptSelection.end > scriptSelection.start
                  && scriptSelection.end <= scriptText.length
                  && scriptText.slice(scriptSelection.start, scriptSelection.end).trim().length > 0;
                return (
                  <section className="comic-edit-card comic-script">
                    {(detail.drama?.outline?.trim() || detail.drama?.scriptContent?.trim()) && (
                      <details className="comic-drama-ref-box">
                        <summary>{t("参考整部剧大纲与总剧本")}</summary>
                        <div className="comic-drama-ref-body">
                          {detail.drama?.outline?.trim() && (
                            <div>
                              <strong>{t("全剧大纲")}</strong>
                              <pre>{detail.drama.outline}</pre>
                            </div>
                          )}
                          {detail.drama?.scriptContent?.trim() && (
                            <div>
                              <strong>
                                {matchedMaster?.matched === "episode"
                                  ? t("全剧剧本 · 第 {0} 集", [episodeNo])
                                  : t("全剧剧本")}
                              </strong>
                              <pre>{refScriptText.slice(0, 4000)}{refScriptText.length > 4000 ? "…" : ""}</pre>
                            </div>
                          )}
                          <div className="comic-actions">
                            {!locked && !scriptText.trim() && matchedMaster && matchedMaster.matched !== "none" && (
                              <button type="button" onClick={() => editScript(matchedMaster.content)}>
                                {copyEpisodeLabel}
                              </button>
                            )}
                            <button type="button" onClick={() => openDramaHub(series.dramaId, "script")}>
                              {t("去编辑全剧筹备")}
                            </button>
                          </div>
                        </div>
                      </details>
                    )}
                    <label>{t("剧本正文")}<textarea aria-label={t("剧本正文")} rows={16} maxLength={20000} disabled={locked}
                      value={scriptText}
                      onChange={event => { setScriptSelection(null); editScript(event.target.value); }}
                      onSelect={event => {
                        const { selectionStart, selectionEnd } = event.currentTarget;
                        setScriptSelection(selectionEnd > selectionStart ? { start: selectionStart, end: selectionEnd } : null);
                      }} /></label>
                    <div className="comic-actions">
                      {detail.script && <small>{t("版本 {0}", [detail.script.version])}</small>}
                      {!locked && !scriptText.trim() && matchedMaster && matchedMaster.matched !== "none" && (
                        <button type="button" onClick={() => editScript(matchedMaster.content)}>
                          {copyEpisodeLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={locked || !scriptText.trim()}
                        onClick={() => void leave(() => {
                          setDrawerOpen(true);
                          setDrawerTab("director");
                          setEnhanceIntent({ token: Date.now(), target: { scope: "script_full" } });
                        })}
                      >
                        {t("AI 增强整篇剧本")}
                      </button>
                      <button
                        type="button"
                        disabled={locked || !scriptText.trim()}
                        onClick={() => void leave(() => {
                          setDrawerOpen(true);
                          setDrawerTab("director");
                          setEnhanceIntent({
                            token: Date.now(),
                            target: { scope: "script_excerpt", ...(hasSelection ? { ranges: [scriptSelection!] } : {}) },
                          });
                        })}
                      >
                        {t(hasSelection ? "AI 增强选中原文" : "AI 增强段落")}
                      </button>
                      {!locked && (
                        <button
                          type="button"
                          className="primary comic-ai-button"
                          disabled={locked || breakdownBusy || !scriptText.trim()}
                          onClick={() => void generateStoryboardFromScript()}
                        >
                          <SparklesIcon size={14} />
                          <span>{t(breakdownBusy ? "AI 拆分中…" : "AI 生成分镜")}</span>
                        </button>
                      )}
                    </div>
                    <ScriptVersionViewer seriesId={series.id} currentVersion={detail.script?.version ?? 0} />
                  </section>
                );
              })() : stage === "选角" ? (
                <CastPanel key={series.id} seriesId={series.id} dramaId={series.dramaId} dramaTitle={dramaTitle} revision={series.revision}
                  cast={detail.cast} dramaCastCount={detail.dramaCastCount ?? 0}
                  style={{
                    styleKey: series.styleKey, styleProfile: series.styleProfile ?? null,
                    styleReferenceMediaId: series.styleReferenceMediaId ?? null, styleReferenceMedia: series.styleReferenceMedia ?? null,
                  }}
                  onSyncDramaCast={() => changeContent((id, revision) => comicDramaApi.syncEpisodeCastFromDrama(id, revision))}
                  onOpenLibrary={charId => void leave(() => navigate(COMIC_DRAMA_ROOT + "/characters" + (charId ? "/" + charId : "")))}
                  disabled={locked || !!editor.issue} change={change => changeContent((id, revision) => comicDramaApi.changeCast(id, revision, change))} />
              ) : stage === "素材" ? (
                <EpisodeMaterialsPanel
                  key={series.dramaId}
                  dramaId={series.dramaId}
                  dramaTitle={dramaTitle}
                  style={{
                    styleKey: series.styleKey,
                    styleProfile: series.styleProfile ?? null,
                    styleReferenceMediaId: series.styleReferenceMediaId ?? null,
                    styleReferenceMedia: series.styleReferenceMedia ?? null,
                  }}
                  disabled={locked || !!editor.issue}
                  onOpenLibrary={() => void leave(() => navigate(COMIC_DRAMA_ROOT + "/materials"))}
                  onMaterialsChanged={count => setDramaMaterialCountOverride({ dramaId: series.dramaId, count })}
                />
              ) : stage === "生成" ? (
                <ComicImageGeneration key={series.id} detail={detail} selected={selected} select={setSelected}
                  choose={choose} editClip={editStoryboardClip}
                  initialMode={openKeyframes ? "keyframe" : undefined}
                  quickAction={quickAction}
                  onQuickActionHandled={() => setQuickAction(null)} onSeriesChanged={notifySeriesChanged}
                  onSwitchVideoModel={() => showDialog("videoModel")}
                  disabled={locked || !!editor.issue} getSaved={async () => await flush() ? getDetail() : null} />
              ) : (
                <Storyboard dramaTitle={dramaTitle} series={series} clips={detail.clips} cast={detail.cast} drafts={editor.clips}
                  locked={locked} disabled={locked || !!editor.issue || breakdownBusy} selected={selected} select={setSelected} edit={editClip}
                  onOpenGeneration={openClipGeneration}
                  onOpenEditor={() => openDramaEditor(series.dramaId, series.id)}
                  previewKind={monitorPreviewKind}
                  onPreviewKindChange={setMonitorPreviewKind}
                  hasScript={!!(editor.script?.content ?? detail.script?.content ?? "").trim()}
                  scriptCharCount={(editor.script?.content ?? detail.script?.content ?? "").trim().length}
                  breakdownBusy={breakdownBusy}
                  breakdownError={breakdownError}
                  breakdownNotice={breakdownNotice}
                  breakdownProposal={breakdownProposal}
                  onGenerateFromScript={() => void generateStoryboardFromScript()}
                  onCancelBreakdown={cancelBreakdown}
                  onDismissBreakdownError={() => setBreakdownError(null)}
                  onDismissBreakdownNotice={() => setBreakdownNotice(null)}
                  onApplyBreakdownPreview={decision => void applyBreakdownPreview(decision)}
                  onDismissBreakdownPreview={() => void dismissBreakdownPreview()}
                  onGoScript={() => setStage("剧本")}
                  onPreTtsClip={handlePreTtsClip}
                  onPreTtsSeries={handlePreTtsSeries}
                  preTtsBusyClipId={preTtsBusyClipId}
                  preTtsSeriesBusy={preTtsSeriesBusy}
                  preTtsNotice={preTtsNotice}
                  preTtsError={preTtsError}
                  preTtsRetryClipId={preTtsRetry?.clipId}
                  onRetryPreTts={retryPreTtsClip}
                  onDismissPreTtsFeedback={dismissPreTtsFeedback}
                  add={afterClipId => changeContent(
                    (sid, revision) => comicDramaApi.addClip(sid, revision, afterClipId ? { afterClipId } : undefined),
                    result => setSelected(afterClipId
                      ? result.clips[result.clips.findIndex(c => c.id === afterClipId) + 1]?.id ?? null
                      : result.clips.at(-1)?.id ?? null),
                  )}
                  copy={id => changeContent((sid, revision) => comicDramaApi.copyClip(sid, id, revision))}
                  remove={id => {
                    if (window.confirm(t("删除此分镜？"))) changeContent((sid, revision) => comicDramaApi.removeClip(sid, id, revision));
                  }}
                  reorder={ids => changeContent((id, revision) => comicDramaApi.reorder(id, ids, revision))}
                  onEnhanceClip={clipId => void leave(() => {
                    setSelected(clipId);
                    setDrawerOpen(true);
                    setDrawerTab("director");
                    setEnhanceIntent({ token: Date.now(), target: { scope: "clips", clipIds: [clipId] } });
                  })} />
              )}
            </div>

            {drawerOpen && (
              <aside className="comic-right-drawer" aria-label={t("右侧辅助面板")}>
                <div className="comic-actions comic-drawer-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={activeDrawerTab === "detail"} onClick={() => setDrawerTab("detail")}>
                    {t("成片详情")}
                  </button>
                  <button type="button" role="tab" aria-selected={activeDrawerTab === "director"} onClick={() => setDrawerTab("director")}>
                    {t("导演助手")}
                  </button>
                </div>
                {activeDrawerTab === "detail" ? (
                  <ClipInspectorDrawer
                    detail={detail}
                    clip={activeClip ? { ...activeClip, draft: editor.clips[activeClip.id]?.draft ?? activeClip.draft } : null}
                    locked={locked || !!editor.issue}
                    previewKind={monitorPreviewKind}
                    onSelectPreview={kind => {
                      setMonitorPreviewKind(kind);
                      setStage("分镜");
                    }}
                    onAddCast={(clipId, characterId) => {
                      const target = detail.clips.find(c => c.id === clipId);
                      if (!target) return;
                      const currentDraft = editor.clips[clipId]?.draft ?? target.draft;
                      const member = detail.cast.find(c => c.snapshot.characterId === characterId);
                      if (!member || (currentDraft.cast ?? []).some(a => a.characterId === characterId)) return;
                      const slot = member.snapshot.assets.find(asset => asset.kind === "slot" && asset.key === "front")
                        ?? member.snapshot.assets.find(asset => asset.kind === "slot");
                      editClip(clipId, {
                        ...currentDraft,
                        cast: [...(currentDraft.cast ?? []), { characterId, slotKey: slot?.key ?? null, expressionKey: null }],
                      });
                    }}
                    goStoryboard={stage === "分镜" ? undefined : editStoryboardClip}
                    goGenerate={openClipGeneration}
                  />
                ) : (
                  <ComicDirectorPanel key={series.id} detail={detail} generationStage={stage === "生成"} locked={locked || !!editor.issue}
                    getSaved={async () => await flush() ? getDetail() : null} apply={applyProposal} applyRole={applyDirectorRole}
                    openClip={id => openVideo(series.id, id)} editClip={editStoryboardClip}
                    reviewKeyframe={clipId => {
                      setSelected(clipId);
                      setOpenKeyframes(true);
                      setStage("生成");
                      setQuickAction({ mode: "keyframe", token: Date.now(), autoPreview: false });
                    }}
                    onSeriesChanged={notifySeriesChanged}
                    selectedClipId={activeClip?.id ?? null} enhanceIntent={enhanceIntent}
                    onEnhanceIntentHandled={clearEnhanceIntent} refreshToken={directorRefreshToken} />
                )}
              </aside>
            )}
          </div>
        </>}
    </main>
    {dialog && <SeriesDialog
      series={dialog !== "addEpisode" ? series : undefined}
      clips={dialog !== "addEpisode" ? detail?.clips : undefined}
      cast={dialog !== "addEpisode" ? detail?.cast : undefined}
      focusVideoModel={dialog === "videoModel"}
      presetDrama={dialog === "addEpisode" ? presetDrama : undefined}
      models={models}
      error={modalError}
      close={() => { setDialog(null); setPresetDrama(undefined); }}
      save={saveDialog}
    />}
    {dramaDialog && <DramaDialog
      drama={dramaDialog.mode === "edit" ? dramaDialog.drama : undefined}
      focusVideoModel={dramaDialog.focusVideoModel}
      models={models}
      error={modalError}
      close={() => setDramaDialog(null)}
      save={saveDramaDialog}
    />}
  </div></ComicUsdRateContext>;
}

function ScriptVersionViewer({ seriesId, currentVersion }: { seriesId: string; currentVersion: number }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<ComicDramaScriptVersion[] | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void comicDramaApi.scriptHistory(seriesId, controller.signal).then(res => {
      if (!controller.signal.aborted) setVersions(res.versions);
    }).catch(() => { if (!controller.signal.aborted) setVersions([]); });
    return () => controller.abort();
  }, [open, seriesId, currentVersion]);
  return (
    <details className="comic-script-history" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{t("查看剧本版本历史")}</summary>
      {versions === null ? <p role="status">{t("加载中…")}</p> : versions.length === 0 ? <small>{t("暂无历史版本")}</small> : (
        <ul className="comic-version-list">
          {versions.map(v => (
            <li key={v.version}>
              <strong>{t("版本 {0}", [v.version])}</strong>
              <small> · {t(v.source === "assistant" ? "导演提案" : "手动编辑")} · {new Date(v.createdAt).toLocaleString(locale)}</small>
              <pre>{v.content.slice(0, 600)}{v.content.length > 600 ? "…" : ""}</pre>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function ClipInspectorDrawer({
  detail, clip, locked = false, previewKind = "auto", onSelectPreview, onAddCast, goStoryboard, goGenerate,
}: {
  detail: ComicDramaDetail;
  clip: ComicDramaDetail["clips"][number] | null;
  locked?: boolean;
  previewKind?: MonitorPreviewKind;
  onSelectPreview?: (kind: "keyframe" | "video") => void;
  onAddCast?: (clipId: string, characterId: string) => void;
  goStoryboard?: (id: string) => void;
  goGenerate: (id: string, videoMode: boolean) => void;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<"all" | "image" | "video">("all");
  if (!clip) return <section className="comic-edit-card"><p className="comic-generation-note">{t("请先添加或选择一个分镜查看详情")}</p></section>;
  const dramaTitle = detail.drama?.title ?? detail.series.seriesGroup ?? detail.series.title;
  const episodeNo = detail.series.episodeNo ?? 1;
  const issues = checkComicClipIssues(detail.series, clip, detail.cast);
  const keyframeId = clip.progress?.keyframeMediaId ?? null;
  const videoId = clip.progress?.adoptedVideoMediaId ?? null;
  const readyCount = Number(Boolean(keyframeId)) + Number(Boolean(videoId));
  const showImage = Boolean(keyframeId) && (filter === "all" || filter === "image");
  const showVideo = Boolean(videoId) && (filter === "all" || filter === "video");
  const activeIsVideo = Boolean(videoId) && (previewKind === "video" || previewKind === "auto" || !keyframeId);
  const activeIsImage = Boolean(keyframeId) && !activeIsVideo;
  const hasVisibleAssets = showImage || showVideo;
  return (
    <section className="comic-edit-card comic-clip-inspector">
      <header className="comic-inspector-topbar">
        <div>
          <div className="comic-inspector-title-row">
            <h2>{t("分镜素材")}</h2>
            <small className="comic-inspector-count">{readyCount}</small>
          </div>
          <small>{t("分镜 {0}", [String(clip.ordinal).padStart(2, "0")])}</small>
        </div>
        <span className="comic-pill">{t("{0} 秒", [+(clip.draft.durationMs / 1000).toFixed(1)])}</span>
      </header>
      <div className="comic-inspector-filters" role="tablist" aria-label={t("分镜素材")}>
        <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>{t("全部")}</button>
        <button type="button" role="tab" aria-selected={filter === "image"} onClick={() => setFilter("image")}>{t("图片")}</button>
        <button type="button" role="tab" aria-selected={filter === "video"} onClick={() => setFilter("video")}>{t("视频")}</button>
      </div>
      {hasVisibleAssets ? (
        <div className="comic-inspector-grid">
          {showImage && keyframeId && (
            <article className="comic-inspector-asset-card" data-active={activeIsImage || undefined}>
              <span className="comic-inspector-asset-badge">
                {t(clip.progress?.keyframeApproved ? "已确认首帧" : "AI 首帧")}
              </span>
              <div className="comic-inspector-asset-media">
                <MediaPreview key={keyframeId} openOriginal media={{ id: keyframeId, hasThumbnail: true, durationMs: null }} title={t("首帧图片")} />
              </div>
              <div className="comic-inspector-asset-foot">
                <button type="button" className="comic-inspector-preview-btn" onClick={() => onSelectPreview?.("keyframe")}>
                  {t("首帧图片")}
                </button>
              </div>
            </article>
          )}
          {showVideo && videoId && (
            <article className="comic-inspector-asset-card" data-active={activeIsVideo || undefined}>
              <span className="comic-inspector-asset-badge">
                {clip.progress?.adoptedVideoVersion != null ? `${t("AI 视频")} · v${clip.progress.adoptedVideoVersion}` : t("AI 视频")}
              </span>
              <button type="button" className="comic-inspector-asset-poster" onClick={() => onSelectPreview?.("video")} title={t("视频预览")}>
                {keyframeId && (
                  <MediaPreview key={`poster:${keyframeId}`} decorative thumbOnly title={t("已采用成片")}
                    media={{ id: keyframeId, hasThumbnail: true, durationMs: null }} />
                )}
                <span className="comic-inspector-play-badge" aria-hidden="true"><VideoReelIcon size={20} /></span>
              </button>
              <div className="comic-inspector-asset-foot">
                <button type="button" className="comic-inspector-video" onClick={() => goGenerate(clip.id, true)}>
                  <VideoReelIcon size={15} />{t("查看此分镜的版本")}
                </button>
              </div>
            </article>
          )}
        </div>
      ) : (
        <div className="comic-inspector-empty">
          <MaterialsIcon size={22} />
          <strong>{t("暂无素材")}</strong>
          <small>{t("点击下方按钮生成首帧或视频")}</small>
        </div>
      )}
      <details className="comic-inspector-meta">
        <summary>{t("分镜信息")}</summary>
        <dl className="comic-character-profile">
          <dt>{t("所属整部剧集")}</dt>
          <dd>{dramaTitle}</dd>
          <dt>{t("所属分集")}</dt>
          <dd>{t("第 {0} 集", [episodeNo])} · {detail.series.title}</dd>
          <dt>{t("首帧状态")}</dt>
          <dd>{t(clip.progress?.keyframeApproved ? "已确认首帧" : clip.progress?.keyframeState === "ready" ? "待确认首帧" : "未确认")}</dd>
          <dt>{t("当前采用版")}</dt>
          <dd>{clip.progress?.adoptedVideoVersion != null ? t("版本 {0}", [clip.progress.adoptedVideoVersion]) : t("未采用")}</dd>
          <dt>{t("视频版本数")}</dt>
          <dd>{clip.progress?.videoTakeCount ?? 0}</dd>
          <dt>{t("出镜人物")}</dt>
          <dd>{(clip.draft.cast ?? [])
            .map(a => detail.cast.find(c => c.snapshot.characterId === a.characterId)?.snapshot.name)
            .filter(Boolean).join(" / ") || "—"}</dd>
        </dl>
      </details>
      {issues.length > 0 && (
        <div className="comic-issue-banner">
          <strong>{t("{0} 项查漏提醒", [issues.length])}</strong>
          <ul>{issues.map((issue, idx) => (
            <li key={idx}>
              <span>{describeComicClipCheckIssue(issue, t)}</span>
              {issue.code === "SPEAKER_NOT_IN_CAST" && !locked && onAddCast && issue.suggestedCharacterId
                && detail.cast.some(c => c.snapshot.characterId === issue.suggestedCharacterId) && (
                <button type="button" onClick={() => onAddCast(clip.id, issue.suggestedCharacterId!)}>
                  {t("一键加入出镜")}
                </button>
              )}
            </li>
          ))}</ul>
        </div>
      )}
      <div className="comic-actions comic-inspector-footer-actions">
        {goStoryboard && <button type="button" onClick={() => goStoryboard(clip.id)}>{t("编辑分镜")}</button>}
        <button type="button" onClick={() => goGenerate(clip.id, false)}>{t("首帧审核")}</button>
        <button type="button" className="primary" onClick={() => goGenerate(clip.id, true)}>{t("生成视频")}</button>
      </div>
    </section>
  );
}
