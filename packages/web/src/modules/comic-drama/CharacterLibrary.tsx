import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ComicCharacterAsset, ComicCharacterDetail, ComicCharacterGenerateRequest, ComicCharacterUpload,
  ComicGenerationQuote,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { ArchiveDeleteButton, ArchiveDeleteErrors, ArchiveDeleteItem, useArchiveDelete } from "./ArchiveDelete.js";
import { comicDramaApi } from "./api.js";
import { ComicStylePicker, type ComicStyleSelection } from "./ComicStylePicker.js";
import { comicLibraryApi } from "./library-api.js";
import { comicGenerationApi } from "./generation-api.js";
import { CharacterFormDialog, comicCharacterGenderLabels, useComicDramaOptions } from "./CharacterFormDialog.js";
import { ComicCharacterVoice } from "./ComicCharacterVoice.js";
import {
  ArrowRightIcon, CharactersIcon, EditPencilIcon, MicVoiceIcon, NewEpisodeIcon, SmileIcon, SparklesIcon,
} from "./ComicStudioIcons.js";
import { GenerationQuoteDialog } from "./GenerationQuoteDialog.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import {
  ChoiceSelect, libraryError, LibraryDialog, LibraryPagination, LibrarySearch, MediaPreview, MediaVersions, useComicChoices,
} from "./LibraryParts.js";
import { SaveMediaAsMaterialDialog } from "./SaveMediaAsMaterialDialog.js";

const images = "image/jpeg,image/png,image/webp";

