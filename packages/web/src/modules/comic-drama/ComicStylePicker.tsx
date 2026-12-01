import { useEffect, useState } from "react";
import {
  comicArtStyleOptions, comicBaseStyleOptions, comicColorMoodOptions, comicRenderingTechniqueOptions,
  comicStoryGenreOptions, comicStyleComboPresets, comicStyleDefinition, defaultComicStyleProfile,
  defaultRenderingForBaseStyle, formatComicStyleSummary, isCompatibleComicStyle,
  type ComicArtStyle, type ComicBaseStyle, type ComicColorMood, type ComicCustomStyle,
  type ComicMedia, type ComicRenderingTechnique, type ComicStoryGenre, type ComicStylePreset, type ComicStyleProfile,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { comicDramaApi } from "./api.js";
import { CustomStyleDialog } from "./CustomStyleDialog.js";
import { comicLibraryApi } from "./library-api.js";
import { libraryError, MediaPreview, useComicChoices } from "./LibraryParts.js";

const ACCEPTED_IMAGES = "image/jpeg,image/png,image/webp";

export type ComicStyleSelection = {
  styleKey: string;
  styleProfile: ComicStyleProfile | null;
  styleReferenceMediaId: string | null;
  styleReferenceMedia?: ComicMedia | null;
};

function baseStyleFallbackKey(base: ComicBaseStyle): string {
  if (base === "live_action") return "live_action";
  if (base === "semi_realistic") return "semi_realistic";
  if (base === "animation_3d") return "3d_realistic";
  return "thick_painting";
}

export function ComicStylePicker({
  value,
  onChange,
  compact = false,
  allowEmpty = false,
  emptyLabel,
  refHeading,
  defaultExpanded = false,
}: {
  value: ComicStyleSelection;
  onChange: (next: ComicStyleSelection) => void;
  compact?: boolean;
  allowEmpty?: boolean;
  emptyLabel?: string;
  refHeading?: string;
  defaultExpanded?: boolean;
}) {
  const { t, locale } = useI18n();
  const dictStyles = useComicChoices("style");
  const [stylePresets, setStylePresets] = useState<ComicStylePreset[]>([]);
  const [customStyles, setCustomStyles] = useState<ComicCustomStyle[]>([]);
  const [showAllTechs, setShowAllTechs] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [customDialog, setCustomDialog] = useState<"create" | "save_as" | null>(null);
  const [uploading, setUploading] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [prevDesc, setPrevDesc] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void comicLibraryApi.settings(controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setStylePresets(data.stylePresets ?? []);
      setCustomStyles(data.customStyles ?? []);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  const activeDictStyles = dictStyles.filter(entry => !entry.inactive || entry.key === value.styleKey);
  const effectiveProfile = value.styleKey
    ? (value.styleProfile ?? defaultComicStyleProfile(value.styleKey))
    : null;
  const selectedCustomStyle = effectiveProfile?.customStyleId
    ? customStyles.find(item => item.id === effectiveProfile.customStyleId)
    : undefined;
  const activePresetMedia = value.styleKey && value.styleKey !== "custom"
    ? stylePresets.find(item => item.styleKey === value.styleKey)?.media ?? null
    : null;
  const displayedRefMedia = value.styleReferenceMedia
    ?? selectedCustomStyle?.referenceMedia
    ?? activePresetMedia
    ?? null;
  const hasExplicitRef = Boolean(value.styleReferenceMediaId);

  const summaryText = value.styleKey
    ? formatComicStyleSummary(value.styleKey, effectiveProfile, locale, {
      customStyleName: selectedCustomStyle?.name,
      dictionaryLabel: activeDictStyles.find(item => item.key === value.styleKey)?.labels[locale],
    })
    : t(emptyLabel ?? "不指定画风");

  const selectCombo = (comboKey: string) => {
    const combo = comicStyleComboPresets.find(item => item.key === comboKey);
    if (!combo) return;
    setError("");
    onChange({
      styleKey: combo.styleKey,
      styleProfile: { ...combo.profile },
      styleReferenceMediaId: value.styleReferenceMediaId,
      styleReferenceMedia: value.styleReferenceMedia ?? null,
    });
  };

  const selectPreset = (styleKey: string) => {
    setError("");
    onChange({
      styleKey,
      styleProfile: defaultComicStyleProfile(styleKey),
      styleReferenceMediaId: value.styleReferenceMediaId,
      styleReferenceMedia: value.styleReferenceMedia ?? null,
    });
  };

  const selectCustomStyle = (cs: ComicCustomStyle) => {
    setError("");
    const desc = cs.description.trim();
    onChange({
      styleKey: "custom",
      styleProfile: {
        ...cs.styleProfile,
        mode: "custom",
        customStyleId: cs.id,
        ...(desc ? { customDescription: desc } : {}),
      },
      styleReferenceMediaId: null,
      styleReferenceMedia: null,
    });
  };

  const updateDimension = (patch: Partial<ComicStyleProfile>) => {
    setError("");
    const current = effectiveProfile ?? defaultComicStyleProfile(value.styleKey || "thick_painting");
    const nextBase = patch.baseStyle !== undefined ? patch.baseStyle : current.baseStyle ?? null;
    let nextTech = patch.renderingTechnique !== undefined ? patch.renderingTechnique : current.renderingTechnique ?? null;
    if (nextBase && (!nextTech || !isCompatibleComicStyle(nextBase, nextTech))) {
      nextTech = defaultRenderingForBaseStyle(nextBase);
    }
    const nextMode = current.mode === "custom" ? "custom" : "composed";
    const resolvedBase = nextMode === "composed" ? (nextBase ?? "anime_2d") : nextBase;
    const resolvedTech = nextMode === "composed" ? (nextTech ?? defaultRenderingForBaseStyle(resolvedBase ?? "anime_2d")) : nextTech;
    const nextProfile: ComicStyleProfile = {
      ...current,
      ...patch,
      mode: nextMode,
      comboKey: null,
      baseStyle: resolvedBase,
      renderingTechnique: resolvedTech,
    };
    const nextKey = nextMode === "custom"
      ? "custom"
      : (value.styleKey && value.styleKey !== "custom"
        ? value.styleKey
        : baseStyleFallbackKey(resolvedBase ?? "anime_2d"));
    onChange({
      ...value,
      styleKey: nextKey,
      styleProfile: nextProfile,
    });
  };

  const handleUploadRef = async (file: File) => {
    setUploading(true);
    setError("");
    try {
      const media = await comicLibraryApi.uploadStyleReferenceMedia(file, AbortSignal.timeout(30_000));
      const nextKey = value.styleKey || "custom";
      const nextProfile = value.styleKey
        ? effectiveProfile
        : { mode: "custom" as const };
      onChange({
        styleKey: nextKey,
        styleProfile: nextProfile,
        styleReferenceMediaId: media.id,
        styleReferenceMedia: media,
      });
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setUploading(false);
    }
  };

  const handlePolishDesc = async () => {
    const raw = effectiveProfile?.customDescription?.trim() ?? "";
    if (!raw || polishing) return;
    setPolishing(true);
    setError("");
    try {
      const res = await comicDramaApi.polishStyleDescription({
        description: raw,
        styleProfile: effectiveProfile ?? undefined,
        language: locale,
      }, AbortSignal.timeout(30_000));
      setPrevDesc(effectiveProfile?.customDescription ?? "");
      updateDimension({ customDescription: res.description });
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setPolishing(false);
    }
  };

  const visibleTechs = showAllTechs || (effectiveProfile?.renderingTechnique
    && !comicRenderingTechniqueOptions.find(opt => opt.key === effectiveProfile.renderingTechnique)?.primary)
    ? comicRenderingTechniqueOptions
    : comicRenderingTechniqueOptions.filter(opt => opt.primary);

  return (
    <div className={`comic-style-picker${compact ? " comic-style-picker--compact" : ""}`}>
      {allowEmpty && (
        <div className="comic-style-empty-row">
          <button
            type="button"
            className="comic-style-pill"
            aria-pressed={!value.styleKey}
            onClick={() => onChange({
              styleKey: "",
              styleProfile: null,
              styleReferenceMediaId: null,
              styleReferenceMedia: null,
            })}
          >
            {t(emptyLabel ?? "不指定画风")}
          </button>
        </div>
      )}

      <div className="comic-style-section">
        <div className="comic-style-section-head">
          <span>{t("热门商业组合")}</span>
          <small>{t("一键套用多维组合，可在下方继续微调")}</small>
        </div>
        <div className="comic-style-combo-grid">
          {comicStyleComboPresets.map(combo => {
            const selected = effectiveProfile?.comboKey === combo.key;
            return (
              <button
                key={combo.key}
                type="button"
                className={`comic-style-card comic-style-card--combo${selected ? " comic-style-card--selected" : ""}`}
                aria-pressed={selected}
                data-combo-key={combo.key}
                onClick={() => selectCombo(combo.key)}
              >
                <strong>{combo.labels[locale]}</strong>
                <small>{combo.summary[locale]}</small>
              </button>
            );
          })}
        </div>
      </div>

      <div className="comic-style-section">
        <div className="comic-style-section-head">
          <span>{t("系统预设")}</span>
          <small>{t("保留 12 套经典画风预设")}</small>
        </div>
        <div className="comic-style-grid">
          {activeDictStyles.map(entry => {
            const selected = value.styleKey === entry.key
              && effectiveProfile?.mode === "preset"
              && !effectiveProfile.comboKey;
            const preset = stylePresets.find(item => item.styleKey === entry.key);
            const genres = entry.system ? comicStyleDefinition(entry.key)?.genres[locale] : undefined;
            const label = entry.labels[locale];
            return (
              <button
                key={entry.key}
                type="button"
                className={`comic-style-card${selected ? " comic-style-card--selected" : ""}`}
                aria-pressed={selected}
                data-style-key={entry.key}
                onClick={() => selectPreset(entry.key)}
              >
                {!compact && (preset ? (
                  <div className="comic-style-thumb">
                    <MediaPreview media={preset.media} title={label} thumbOnly />
                  </div>
                ) : (
                  <div className="comic-style-thumb comic-style-thumb--initial" aria-hidden="true">
                    {label.slice(0, 2)}
                  </div>
                ))}
                <strong>{label}</strong>
                {!compact && genres && <small>{genres}</small>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="comic-style-section">
        <div className="comic-style-section-head">
          <span>{t("我的自定义风格")}</span>
          <small>{t("上传参考图或描述，打造专属统一画风")}</small>
        </div>
        <div className="comic-style-grid">
          {customStyles.map(cs => {
            const selected = value.styleKey === "custom" && effectiveProfile?.customStyleId === cs.id;
            return (
              <button
                key={cs.id}
                type="button"
                className={`comic-style-card${selected ? " comic-style-card--selected" : ""}`}
                aria-pressed={selected}
                data-custom-style-id={cs.id}
                onClick={() => selectCustomStyle(cs)}
              >
                {!compact && (cs.referenceMedia ? (
                  <div className="comic-style-thumb">
                    <MediaPreview media={cs.referenceMedia} title={cs.name} thumbOnly />
                  </div>
                ) : (
                  <div className="comic-style-thumb comic-style-thumb--initial" aria-hidden="true">
                    {cs.name.slice(0, 2)}
                  </div>
                ))}
                <strong>{cs.name}</strong>
                <small>{cs.description || t(cs.referenceMedia ? "参考图风格" : "自定义维度")}</small>
              </button>
            );
          })}
          <button
            type="button"
            className="comic-style-card comic-style-card--create"
            onClick={() => setCustomDialog("create")}
          >
            <strong>＋ {t("自定义风格")}</strong>
            <small>{t("上传参考图或填写风格描述")}</small>
          </button>
        </div>
      </div>

      <details
        className="comic-style-dimensions"
        open={expanded}
        onToggle={event => setExpanded(event.currentTarget.open)}
      >
        <summary>
          <span>{t("维度组合微调与全剧参考图")}</span>
          <span className="comic-style-summary-pill">
            {summaryText}
            {displayedRefMedia ? ` · ${t("已绑定参考图")}` : ""}
          </span>
        </summary>

        <div className="comic-style-dim-panel">
          <div className="comic-style-dim-group">
            <span>{t("基础风格")}</span>
            <div className="comic-style-pills">
              {comicBaseStyleOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={effectiveProfile?.baseStyle === opt.key}
                  onClick={() => updateDimension({ baseStyle: opt.key as ComicBaseStyle })}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-dim-group">
            <span>{t("美术风格")}</span>
            <div className="comic-style-pills">
              <button
                type="button"
                className="comic-style-pill"
                aria-pressed={!effectiveProfile?.artStyle}
                onClick={() => updateDimension({ artStyle: null })}
              >
                {t("不限")}
              </button>
              {comicArtStyleOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={effectiveProfile?.artStyle === opt.key}
                  onClick={() => updateDimension({ artStyle: opt.key as ComicArtStyle })}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-dim-group">
            <div className="comic-style-dim-head">
              <span>{t("渲染技法")}</span>
              <button type="button" className="comic-style-link-btn" onClick={() => setShowAllTechs(v => !v)}>
                {t(showAllTechs ? "仅看常用" : "展开全部技法")}
              </button>
            </div>
            <div className="comic-style-pills">
              {visibleTechs.map(opt => {
                const compatible = isCompatibleComicStyle(effectiveProfile?.baseStyle, opt.key);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    className="comic-style-pill"
                    disabled={!compatible}
                    title={compatible ? undefined : t("与当前基础风格不兼容")}
                    aria-pressed={effectiveProfile?.renderingTechnique === opt.key}
                    onClick={() => updateDimension({ renderingTechnique: opt.key as ComicRenderingTechnique })}
                  >
                    {opt.labels[locale]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="comic-style-dim-group">
            <span>{t("故事题材")}</span>
            <div className="comic-style-pills">
              <button
                type="button"
                className="comic-style-pill"
                aria-pressed={!effectiveProfile?.genre}
                onClick={() => updateDimension({ genre: null })}
              >
                {t("不限")}
              </button>
              {comicStoryGenreOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={effectiveProfile?.genre === opt.key}
                  onClick={() => updateDimension({ genre: opt.key as ComicStoryGenre })}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-dim-group">
            <span>{t("色彩氛围")}</span>
            <div className="comic-style-pills">
              <button
                type="button"
                className="comic-style-pill"
                aria-pressed={!effectiveProfile?.colorMood}
                onClick={() => updateDimension({ colorMood: null })}
              >
                {t("不限")}
              </button>
              {comicColorMoodOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={effectiveProfile?.colorMood === opt.key}
                  onClick={() => updateDimension({ colorMood: opt.key as ComicColorMood })}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-ref-bar">
            <div className="comic-style-ref-info">
              <strong>{t(refHeading ?? "全剧统一美术参考图")}</strong>
              <small>
                {hasExplicitRef
                  ? t("已绑定本剧专属美术参考图（优先级高于系统预设）")
                  : displayedRefMedia
                    ? t("当前继承风格默认参考图，上传可替换为专属参考图")
                    : t("上传 1 张美术参考图，统一全剧光影、配色与笔触")}
              </small>
            </div>
            <div className="comic-actions">
              <label className="comic-file-button">
                {t(uploading ? "上传中…" : hasExplicitRef ? "更换参考图" : "上传参考图")}
                <input
                  type="file"
                  accept={ACCEPTED_IMAGES}
                  disabled={uploading}
                  hidden
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleUploadRef(file);
                  }}
                />
              </label>
              {hasExplicitRef && (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => onChange({ ...value, styleReferenceMediaId: null, styleReferenceMedia: null })}
                >
                  {t("移除参考图")}
                </button>
              )}
            </div>
          </div>
          {displayedRefMedia && (
            <div className="comic-style-ref-preview">
              <MediaPreview media={displayedRefMedia} title={summaryText} openOriginal />
            </div>
          )}

          <div className="comic-style-dim-group">
            <div className="comic-custom-style-desc-head">
              <span>{t("补充风格描述（可选）")}</span>
              <div className="comic-actions">
                {prevDesc !== null && (
                  <button
                    type="button"
                    disabled={polishing}
                    onClick={() => {
                      updateDimension({ customDescription: prevDesc });
                      setPrevDesc(null);
                    }}
                  >
                    {t("撤销润色")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!effectiveProfile?.customDescription?.trim() || polishing}
                  onClick={() => void handlePolishDesc()}
                >
                  {t(polishing ? "AI 润色中…" : "AI 润色为专业画面描述")}
                </button>
                {!compact && (
                  <button type="button" onClick={() => setCustomDialog("save_as")}>
                    {t("另存为我的自定义风格")}
                  </button>
                )}
              </div>
            </div>
            <textarea
              maxLength={500}
              rows={2}
              value={effectiveProfile?.customDescription ?? ""}
              onChange={event => updateDimension({ customDescription: event.target.value })}
              placeholder={t("例如：柔和逆光、胶片颗粒感、低饱和冷调，仅补充画风质感，不写剧情")}
            />
          </div>
          {error && <p className="comic-error" role="alert">{t(error)}</p>}
        </div>
      </details>

      {customDialog && (
        <CustomStyleDialog
          initialDescription={customDialog === "save_as" ? (effectiveProfile?.customDescription ?? "") : ""}
          initialProfile={customDialog === "save_as" ? effectiveProfile : null}
          initialReferenceMedia={customDialog === "save_as" ? displayedRefMedia : null}
          close={() => setCustomDialog(null)}
          saved={created => {
            setCustomStyles(cur => [created, ...cur.filter(item => item.id !== created.id)]);
            selectCustomStyle(created);
          }}
        />
      )}
    </div>
  );
}
