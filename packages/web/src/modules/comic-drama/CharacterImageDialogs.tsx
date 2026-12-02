import { useEffect, useRef, useState } from "react";
import type { ComicCastAsset, ComicCharacterGenerateRequest, ComicGenerationQuote, ComicImageRequest } from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { comicDramaApi } from "./api.js";
import { ComicStylePicker, type ComicStyleSelection } from "./ComicStylePicker.js";
import { comicGenerationApi } from "./generation-api.js";
import { GenerationQuoteDialog } from "./GenerationQuoteDialog.js";
import { comicLibraryApi } from "./library-api.js";
import { ChoiceSelect, LibraryDialog, useComicChoices } from "./LibraryParts.js";

type ImageDialogProps = {
  characterId: string;
  destination: { kind: "slot"; outfitId: string } | { kind: "expression" };
  title: string;
  defaultKey?: string;
  context?: string;
  close: () => void;
};

export type CharacterImageUploadResult = { key: string; mediaId: string };

export function CharacterImageUploadDialog({ characterId, destination, title, defaultKey, context, close, uploaded }: ImageDialogProps & {
  uploaded: (result: CharacterImageUploadResult) => void | Promise<void>;
}) {
  const { t } = useI18n();
  return <LibraryDialog title={title} submitLabel={t("上传")} close={close} save={async (form, signal) => {
    const key = String(form.get("key") ?? "");
    const { mediaId } = await comicLibraryApi.characterUpload(characterId, { ...destination, key }, form.get("file") as File, signal);
    if (!signal.aborted) await uploaded({ key, mediaId });
  }}>
    {context && <small>{context}</small>}
    <label>{t(destination.kind === "slot" ? "造型槽位" : "表情")}
      <ChoiceSelect name="key" domain={destination.kind} required empty={t("请选择")} defaultValue={defaultKey} />
    </label>
    <label>{t("选择文件")}<input name="file" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
    <small>{t("JPG、PNG 或 WebP，最多 20 MB。同一槽位上传新版会保留历史。")}</small>
  </LibraryDialog>;
}

const emptyStyle: ComicStyleSelection = { styleKey: "", styleProfile: null, styleReferenceMediaId: null };

export function CharacterImageGenerateDialog({
  characterId, destination, title, defaultKey, context, close, assets, outfitName, initialStyle, styleDramaId, submitted,
}: ImageDialogProps & {
  assets: readonly (Pick<ComicCastAsset, "kind" | "key" | "version"> & { media: { id: string } })[];
  outfitName?: string;
  initialStyle?: ComicStyleSelection;
  styleDramaId?: string | null;
  submitted: (result: ComicImageRequest) => void;
}) {
  const { locale, t } = useI18n();
  const slots = useComicChoices("slot");
  const expressions = useComicChoices("expression");
  const [fee, setFee] = useState<{ quote: ComicGenerationQuote; label: string } | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const [style, setStyle] = useState(initialStyle ?? emptyStyle);
  const styleTouched = useRef(false);
  useEffect(() => {
    if (!styleDramaId) return;
    const controller = new AbortController();
    void comicDramaApi.getDrama(styleDramaId, controller.signal).then(({ drama }) => {
      if (!controller.signal.aborted && !styleTouched.current) setStyle({
        styleKey: drama.styleKey,
        styleProfile: drama.styleProfile ?? null,
        styleReferenceMediaId: drama.styleReferenceMediaId ?? null,
        styleReferenceMedia: drama.styleReferenceMedia ?? null,
      });
    }).catch(() => {});
    return () => controller.abort();
  }, [styleDramaId]);

  const scope = { resource: "characters", id: characterId } as const;
  const label = (kind: ComicCastAsset["kind"], key: string) =>
    (kind === "slot" ? slots : expressions).find(item => item.key === key)?.labels[locale] ?? key;
  if (fee) return <GenerationQuoteDialog quote={fee.quote} label={() => fee.label} close={close}
    confirm={id => comicGenerationApi.confirm(scope, id)} submitted={submitted}
    emptyHint={t("请按上方提示处理后重新预览角色图片费用。")} />;
  const slotLabel = t(destination.kind === "slot" ? "造型槽位" : "表情");
  return <LibraryDialog title={title} submitLabel={t("预览费用")} wide close={close} closeOnSave={false} save={async (form, signal) => {
    const key = String(form.get("key") ?? "");
    const req: ComicCharacterGenerateRequest = {
      ...destination, key,
      ...(style.styleKey ? { styleKey: style.styleKey } : {}),
      ...(style.styleKey && style.styleProfile ? { styleProfile: style.styleProfile } : {}),
      ...(style.styleKey && style.styleReferenceMediaId ? { styleReferenceMediaId: style.styleReferenceMediaId } : {}),
      ...(references.length ? { referenceMediaIds: references } : {}),
    };
    const quote = await comicGenerationApi.preview(scope, req, signal);
    const imageLabel = label(destination.kind, key);
    if (!signal.aborted) setFee({ quote, label: outfitName ? `${outfitName} · ${imageLabel}` : imageLabel });
  }}>
    {context && <small>{context}</small>}
    <label>{slotLabel}
      <ChoiceSelect name="key" domain={destination.kind} aria-label={slotLabel} required empty={t("请选择")}
        defaultValue={defaultKey} autoFocus />
    </label>
    <div className="comic-style-field">
      <span className="comic-field-label">{t("画风")}</span>
      <ComicStylePicker compact allowEmpty emptyLabel="不指定画风" refHeading="风格参考图" value={style}
        onChange={next => { styleTouched.current = true; setStyle(next); }} />
    </div>
    {assets.length > 0 && <fieldset>
      <legend className="comic-legend">{t("参考图（最多选 4 张）")}</legend>
      <div className="comic-ref-checklist">
        {assets.map(asset => {
          const mediaId = asset.media.id;
          const selected = references.includes(mediaId);
          return <label key={mediaId} className="comic-video-replace">
            <input type="checkbox" checked={selected} disabled={!selected && references.length >= 4}
              onChange={() => setReferences(current => selected ? current.filter(id => id !== mediaId) : [...current, mediaId])} />
            <span>{label(asset.kind, asset.key)} · {t("版本 {0}", [asset.version])}</span>
          </label>;
        })}
      </div>
    </fieldset>}
  </LibraryDialog>;
}