export function CharacterLibrary({ characterId, open }: { characterId?: string; open: (id?: string) => void }) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [dramaFilter, setDramaFilter] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<Awaited<ReturnType<typeof comicLibraryApi.characters>> | "error" | null>(null);
  const [detail, setDetail] = useState<ComicCharacterDetail | "error" | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [creating, setCreating] = useState(false);
  const detailPane = useRef<HTMLElement>(null);
  const activeCharacter = useRef(characterId);
  activeCharacter.current = characterId;
  const roles = useComicChoices("role");
  const dramas = useComicDramaOptions(refresh);
  const roleName = (role: string | null) => roles.find(row => row.key === role)?.labels[locale] ?? role;
  const reloadList = () => setRefresh(i => i + 1);
  const deletion = useArchiveDelete({
    scope: JSON.stringify([archived, query, dramaFilter, page]),
    entries: archived && list && list !== "error" ? list.entries.filter(character => character.archived) : [],
    remove: character => comicLibraryApi.deleteArchivedCharacter(character.id),
    describeError: libraryError,
    afterDelete: removed => {
      if (activeCharacter.current && removed.has(activeCharacter.current)) open();
      if (page > 1 && list && list !== "error" && !list.more && list.entries.every(row => removed.has(row.id))) setPage(page - 1);
      reloadList();
    },
  });
  const changeCharacter = useCallback((character: ComicCharacterDetail) => {
    setDetail(current => current && current !== "error" && current.id === character.id ? character : current);
    setRefresh(i => i + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setList(null);
    void comicLibraryApi.characters({
      query,
      archived: String(archived),
      page: String(page),
      ...(dramaFilter ? { dramaId: dramaFilter } : {}),
    }, controller.signal).then(rows => {
      if (!controller.signal.aborted) setList(rows);
    }).catch(() => { if (!controller.signal.aborted) setList("error"); });
    return () => controller.abort();
  }, [query, dramaFilter, archived, page, refresh]);
  useEffect(() => {
    if (!characterId) return;
    const controller = new AbortController();
    setDetail(null);
    void comicLibraryApi.character(characterId, controller.signal).then(character => {
      if (!controller.signal.aborted) setDetail(character);
    }).catch(() => { if (!controller.signal.aborted) setDetail("error"); });
    return () => controller.abort();
  }, [characterId, detailRetry]);
  useEffect(() => {
    if (characterId) detailPane.current?.focus();
  }, [characterId]);

  const GalleryHeading = characterId ? "h2" : "h1";
  return <div className="comic-characters" data-character-open={Boolean(characterId)}>
    <section className="comic-character-gallery" aria-label={t("角色素材库")}>
      <header className="comic-heading comic-character-gallery-heading">
        <GalleryHeading>{t("角色素材库")}</GalleryHeading>
        <button type="button" className="primary" disabled={deletion.busy} onClick={() => setCreating(true)}>
          <NewEpisodeIcon size={15} />{t("新建角色")}
        </button>
      </header>
      <LibrarySearch
        query={query}
        search={value => { setQuery(value); setPage(1); }}
        archived={archived}
        onArchived={value => { setArchived(value); setPage(1); }}
        archiveAction={<ArchiveDeleteButton deletion={deletion} />}
        disabled={deletion.busy}
        placeholder={t("搜索名称、标签或归属剧目")}
      >
        <label className="comic-character-drama-filter">
          <span>{t("归属剧目")}</span>
          <select
            aria-label={t("按归属剧目筛选")}
            value={dramaFilter}
            disabled={deletion.busy}
            onChange={event => { setDramaFilter(event.target.value); setPage(1); }}
          >
            <option value="">{t("全部剧目")}</option>
            <option value="unassigned">{t("通用角色")}</option>
            {dramas.map(item => (
              <option key={item.id} value={item.id}>
                {`《${item.title}》${item.archived ? ` (${t("已归档")})` : ""}`}
              </option>
            ))}
          </select>
        </label>
      </LibrarySearch>
      <ArchiveDeleteErrors deletion={deletion} />
      {list === "error" ? <button type="button" onClick={reloadList}>{t("重新读取")}</button> : list ? <>
        {list.entries.length === 0 && <div className="comic-empty">{t("暂无匹配的角色")}</div>}
        <div className="comic-character-grid">
          {list.entries.map(character => <article className="comic-character-card" key={character.id}>
            <div className="comic-character-portrait">
              <span className="comic-character-monogram" aria-hidden="true">{Array.from(character.name)[0]}</span>
              {character.cover?.hasThumbnail && <MediaPreview key={character.cover.id}
                media={character.cover} title={character.name} decorative thumbOnly />}
              <button type="button" className="comic-library-title" id={`comic-character-name-${character.id}`}
                aria-current={character.id === characterId || undefined} onClick={() => open(character.id)}>
                {character.name}
              </button>
            </div>
            <div className="comic-character-card-meta">
              <div>
                <small title={character.dramaTitle ?? undefined}>{character.dramaTitle ? `《${character.dramaTitle}》` : t("通用角色")}</small>
                <small>{[roleName(character.roleKey), ...character.aliases].filter(Boolean).join(" / ")}</small>
              </div>
              {!character.archived && <button type="button" aria-describedby={`comic-character-name-${character.id}`}
                onClick={() => open(character.id)}>{t("编辑")}</button>}
              {archived && character.archived && <span className="comic-actions comic-character-archive-actions">
                <ArchiveDeleteItem id={character.id} name={character.name} deletion={deletion} />
              </span>}
            </div>
          </article>)}
        </div>
        <LibraryPagination page={page} more={list.more} change={setPage} disabled={deletion.busy} />
      </> : <p role="status">{t("加载中…")}</p>}
    </section>
    {characterId && <section className="comic-character-detail" ref={detailPane} tabIndex={-1} aria-label={t("角色素材")}>
      <div className="comic-library-back"><button type="button" onClick={() => open()}>
        <ArrowRightIcon size={14} />{t("返回角色素材库")}
      </button></div>
      {detail === "error" ? <button type="button" onClick={() => setDetailRetry(i => i + 1)}>{t("重新读取")}</button> : detail?.id === characterId ?
        <CharacterAssets key={detail.id} character={detail} roleName={roleName(detail.roleKey)} changed={changeCharacter} onArchive={() => {
          reloadList();
          if (activeCharacter.current === detail.id) open();
        }} /> : <p role="status">{t("加载中…")}</p>}
    </section>}
    {creating && <CharacterFormDialog
      defaultDramaId={dramaFilter && dramaFilter !== "unassigned" ? dramaFilter : null}
      close={() => setCreating(false)}
      save={async input => {
        const { id } = await comicLibraryApi.createCharacter(input);
        reloadList();
        open(id);
      }}
    />}
  </div>;
}

