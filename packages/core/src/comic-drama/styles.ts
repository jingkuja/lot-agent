import type { ComicLabels } from "./library.js";

type ComicStyleDefinition = {
  key: string;
  priority: "P0" | "P1" | "P2";
  labels: ComicLabels;
  genres: ComicLabels;
  image: string;
  motion: string;
};

export const comicStyleDefinitions: readonly ComicStyleDefinition[] = [
  {
    key: "live_action", priority: "P0",
    labels: { zh: "真人写实", en: "Live action", id: "Aksi langsung realistis" },
    genres: { zh: "都市、霸总、古装、悬疑", en: "Urban drama, CEO romance, period drama, suspense", id: "Drama urban, romansa CEO, drama zaman, suspen" },
    image: "photorealistic live-action cinematography with natural skin texture, realistic fabrics, practical lighting, and optical depth of field",
    motion: "use natural actor performances, realistic body weight and fabric movement, and camera motion consistent with a physical camera",
  },
  {
    key: "semi_realistic", priority: "P0",
    labels: { zh: "半写实", en: "Semi-realistic", id: "Semi-realistis" },
    genres: { zh: "言情、玄幻、重生", en: "Romance, fantasy, rebirth", id: "Romansa, fantasi, kelahiran kembali" },
    image: "semi-realistic digital painting with believable anatomy, subtly idealized faces, soft-edged brushwork, and directional lighting",
    motion: "keep facial proportions and painted shading stable through subtle expressions, gestures, and camera moves",
  },
  {
    key: "thick_painting", priority: "P0",
    labels: { zh: "国漫厚涂", en: "Chinese painterly comic", id: "Komik Tiongkok bergaya lukisan" },
    genres: { zh: "玄幻、修仙、武侠", en: "Fantasy, cultivation, wuxia", id: "Fantasi, kultivasi, wuxia" },
    image: "Chinese painterly 2D animation with layered opaque brushwork, richly modeled forms, atmospheric depth, and cinematic light and shadow",
    motion: "preserve brush texture across frames and use layered depth and atmospheric motion to carry action through the shot",
  },
  {
    key: "cel_shading", priority: "P0",
    labels: { zh: "赛璐璐", en: "Cel shading", id: "Gaya cel shading" },
    genres: { zh: "校园、青春、热血", en: "School life, coming of age, action", id: "Kehidupan sekolah, tumbuh dewasa, aksi" },
    image: "2D cel-shaded animation with crisp linework, flat color fills, and hard-edged two-tone shadows",
    motion: "use clear key poses and keep line weight and cel shadow shapes stable between frames",
  },
  {
    key: "webtoon", priority: "P0",
    labels: { zh: "韩系条漫", en: "Korean webtoon", id: "Webtoon Korea" },
    genres: { zh: "都市、恋爱、逆袭", en: "Urban drama, romance, comebacks", id: "Drama urban, romansa, kebangkitan" },
    image: "Korean webtoon rendering with elegant proportions, clean contours, soft gradients, and luminous color accents",
    motion: "use restrained expressions and gestures, gentle parallax, and consistent character linework within each full-screen shot",
  },
  {
    key: "3d_realistic", priority: "P0",
    labels: { zh: "3D 写实", en: "Realistic 3D", id: "3D realistis" },
    genres: { zh: "仙侠、科幻、战争", en: "Xianxia, science fiction, war", id: "Xianxia, fiksi ilmiah, perang" },
    image: "realistic 3D cinematic rendering with physically based materials, detailed geometry, realistic scale, and global illumination",
    motion: "ground weight, contact, and inertia in 3D space and keep geometry, reflections, and material response stable during camera movement",
  },
  {
    key: "anime", priority: "P1",
    labels: { zh: "日系动漫", en: "Japanese anime", id: "Anime Jepang" },
    genres: { zh: "异世界、校园、冒险", en: "Isekai, school life, adventure", id: "Isekai, kehidupan sekolah, petualangan" },
    image: "Japanese 2D anime with expressive faces, clean silhouettes, hand-painted backgrounds, and selective highlights",
    motion: "use expressive key poses, deliberate holds, and selective hair or clothing motion to support the action",
  },
  {
    key: "3d_cartoon", priority: "P1",
    labels: { zh: "3D 卡通", en: "3D cartoon", id: "Kartun 3D" },
    genres: { zh: "童话、喜剧、家庭", en: "Fairy tales, comedy, family", id: "Dongeng, komedi, keluarga" },
    image: "stylized 3D animation with rounded silhouettes, exaggerated proportions, colorful materials, and soft studio-style lighting",
    motion: "use readable silhouettes, expressive timing, and controlled squash and stretch while keeping the character design consistent",
  },
  {
    key: "ink_wash", priority: "P1",
    labels: { zh: "水墨国风", en: "Chinese ink wash", id: "Lukisan tinta Tiongkok" },
    genres: { zh: "武侠、历史、神话", en: "Wuxia, history, mythology", id: "Wuxia, sejarah, mitologi" },
    image: "Chinese ink wash on textured paper with layered ink values, expressive brush edges, restrained accents, and deliberate negative space",
    motion: "carry movement through ink diffusion, drifting mist, and layered depth while preserving brush silhouettes and paper texture",
  },
  {
    key: "chibi", priority: "P1",
    labels: { zh: "Q 版萌系", en: "Chibi", id: "Chibi imut" },
    genres: { zh: "搞笑、萌宠、轻喜剧", en: "Gags, cute pets, light comedy", id: "Lawakan, hewan peliharaan lucu, komedi ringan" },
    image: "chibi illustration with oversized heads, compact rounded bodies, simplified features, and clear playful expressions",
    motion: "use short bouncy poses and expressive reaction beats while keeping the head-to-body ratio stable",
  },
  {
    key: "western_comic", priority: "P2",
    labels: { zh: "欧美漫画", en: "Western comic", id: "Komik Barat" },
    genres: { zh: "英雄、末世、科幻", en: "Heroes, post-apocalypse, science fiction", id: "Pahlawan, pasca-apokalips, fiksi ilmiah" },
    image: "Western comic rendering with bold ink outlines, strong chiaroscuro, crosshatching, and restrained halftone accents",
    motion: "use decisive silhouette poses and directional camera moves while keeping inked contours and halftone texture coherent across frames",
  },
  {
    key: "pixel_art", priority: "P2",
    labels: { zh: "像素艺术", en: "Pixel art", id: "Seni piksel" },
    genres: { zh: "游戏、复古、冒险", en: "Games, retro, adventure", id: "Gim, retro, petualangan" },
    image: "pixel art on a consistent low-resolution pixel grid with hard edges, a limited palette, and deliberate pixel clusters",
    motion: "use stepped sprite poses and grid-aligned movement, preserving sharp pixels without smoothing or frame interpolation",
  },
];

export function comicStyleDefinition(styleKey: string) {
  return comicStyleDefinitions.find(style => style.key === styleKey);
}

export function comicStylePrompt(styleKey: string, target: "image" | "video", customLabel?: string): string {
  const style = customLabel ? undefined : comicStyleDefinition(styleKey);
  const rendering = style?.image ?? `${customLabel ?? styleKey} (visual rendering style only)`;
  const motion = target === "video" && style ? `\nMotion and continuity: ${style.motion}.` : "";
  return `Visual style: ${rendering}.${motion}`;
}