function CharacterAssets({ character, roleName, changed, onArchive }: {
  character: ComicCharacterDetail; roleName: string | null; changed: (character: ComicCharacterDetail) => void; onArchive: () => void;
}) {
  const { locale, t } = useI18n();
  const [kind, setKind] = useState<"slot" | "expression">("slot");
  const [outfitId, setOutfit] = useState("");
  const [dialog, setDialog] = useState<"edit" | "outfit" | "renameOutfit" | "upload" | "generate" | "voice" | null>(null);
  const [versionTarget, setVersionTarget] = useState<ComicCharacterUpload | null>(null);
  const [saveMaterial, setSaveMaterial] = useState<{ mediaId: string; name: string } | null>(null);
  const [fee, setFee] = useState<{ quote: ComicGenerationQuote; label: string } | null>(null);
  const [generationRefs, setGenerationRefs] = useState<string[]>([]);
  const emptyStyleSelection: ComicStyleSelection = {
    styleKey: "",
    styleProfile: null,
    styleReferenceMediaId: null,
    styleReferenceMedia: null,
  };
  const [styleSelection, setStyleSelection] = useState<ComicStyleSelection>(emptyStyleSelection);
  const styleTouched = useRef(false);
  useEffect(() => {
    if (dialog !== "generate" || !character.dramaId) return;
    const controller = new AbortController();
    void comicDramaApi.getDrama(character.dramaId, controller.signal).then(({ drama }) => {
      if (controller.signal.aborted || styleTouched.current) return;
      setStyleSelection({
        styleKey: drama.styleKey,
        styleProfile: drama.styleProfile ?? null,
        styleReferenceMediaId: drama.styleReferenceMediaId ?? null,
        styleReferenceMedia: drama.styleReferenceMedia ?? null,
      });
    }).catch(() => {});
    return () => controller.abort();
  }, [dialog, character.dramaId]);
  const [error, setError] = useState("");
  const slots = useComicChoices("slot");
  const expressions = useComicChoices("expression");
  const choices = kind === "slot" ? slots : expressions;
  const outfitIndex = character.outfits.findIndex(entry => entry.id === outfitId);
  const outfit = character.outfits[outfitIndex >= 0 ? outfitIndex : 0];
  const activeOutfitIndex = outfit ? character.outfits.findIndex(entry => entry.id === outfit.id) : -1;
  const rows = character.assets.filter(asset => asset.kind === kind && (kind === "expression" || asset.outfitId === outfit?.id));
  const outfitCovers = new Map<string, ComicCharacterAsset>();
  const outfitCounts = new Map<string, number>();
  let expressionCount = 0;
  for (const asset of character.assets) {
    if (asset.kind === "slot" && asset.outfitId) {
      outfitCounts.set(asset.outfitId, (outfitCounts.get(asset.outfitId) ?? 0) + 1);
      if (asset.key === "front" || !outfitCovers.has(asset.outfitId)) {
        outfitCovers.set(asset.outfitId, asset);
      }
    } else if (asset.kind === "expression") {
      expressionCount += 1;
    }
  }
  const cover = character.cover ?? outfitCovers.values().next().value?.media;
  const openGenerate = () => {
    setGenerationRefs([]);
    styleTouched.current = false;
    setStyleSelection(emptyStyleSelection);
    setDialog("generate");
  };
  const archiveCharacter = () => {
    if (window.confirm(t("归档此角色？"))) {
      void comicLibraryApi.archiveCharacter(character.id).then(onArchive).catch(reason => setError(libraryError(reason)));
    }
  };
  const reload = async () => changed(await comicLibraryApi.character(character.id));
  const moveOutfit = async (delta: number) => {
    if (activeOutfitIndex < 0) return;
    const to = activeOutfitIndex + delta;
    if (to < 0 || to >= character.outfits.length) return;
    const ids = character.outfits.map(item => item.id);
    [ids[activeOutfitIndex], ids[to]] = [ids[to], ids[activeOutfitIndex]];
    setError("");
    try { await comicLibraryApi.reorderOutfits(character.id, ids); await reload(); }
    catch (reason) { setError(libraryError(reason)); }
  };
  const removeOutfit = async () => {
    if (!outfit || !window.confirm(t("删除套装「{0}」及其图片？", [outfit.name]))) return;
    setError("");
    try { await comicLibraryApi.deleteOutfit(character.id, outfit.id); setOutfit(""); await reload(); }
    catch (reason) { setError(libraryError(reason)); }
  };
  const removeAsset = async (asset: ComicCharacterAsset) => {
    if (!window.confirm(t("删除该角色图片？"))) return;
    const target: ComicCharacterUpload = asset.kind === "slot" && asset.outfitId
      ? { kind: "slot", key: asset.key, outfitId: asset.outfitId } : { kind: "expression", key: asset.key };
    setError("");
    try { await comicLibraryApi.deleteCharacterAsset(character.id, target); await reload(); }
    catch (reason) { setError(libraryError(reason)); }
  };
  const generationScope = { resource: "characters", id: character.id } as const;
  const loadTakes = useCallback((signal: AbortSignal) => comicGenerationApi.characterTakes(character.id, signal), [character.id]);
  const generation = useGenerationHistory(loadTakes, 5_000, 0, {
    shouldPoll: data => hasActiveComicTakes(data),
  });
  const latestGenerated = generation.current?.find(take => take.state === "ready")?.id;
  useEffect(() => {
    if (!latestGenerated) return;
    const controller = new AbortController();
    void comicLibraryApi.character(character.id, controller.signal).then(result => {
      if (!controller.signal.aborted) changed(result);
    }).catch(() => { if (!controller.signal.aborted) setError("读取角色失败，请重试"); });
    return () => controller.abort();
  }, [character.id, changed, latestGenerated]);
  const needsAttention = generation.current?.filter(take => take.state !== "ready").slice(0, 8) ?? [];
  const takeLabel = (target: ComicCharacterUpload) => {
    const label = (target.kind === "slot" ? slots : expressions).find(entry => entry.key === target.key)?.labels[locale] ?? target.key;
    const outfitName = target.kind === "slot" && character.outfits.find(entry => entry.id === target.outfitId)?.name;
    return outfitName ? outfitName + " · " + label : label;
  };
  const versions = useCallback((signal: AbortSignal) => versionTarget ?
    comicLibraryApi.characterVersions(character.id, versionTarget, signal) : Promise.resolve([]), [character.id, versionTarget]);
  const showVersions = (asset: ComicCharacterAsset) => {
    setVersionTarget(asset.kind === "slot" && asset.outfitId ?
      { kind: "slot", key: asset.key, outfitId: asset.outfitId } : { kind: "expression", key: asset.key });
  };
  return <>
    <header className="comic-character-profile-header">
      <div className="comic-character-profile-cover">
        {cover?.hasThumbnail ? <MediaPreview key={cover.id} media={cover} title={character.name} openOriginal /> :
          <div className="comic-character-monogram" aria-hidden="true">{Array.from(character.name)[0]}</div>}
      </div>
      <div className="comic-character-profile-copy">
        <h1>{character.name}</h1>
        <p className="comic-character-byline">
          {roleName && <span>{roleName}</span>}
          <span>{character.dramaTitle ? `《${character.dramaTitle}》` : t("通用角色")}</span>
          {character.archived && <span>{t("已归档")}</span>}
        </p>
        <dl className="comic-character-profile">
          {character.aliases.length > 0 && <><dt>{t("别名")}</dt><dd>{character.aliases.join(" / ")}</dd></>}
          {character.gender && <><dt>{t("性别")}</dt><dd>{t(comicCharacterGenderLabels[character.gender])}</dd></>}
          {character.age && <><dt>{t("年龄")}</dt><dd>{character.age}</dd></>}
          {character.personality && <><dt>{t("性格")}</dt><dd>{character.personality}</dd></>}
          {character.appearance && <><dt>{t("外貌设定")}</dt><dd>{character.appearance}</dd></>}
          {character.tags.length > 0 && <><dt>{t("标签")}</dt><dd>{character.tags.join(" / ")}</dd></>}
        </dl>
        {!character.archived && <div className="comic-character-hero-actions">
          <button type="button" className="comic-hero-tool-btn" onClick={() => setDialog("edit")}>
            <EditPencilIcon size={15} /><span>{t("编辑角色")}</span>
          </button>
          <button type="button" className="comic-hero-tool-btn" aria-pressed={kind === "expression"} onClick={() => setKind("expression")}>
            <SmileIcon size={15} /><span>{t("表情管理")}</span>
          </button>
          <button type="button" className="comic-hero-tool-btn" onClick={() => setDialog("voice")}>
            <MicVoiceIcon size={15} /><span>{t("绑定角色音色")}</span>
          </button>
          <button type="button" className="comic-hero-tool-btn comic-hero-tool-btn--accent" onClick={openGenerate}>
            <SparklesIcon size={15} /><span>{t(kind === "slot" ? "生成造型" : "生成表情")}</span>
          </button>
          <button type="button" className="comic-hero-tool-btn comic-hero-tool-btn--muted" onClick={archiveCharacter}>
            <span>{t("归档")}</span>
          </button>
        </div>}
      </div>
    </header>
    {error && <p className="comic-error" role="alert">{t(error)}</p>}
    <div className="comic-character-assets-bar">
      <div className="comic-character-assets-heading">
        <h2>{t(kind === "slot" ? "角色造型" : "角色表情")}</h2>
        <small>{t(kind === "slot" ? "共 {0} 个造型" : "共 {0} 张表情", [kind === "slot" ? character.outfits.length : expressionCount])}</small>
      </div>
      <div className="comic-character-assets-controls">
        <nav className="comic-steps comic-character-kind-tabs" aria-label={t("角色素材")}>
          <button type="button" aria-pressed={kind === "slot"} onClick={() => setKind("slot")}>
            {t("造型套装")} <small className="comic-step-badge">{character.outfits.length}</small>
          </button>
          <button type="button" aria-pressed={kind === "expression"} onClick={() => setKind("expression")}>
            {t("表情")} <small className="comic-step-badge">{expressionCount}</small>
          </button>
        </nav>
        {!character.archived && (kind === "slot" ? (
          <button type="button" className="primary" onClick={() => setDialog("outfit")}>
            <NewEpisodeIcon size={15} />{t("新增套装")}
          </button>
        ) : (
          <div className="comic-actions">
            <button type="button" onClick={() => setDialog("upload")}>
              <NewEpisodeIcon size={15} />{t("上传角色图片")}
            </button>
            <button type="button" className="primary" onClick={openGenerate}>
              <SparklesIcon size={14} />{t("生成表情")}
            </button>
          </div>
        ))}
      </div>
    </div>
    {kind === "slot" && character.outfits.length > 0 && <div className="comic-outfit-grid">
      {character.outfits.map(entry => {
        const image = outfitCovers.get(entry.id)?.media;
        const count = outfitCounts.get(entry.id) ?? 0;
        const selected = entry.id === outfit?.id;
        return <button type="button" className="comic-outfit-card" key={entry.id} aria-pressed={selected}
          onClick={() => setOutfit(entry.id)}>
          <span className="comic-outfit-image">
            <CharactersIcon size={24} />
            {image?.hasThumbnail && <MediaPreview key={image.id} media={image} title={entry.name} decorative thumbOnly />}
            {count > 0 && (
              <span className="comic-outfit-badge">
                <SparklesIcon size={11} />
                <span>{count}</span>
              </span>
            )}
          </span>
          <span className="comic-outfit-caption">
            <strong>{entry.name}</strong>
            {selected ? <small>{t("当前选中")}</small> : count > 0 ? <small>{t("{0} 张", [count])}</small> : null}
          </span>
        </button>;
      })}
    </div>}
    <section className="comic-character-asset-tray">
      {(outfit || kind === "expression") && <div className="comic-character-asset-tools">
        <h2>{kind === "slot" && outfit ? outfit.name : t("角色表情")}</h2>
        {!character.archived && <div className="comic-actions">
          {kind === "slot" && outfit && <>
            <button type="button" onClick={() => setDialog("renameOutfit")}>{t("重命名套装")}</button>
            <button type="button" disabled={activeOutfitIndex <= 0} onClick={() => void moveOutfit(-1)}>{t("上移")}</button>
            <button type="button" disabled={activeOutfitIndex < 0 || activeOutfitIndex >= character.outfits.length - 1}
              onClick={() => void moveOutfit(1)}>{t("下移")}</button>
            <button type="button" onClick={() => void removeOutfit()}>{t("删除套装")}</button>
          </>}
          <button type="button" onClick={() => setDialog("upload")}><NewEpisodeIcon size={15} />{t("上传角色图片")}</button>
          <button type="button" className="primary" onClick={openGenerate}>
            <SparklesIcon size={14} />{t(kind === "slot" ? "生成造型" : "生成表情")}
          </button>
        </div>}
      </div>}
      {(needsAttention.length > 0 || generation.failed) && <section className="comic-edit-card comic-character-jobs">
        <header><h2>{t("角色图片任务")}</h2>
          {generation.failed && <button type="button" onClick={generation.refresh}>{t("重新读取")}</button>}
        </header>
        <ul className="comic-generation-status-list">{needsAttention.map(take => <li key={take.id}>
          <strong>{take.characterTarget ? takeLabel(take.characterTarget) : character.name}</strong>
          <ComicTakeStatus take={take} />
          <ImageTakeActions take={take} refreshed={generation.refresh} />
        </li>)}</ul>
      </section>}
      {rows.length === 0 && <div className="comic-empty">{t(kind === "slot" && !outfit ? "先创建一套造型" : "暂无角色图片")}</div>}
      <div className="comic-library-grid comic-character-assets-grid">{rows.map(asset => {
        const label = choices.find(entry => entry.key === asset.key)?.labels[locale] ?? asset.key;
        return <article className="comic-library-card" key={asset.media.id}>
          <MediaPreview media={asset.media} title={label} openOriginal />
          <strong>{label}</strong>
          <small>{t("版本 {0}", [asset.version])}</small>
          <div className="comic-actions">
            <button type="button" onClick={() => showVersions(asset)}>{t("版本历史")}</button>
            <button type="button" onClick={() => setSaveMaterial({ mediaId: asset.media.id, name: `${character.name} · ${label}` })}>
              {t("另存为素材")}
            </button>
            {!character.archived && <button type="button" onClick={() => void removeAsset(asset)}>{t("删除")}</button>}
          </div>
        </article>;
      })}</div>
    </section>
    {dialog === "voice" && <ComicCharacterVoice character={character} close={() => setDialog(null)}
      onBound={() => { void reload().catch(reason => setError(libraryError(reason))); }} />}
    {dialog === "edit" && <CharacterFormDialog character={character} close={() => setDialog(null)}
      save={async input => { await comicLibraryApi.editCharacter(character.id, input); await reload(); }} />}
    {dialog === "outfit" && <LibraryDialog title={t("新增套装")} submitLabel={t("保存")} close={() => setDialog(null)}
      save={async form => {
        const entry = await comicLibraryApi.outfit(character.id, String(form.get("name") ?? "").trim());
        setOutfit(entry.id);
        await reload();
      }}>
      <label>{t("套装名称")}<input name="name" autoFocus required maxLength={120} /></label>
    </LibraryDialog>}
    {dialog === "renameOutfit" && outfit && <LibraryDialog title={t("重命名套装")} submitLabel={t("保存")} close={() => setDialog(null)}
      save={async form => {
        await comicLibraryApi.renameOutfit(character.id, outfit.id, String(form.get("name") ?? "").trim());
        await reload();
      }}>
      <label>{t("套装名称")}<input name="name" autoFocus required maxLength={120} defaultValue={outfit.name} /></label>
    </LibraryDialog>}
    {dialog === "upload" && <LibraryDialog title={t("上传角色图片")} submitLabel={t("上传")} close={() => setDialog(null)}
      save={async (form, signal) => {
        const key = String(form.get("key") ?? "");
        const target: ComicCharacterUpload = kind === "slot" && outfit ? { kind, key, outfitId: outfit.id } : { kind: "expression", key };
        await comicLibraryApi.characterUpload(character.id, target, form.get("file") as File, signal);
        if (!signal.aborted) await reload();
      }}>
      <label>{t(kind === "slot" ? "造型槽位" : "表情")}
        <ChoiceSelect name="key" domain={kind} required empty={t("请选择")} />
      </label>
      <label>{t("选择文件")}<input name="file" type="file" accept={images} required /></label>
      <small>{t("JPG、PNG 或 WebP，最多 20 MB。同一槽位上传新版会保留历史。")}</small>
    </LibraryDialog>}
    {dialog === "generate" && <LibraryDialog title={t(kind === "slot" ? "生成造型" : "生成表情")} submitLabel={t("预览费用")} wide
      close={() => setDialog(null)} save={async (form, signal) => {
        const key = String(form.get("key") ?? "");
        const styleKey = styleSelection.styleKey || undefined;
        const target: ComicCharacterUpload = kind === "slot" && outfit ? { kind, key, outfitId: outfit.id } : { kind: "expression", key };
        const req: ComicCharacterGenerateRequest = {
          ...target,
          ...(styleKey ? { styleKey } : {}),
          ...(styleKey && styleSelection.styleProfile ? { styleProfile: styleSelection.styleProfile } : {}),
          ...(styleKey && styleSelection.styleReferenceMediaId ? { styleReferenceMediaId: styleSelection.styleReferenceMediaId } : {}),
          ...(generationRefs.length ? { referenceMediaIds: generationRefs } : {}),
        };
        const quote = await comicGenerationApi.preview(generationScope, req, signal);
        if (!signal.aborted) setFee({ quote, label: takeLabel(target) });
      }}>
      <label>{t(kind === "slot" ? "造型槽位" : "表情")}
        <ChoiceSelect name="key" domain={kind} aria-label={t(kind === "slot" ? "造型槽位" : "表情")} required empty={t("请选择")} autoFocus />
      </label>
      <div className="comic-style-field">
        <span className="comic-field-label">{t("画风")}</span>
        <ComicStylePicker
          compact
          allowEmpty
          emptyLabel="不指定画风"
          refHeading="风格参考图"
          value={styleSelection}
          onChange={next => {
            styleTouched.current = true;
            setStyleSelection(next);
          }}
        />
      </div>
      {character.assets.length > 0 && <fieldset>
        <legend className="comic-legend">{t("参考图（最多选 4 张）")}</legend>
        <div className="comic-ref-checklist">
          {character.assets.map(asset => {
            const name = (asset.kind === "slot" ? slots : expressions).find(item => item.key === asset.key)?.labels[locale] ?? asset.key;
            const mediaId = asset.media.id;
            const selected = generationRefs.includes(mediaId);
            return <label key={asset.media.id} className="comic-video-replace">
              <input type="checkbox" checked={selected} disabled={!selected && generationRefs.length >= 4}
                onChange={() => setGenerationRefs(current => selected ? current.filter(id => id !== mediaId) : [...current, mediaId])} />
              <span>{name} · {t("版本 {0}", [asset.version])}</span>
            </label>;
          })}
        </div>
      </fieldset>}
    </LibraryDialog>}
    {fee && <GenerationQuoteDialog quote={fee.quote} label={() => fee.label} close={() => setFee(null)}
      confirm={id => comicGenerationApi.confirm(generationScope, id)} submitted={generation.refresh} />}
    {saveMaterial && <SaveMediaAsMaterialDialog mediaId={saveMaterial.mediaId} defaultName={saveMaterial.name}
      close={() => setSaveMaterial(null)} />}
    {versionTarget && <MediaVersions list={versions} close={() => setVersionTarget(null)} />}
  </>;
}
