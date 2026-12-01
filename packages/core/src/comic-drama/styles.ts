import { z } from "zod";

export type ComicLabels = { zh: string; en: string; id: string };

const styleKeyPattern = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const comicStyleKeySchema = z.union([styleKeyPattern, z.enum(["3d_realistic", "3d_cartoon"])]);

export const comicBaseStyles = ["live_action", "anime_2d", "animation_3d", "semi_realistic"] as const;
export type ComicBaseStyle = typeof comicBaseStyles[number];

export const comicArtStyles = ["chinese", "japanese", "korean", "western"] as const;
export type ComicArtStyle = typeof comicArtStyles[number];

export const comicRenderingTechniques = [
  "cinematic_realistic",
  "impasto",
  "cel_shading",
  "ink_wash",
  "soft_gradient",
  "stylized_3d",
  "comic_ink",
  "pixel_grid",
] as const;
export type ComicRenderingTechnique = typeof comicRenderingTechniques[number];

export const comicStoryGenres = [
  "urban",
  "costume",
  "xianxia",
  "sci_fi",
  "apocalypse",
  "campus",
  "suspense",
] as const;
export type ComicStoryGenre = typeof comicStoryGenres[number];

export const comicColorMoods = ["bright", "dark", "vintage", "ethereal", "gritty"] as const;
export type ComicColorMood = typeof comicColorMoods[number];

export type ComicStyleOption<K extends string> = {
  key: K;
  labels: ComicLabels;
  primary?: boolean;
};

export const comicBaseStyleOptions: readonly ComicStyleOption<ComicBaseStyle>[] = [
  { key: "live_action", labels: { zh: "真人", en: "Live action", id: "Aksi langsung" } },
  { key: "semi_realistic", labels: { zh: "半写实", en: "Semi-realistic", id: "Semi-realistis" } },
  { key: "anime_2d", labels: { zh: "2D 动漫", en: "2D anime", id: "Anime 2D" } },
  { key: "animation_3d", labels: { zh: "3D 动画", en: "3D animation", id: "Animasi 3D" } },
];

export const comicArtStyleOptions: readonly ComicStyleOption<ComicArtStyle>[] = [
  { key: "chinese", labels: { zh: "国风", en: "Chinese", id: "Tiongkok" } },
  { key: "japanese", labels: { zh: "日系", en: "Japanese", id: "Jepang" } },
  { key: "korean", labels: { zh: "韩系", en: "Korean", id: "Korea" } },
  { key: "western", labels: { zh: "欧美", en: "Western", id: "Barat" } },
];

export const comicRenderingTechniqueOptions: readonly ComicStyleOption<ComicRenderingTechnique>[] = [
  { key: "cinematic_realistic", primary: true, labels: { zh: "电影级写实", en: "Cinematic realism", id: "Realisme sinematik" } },
  { key: "impasto", primary: true, labels: { zh: "厚涂", en: "Impasto", id: "Lukisan tebal" } },
  { key: "cel_shading", primary: true, labels: { zh: "赛璐璐", en: "Cel shading", id: "Cel shading" } },
  { key: "ink_wash", primary: true, labels: { zh: "水墨", en: "Ink wash", id: "Lukisan tinta" } },
  { key: "soft_gradient", primary: false, labels: { zh: "条漫柔光", en: "Soft webtoon", id: "Gradasi halus" } },
  { key: "stylized_3d", primary: false, labels: { zh: "风格化 3D", en: "Stylized 3D", id: "3D bergaya" } },
  { key: "comic_ink", primary: false, labels: { zh: "美漫网点", en: "Comic ink", id: "Tinta komik" } },
  { key: "pixel_grid", primary: false, labels: { zh: "像素网格", en: "Pixel grid", id: "Kisi piksel" } },
];

export const comicStoryGenreOptions: readonly ComicStyleOption<ComicStoryGenre>[] = [
  { key: "urban", labels: { zh: "都市", en: "Urban", id: "Urban" } },
  { key: "costume", labels: { zh: "古装", en: "Period costume", id: "Kostum klasik" } },
  { key: "xianxia", labels: { zh: "修仙", en: "Xianxia", id: "Xianxia" } },
  { key: "sci_fi", labels: { zh: "科幻", en: "Sci-fi", id: "Fiksi ilmiah" } },
  { key: "apocalypse", labels: { zh: "末世", en: "Post-apocalyptic", id: "Pasca-apokalips" } },
  { key: "campus", labels: { zh: "校园", en: "Campus", id: "Kampus" } },
  { key: "suspense", labels: { zh: "悬疑", en: "Suspense", id: "Suspen" } },
];

export const comicColorMoodOptions: readonly ComicStyleOption<ComicColorMood>[] = [
  { key: "bright", labels: { zh: "明亮", en: "Bright", id: "Cerah" } },
  { key: "dark", labels: { zh: "暗黑", en: "Dark", id: "Gelap" } },
  { key: "vintage", labels: { zh: "复古", en: "Vintage", id: "Vintage" } },
  { key: "ethereal", labels: { zh: "唯美", en: "Ethereal", id: "Indah lembut" } },
  { key: "gritty", labels: { zh: "冷峻", en: "Gritty cool", id: "Dingin tegas" } },
];

const INCOMPATIBLE_TECHNIQUES: Record<ComicBaseStyle, readonly ComicRenderingTechnique[]> = {
  live_action: ["cel_shading", "comic_ink", "pixel_grid", "stylized_3d"],
  animation_3d: ["pixel_grid"],
  semi_realistic: ["pixel_grid"],
  anime_2d: [],
};

export function isCompatibleComicStyle(
  baseStyle: ComicBaseStyle | null | undefined,
  renderingTechnique: ComicRenderingTechnique | null | undefined,
): boolean {
  if (!baseStyle || !renderingTechnique) return true;
  return !INCOMPATIBLE_TECHNIQUES[baseStyle].includes(renderingTechnique);
}

export function compatibleRenderingTechniques(baseStyle: ComicBaseStyle | null | undefined): readonly ComicRenderingTechnique[] {
  if (!baseStyle) return comicRenderingTechniques;
  const blocked = INCOMPATIBLE_TECHNIQUES[baseStyle];
  return comicRenderingTechniques.filter(tech => !blocked.includes(tech));
}

export function defaultRenderingForBaseStyle(baseStyle: ComicBaseStyle): ComicRenderingTechnique {
  if (baseStyle === "live_action" || baseStyle === "animation_3d") return "cinematic_realistic";
  if (baseStyle === "semi_realistic") return "impasto";
  return "cel_shading";
}

const uuid = z.string().uuid().transform(value => value.toLowerCase());

export const comicStyleProfileSchema = z.object({
  mode: z.enum(["preset", "composed", "custom"]),
  presetKey: comicStyleKeySchema.nullable().optional(),
  comboKey: z.string().regex(/^[a-z0-9_]{1,64}$/).nullable().optional(),
  customStyleId: uuid.nullable().optional(),
  baseStyle: z.enum(comicBaseStyles).nullable().optional(),
  artStyle: z.enum(comicArtStyles).nullable().optional(),
  renderingTechnique: z.enum(comicRenderingTechniques).nullable().optional(),
  genre: z.enum(comicStoryGenres).nullable().optional(),
  colorMood: z.enum(comicColorMoods).nullable().optional(),
  customDescription: z.string().trim().max(500).refine(v => !v.includes("\0")).optional(),
}).strict().superRefine((value, ctx) => {
  if (!isCompatibleComicStyle(value.baseStyle, value.renderingTechnique)) {
    ctx.addIssue({
      code: "custom",
      path: ["renderingTechnique"],
      message: "Incompatible baseStyle and renderingTechnique combination",
    });
  }
  if (value.mode === "composed" && (!value.baseStyle || !value.renderingTechnique)) {
    ctx.addIssue({
      code: "custom",
      path: [!value.baseStyle ? "baseStyle" : "renderingTechnique"],
      message: "Composed style requires both baseStyle and renderingTechnique",
    });
  }
});

export type ComicStyleProfile = z.infer<typeof comicStyleProfileSchema>;

type ComicStyleDefinition = {
  key: string;
  priority: "P0" | "P1" | "P2";
  labels: ComicLabels;
  genres: ComicLabels;
  image: string;
  motion: string;
  defaultProfile: ComicStyleProfile;
};

export const comicStyleDefinitions: readonly ComicStyleDefinition[] = [
  {
    key: "live_action", priority: "P0",
    labels: { zh: "真人写实", en: "Live action", id: "Aksi langsung realistis" },
    genres: { zh: "都市、霸总、古装、悬疑", en: "Urban drama, CEO romance, period drama, suspense", id: "Drama urban, romansa CEO, drama zaman, suspen" },
    image: "photorealistic live-action cinematography with natural skin texture, realistic fabrics, practical lighting, and optical depth of field",
    motion: "use natural actor performances, realistic body weight and fabric movement, and camera motion consistent with a physical camera",
    defaultProfile: { mode: "preset", presetKey: "live_action", baseStyle: "live_action", artStyle: null, renderingTechnique: "cinematic_realistic" },
  },
  {
    key: "semi_realistic", priority: "P0",
    labels: { zh: "半写实", en: "Semi-realistic", id: "Semi-realistis" },
    genres: { zh: "言情、玄幻、重生", en: "Romance, fantasy, rebirth", id: "Romansa, fantasi, kelahiran kembali" },
    image: "semi-realistic digital painting with believable anatomy, subtly idealized faces, soft-edged brushwork, and directional lighting",
    motion: "keep facial proportions and painted shading stable through subtle expressions, gestures, and camera moves",
    defaultProfile: { mode: "preset", presetKey: "semi_realistic", baseStyle: "semi_realistic", artStyle: null, renderingTechnique: "impasto" },
  },
  {
    key: "thick_painting", priority: "P0",
    labels: { zh: "国漫厚涂", en: "Chinese painterly comic", id: "Komik Tiongkok bergaya lukisan" },
    genres: { zh: "玄幻、修仙、武侠", en: "Fantasy, cultivation, wuxia", id: "Fantasi, kultivasi, wuxia" },
    image: "Chinese painterly 2D animation with layered opaque brushwork, richly modeled forms, atmospheric depth, and cinematic light and shadow",
    motion: "preserve brush texture across frames and use layered depth and atmospheric motion to carry action through the shot",
    defaultProfile: { mode: "preset", presetKey: "thick_painting", baseStyle: "anime_2d", artStyle: "chinese", renderingTechnique: "impasto" },
  },
  {
    key: "cel_shading", priority: "P0",
    labels: { zh: "赛璐璐", en: "Cel shading", id: "Gaya cel shading" },
    genres: { zh: "校园、青春、热血", en: "School life, coming of age, action", id: "Kehidupan sekolah, tumbuh dewasa, aksi" },
    image: "2D cel-shaded animation with crisp linework, flat color fills, and hard-edged two-tone shadows",
    motion: "use clear key poses and keep line weight and cel shadow shapes stable between frames",
    defaultProfile: { mode: "preset", presetKey: "cel_shading", baseStyle: "anime_2d", artStyle: "japanese", renderingTechnique: "cel_shading" },
  },
  {
    key: "webtoon", priority: "P0",
    labels: { zh: "韩系条漫", en: "Korean webtoon", id: "Webtoon Korea" },
    genres: { zh: "都市、恋爱、逆袭", en: "Urban drama, romance, comebacks", id: "Drama urban, romansa, kebangkitan" },
    image: "Korean webtoon rendering with elegant proportions, clean contours, soft gradients, and luminous color accents",
    motion: "use restrained expressions and gestures, gentle parallax, and consistent character linework within each full-screen shot",
    defaultProfile: { mode: "preset", presetKey: "webtoon", baseStyle: "anime_2d", artStyle: "korean", renderingTechnique: "soft_gradient" },
  },
  {
    key: "3d_realistic", priority: "P0",
    labels: { zh: "3D 写实", en: "Realistic 3D", id: "3D realistis" },
    genres: { zh: "仙侠、科幻、战争", en: "Xianxia, science fiction, war", id: "Xianxia, fiksi ilmiah, perang" },
    image: "realistic 3D cinematic rendering with physically based materials, detailed geometry, realistic scale, and global illumination",
    motion: "ground weight, contact, and inertia in 3D space and keep geometry, reflections, and material response stable during camera movement",
    defaultProfile: { mode: "preset", presetKey: "3d_realistic", baseStyle: "animation_3d", artStyle: null, renderingTechnique: "cinematic_realistic" },
  },
  {
    key: "anime", priority: "P1",
    labels: { zh: "日系动漫", en: "Japanese anime", id: "Anime Jepang" },
    genres: { zh: "异世界、校园、冒险", en: "Isekai, school life, adventure", id: "Isekai, kehidupan sekolah, petualangan" },
    image: "Japanese 2D anime with expressive faces, clean silhouettes, hand-painted backgrounds, and selective highlights",
    motion: "use expressive key poses, deliberate holds, and selective hair or clothing motion to support the action",
    defaultProfile: { mode: "preset", presetKey: "anime", baseStyle: "anime_2d", artStyle: "japanese", renderingTechnique: "cel_shading" },
  },
  {
    key: "3d_cartoon", priority: "P1",
    labels: { zh: "3D 卡通", en: "3D cartoon", id: "Kartun 3D" },
    genres: { zh: "童话、喜剧、家庭", en: "Fairy tales, comedy, family", id: "Dongeng, komedi, keluarga" },
    image: "stylized 3D animation with rounded silhouettes, exaggerated proportions, colorful materials, and soft studio-style lighting",
    motion: "use readable silhouettes, expressive timing, and controlled squash and stretch while keeping the character design consistent",
    defaultProfile: { mode: "preset", presetKey: "3d_cartoon", baseStyle: "animation_3d", artStyle: "western", renderingTechnique: "stylized_3d" },
  },
  {
    key: "ink_wash", priority: "P1",
    labels: { zh: "水墨国风", en: "Chinese ink wash", id: "Lukisan tinta Tiongkok" },
    genres: { zh: "武侠、历史、神话", en: "Wuxia, history, mythology", id: "Wuxia, sejarah, mitologi" },
    image: "Chinese ink wash on textured paper with layered ink values, expressive brush edges, restrained accents, and deliberate negative space",
    motion: "carry movement through ink diffusion, drifting mist, and layered depth while preserving brush silhouettes and paper texture",
    defaultProfile: { mode: "preset", presetKey: "ink_wash", baseStyle: "anime_2d", artStyle: "chinese", renderingTechnique: "ink_wash" },
  },
  {
    key: "chibi", priority: "P1",
    labels: { zh: "Q 版萌系", en: "Chibi", id: "Chibi imut" },
    genres: { zh: "搞笑、萌宠、轻喜剧", en: "Gags, cute pets, light comedy", id: "Lawakan, hewan peliharaan lucu, komedi ringan" },
    image: "chibi illustration with oversized heads, compact rounded bodies, simplified features, and clear playful expressions",
    motion: "use short bouncy poses and expressive reaction beats while keeping the head-to-body ratio stable",
    defaultProfile: { mode: "preset", presetKey: "chibi", baseStyle: "anime_2d", artStyle: "japanese", renderingTechnique: "cel_shading" },
  },
  {
    key: "western_comic", priority: "P2",
    labels: { zh: "欧美漫画", en: "Western comic", id: "Komik Barat" },
    genres: { zh: "英雄、末世、科幻", en: "Heroes, post-apocalypse, science fiction", id: "Pahlawan, pasca-apokalips, fiksi ilmiah" },
    image: "Western comic rendering with bold ink outlines, strong chiaroscuro, crosshatching, and restrained halftone accents",
    motion: "use decisive silhouette poses and directional camera moves while keeping inked contours and halftone texture coherent across frames",
    defaultProfile: { mode: "preset", presetKey: "western_comic", baseStyle: "anime_2d", artStyle: "western", renderingTechnique: "comic_ink" },
  },
  {
    key: "pixel_art", priority: "P2",
    labels: { zh: "像素艺术", en: "Pixel art", id: "Seni piksel" },
    genres: { zh: "游戏、复古、冒险", en: "Games, retro, adventure", id: "Gim, retro, petualangan" },
    image: "pixel art on a consistent low-resolution pixel grid with hard edges, a limited palette, and deliberate pixel clusters",
    motion: "use stepped sprite poses and grid-aligned movement, preserving sharp pixels without smoothing or frame interpolation",
    defaultProfile: { mode: "preset", presetKey: "pixel_art", baseStyle: "anime_2d", artStyle: null, renderingTechnique: "pixel_grid" },
  },
];

export type ComicStyleComboPreset = {
  key: string;
  styleKey: string;
  labels: ComicLabels;
  summary: ComicLabels;
  profile: ComicStyleProfile;
};

export const comicStyleComboPresets: readonly ComicStyleComboPreset[] = [
  {
    key: "live_costume_cinema",
    styleKey: "live_action",
    labels: { zh: "真人古装电影", en: "Live-Action Period Cinema", id: "Sinema Kostum Aksi Langsung" },
    summary: { zh: "真人 · 国风 · 电影级写实 · 古装 · 唯美", en: "Live action · Chinese · Cinematic · Period · Ethereal", id: "Aksi langsung · Tiongkok · Sinematik · Klasik" },
    profile: {
      mode: "composed",
      presetKey: "live_action",
      comboKey: "live_costume_cinema",
      baseStyle: "live_action",
      artStyle: "chinese",
      renderingTechnique: "cinematic_realistic",
      genre: "costume",
      colorMood: "ethereal",
    },
  },
  {
    key: "korean_semi_urban",
    styleKey: "semi_realistic",
    labels: { zh: "韩系半写实都市", en: "Korean Semi-Realistic Urban", id: "Urban Semi-Realistis Korea" },
    summary: { zh: "半写实 · 韩系 · 厚涂 · 都市 · 明亮", en: "Semi-realistic · Korean · Impasto · Urban · Bright", id: "Semi-realistis · Korea · Lukisan tebal · Urban" },
    profile: {
      mode: "composed",
      presetKey: "semi_realistic",
      comboKey: "korean_semi_urban",
      baseStyle: "semi_realistic",
      artStyle: "korean",
      renderingTechnique: "impasto",
      genre: "urban",
      colorMood: "bright",
    },
  },
  {
    key: "chinese_xianxia_impasto",
    styleKey: "thick_painting",
    labels: { zh: "国风修仙厚涂", en: "Chinese Xianxia Painterly", id: "Kultivasi Tiongkok Lukisan" },
    summary: { zh: "2D 动漫 · 国风 · 厚涂 · 修仙 · 唯美", en: "2D anime · Chinese · Impasto · Xianxia · Ethereal", id: "Anime 2D · Tiongkok · Lukisan · Xianxia" },
    profile: {
      mode: "composed",
      presetKey: "thick_painting",
      comboKey: "chinese_xianxia_impasto",
      baseStyle: "anime_2d",
      artStyle: "chinese",
      renderingTechnique: "impasto",
      genre: "xianxia",
      colorMood: "ethereal",
    },
  },
  {
    key: "3d_scifi_dark",
    styleKey: "3d_realistic",
    labels: { zh: "3D 写实暗黑科幻", en: "Dark Realistic 3D Sci-Fi", id: "Fiksi Ilmiah 3D Gelap" },
    summary: { zh: "3D 动画 · 电影级写实 · 科幻 · 暗黑", en: "3D · Cinematic · Sci-fi · Dark", id: "3D · Sinematik · Fiksi ilmiah · Gelap" },
    profile: {
      mode: "composed",
      presetKey: "3d_realistic",
      comboKey: "3d_scifi_dark",
      baseStyle: "animation_3d",
      artStyle: null,
      renderingTechnique: "cinematic_realistic",
      genre: "sci_fi",
      colorMood: "dark",
    },
  },
];

export function comicStyleDefinition(styleKey: string) {
  return comicStyleDefinitions.find(style => style.key === styleKey);
}

export function comicStyleComboPreset(comboKey: string) {
  return comicStyleComboPresets.find(combo => combo.key === comboKey);
}

export function defaultComicStyleProfile(styleKey: string): ComicStyleProfile {
  if (styleKey === "custom") return { mode: "custom" };
  const preset = comicStyleDefinition(styleKey);
  if (preset) return { ...preset.defaultProfile };
  return { mode: "preset", presetKey: comicStyleKeySchema.safeParse(styleKey).success ? styleKey : null };
}

function optionLabel<K extends string>(options: readonly ComicStyleOption<K>[], key: K | null | undefined, locale: keyof ComicLabels): string | null {
  if (!key) return null;
  return options.find(item => item.key === key)?.labels[locale] ?? null;
}

export function formatComicStyleSummary(
  styleKey: string,
  profile: ComicStyleProfile | null | undefined,
  locale: keyof ComicLabels,
  options?: { customStyleName?: string; dictionaryLabel?: string },
): string {
  if (!profile) {
    if (options?.customStyleName) return options.customStyleName;
    return comicStyleDefinition(styleKey)?.labels[locale] ?? options?.dictionaryLabel ?? styleKey;
  }
  if (profile.mode === "custom") {
    const baseName = options?.customStyleName?.trim()
      || (locale === "zh" ? "自定义风格" : locale === "id" ? "Gaya kustom" : "Custom style");
    const extras = [
      optionLabel(comicBaseStyleOptions, profile.baseStyle, locale),
      optionLabel(comicStoryGenreOptions, profile.genre, locale),
      optionLabel(comicColorMoodOptions, profile.colorMood, locale),
    ].filter((v): v is string => !!v);
    return extras.length ? `${baseName} · ${extras.join(" · ")}` : baseName;
  }
  const combo = profile.comboKey ? comicStyleComboPreset(profile.comboKey) : undefined;
  const preset = comicStyleDefinition(profile.presetKey ?? styleKey);
  if (profile.mode === "preset" && !profile.genre && !profile.colorMood && !profile.customDescription?.trim()) {
    return preset?.labels[locale] ?? options?.dictionaryLabel ?? styleKey;
  }
  const parts = [
    combo?.labels[locale] ?? null,
    !combo ? optionLabel(comicBaseStyleOptions, profile.baseStyle, locale) : null,
    !combo ? optionLabel(comicArtStyleOptions, profile.artStyle, locale) : null,
    !combo ? optionLabel(comicRenderingTechniqueOptions, profile.renderingTechnique, locale) : null,
    optionLabel(comicStoryGenreOptions, profile.genre, locale),
    optionLabel(comicColorMoodOptions, profile.colorMood, locale),
  ].filter((v): v is string => !!v);
  if (!parts.length) return preset?.labels[locale] ?? options?.dictionaryLabel ?? styleKey;
  return [...new Set(parts)].join(" · ");
}

const BASE_VISUAL_CUES: Record<ComicBaseStyle, string> = {
  live_action: "photorealistic live-action cinematography with natural human skin texture, real fabrics, and optical lens depth",
  semi_realistic: "semi-realistic digital illustration with believable anatomy and subtly idealized facial features",
  anime_2d: "2D stylized graphic framing with expressive silhouettes and coherent line rhythm",
  animation_3d: "3D CGI production framing with dimensional form, physically grounded scale, and spatial depth",
};

const ART_STYLE_CUES: Record<ComicArtStyle, string> = {
  chinese: "Chinese aesthetic sensibility with flowing drapery and classical Eastern facial harmony",
  japanese: "Japanese visual sensibility with expressive eyes, clean silhouettes, and delicate proportions",
  korean: "Korean manhwa aesthetic with refined elongated proportions, sleek hairlines, and sculpted facial contours",
  western: "Western visual aesthetic with structured anatomy, bold planes, and dramatic contrast",
};

const TECHNIQUE_CUES: Record<ComicRenderingTechnique, string> = {
  cinematic_realistic: "photorealistic materials, natural bounce light, and cinematic depth of field",
  impasto: "layered opaque impasto brushwork with richly modeled forms and tactile paint texture",
  cel_shading: "crisp linework, clean flat color fills, and hard-edged two-tone cel shadows",
  ink_wash: "traditional ink wash values on textured paper with expressive brush edges and deliberate negative space",
  soft_gradient: "clean contours, smooth gradient shading, and luminous specular accents",
  stylized_3d: "sculpted stylized surfaces, soft studio rim light, and clean tactile materials",
  comic_ink: "bold ink outlines, crosshatched shadows, strong chiaroscuro, and restrained halftone texture",
  pixel_grid: "consistent low-resolution pixel grid with crisp unsmoothed edges and limited color palette",
};

const COLOR_MOOD_CUES: Record<ComicColorMood, string> = {
  bright: "bright, clean high-key daylight palette with clear vibrant colors and uplifting clarity",
  dark: "dark, moody chiaroscuro lighting with deep shadows, obsidian tones, and tense contrast",
  vintage: "warm vintage film palette with muted nostalgic hues, soft grain, and aged atmospheric warmth",
  ethereal: "ethereal, luminous palette with misty highlights, pearlescent accents, and poetic atmosphere",
  gritty: "cold desaturated steel-blue and slate tones with crisp, stark directional lighting",
};

const GENRE_FULL_CUES: Record<ComicStoryGenre, string> = {
  urban: "contemporary metropolitan architecture, modern street fashion, glass facades, and everyday interiors",
  costume: "authentic historical Chinese architecture, silk robes, carved wood, and period props",
  xianxia: "celestial mountain peaks, mist-wreathed pavilions, flowing immortal robes, and subtle spirit aura",
  sci_fi: "futuristic technology, sleek metallic surfaces, holographic interfaces, and sci-fi architecture",
  apocalypse: "weathered ruins, overgrown concrete, improvised tactical gear, and atmospheric dust",
  campus: "sunlit school corridors, classrooms, uniforms, and youthful everyday campus details",
  suspense: "rain-slicked alleys, dim interrogation lamps, narrow corridors, and tense investigative framing",
};

const GENRE_CHARACTER_CUES: Record<ComicStoryGenre, string> = {
  urban: "modern metropolitan wardrobe and contemporary grooming",
  costume: "traditional historical robes, hair ornaments, and period garment textures",
  xianxia: "flowing immortal cultivation robes, layered silk sashes, and classical hairpins",
  sci_fi: "futuristic tailored techwear, sleek armor panels, and subtle illuminated seams",
  apocalypse: "weathered survival gear, rugged layered fabrics, and practical utility straps",
  campus: "neat student uniform or youthful casual campus attire",
  suspense: "understated trench coats, tailored detective attire, or sharp low-key wardrobe",
};

const BASE_MOTION_CUES: Record<ComicBaseStyle, string> = {
  live_action: "use natural actor performances, realistic body weight and fabric movement, and camera motion consistent with a physical camera",
  semi_realistic: "keep facial proportions and painted shading stable through subtle expressions, gestures, and camera moves",
  anime_2d: "use clear key poses, controlled hair and cloth motion, and consistent 2D silhouettes between frames",
  animation_3d: "ground weight, contact, and inertia in 3D space and keep geometry, reflections, and lighting stable during camera moves",
};

const TECHNIQUE_MOTION_OVERRIDES: Partial<Record<ComicRenderingTechnique, string>> = {
  impasto: "preserve layered brush texture across frames with atmospheric depth carrying movement",
  cel_shading: "use clear key poses and keep line weight and cel shadow shapes stable between frames",
  ink_wash: "carry movement through ink diffusion, drifting mist, and preserved brush silhouettes",
  pixel_grid: "use stepped sprite poses and grid-aligned movement without pixel smoothing",
};

function matchesDefaultPreset(styleKey: string, profile: ComicStyleProfile): boolean {
  const preset = comicStyleDefinition(styleKey);
  if (!preset) return false;
  const d = preset.defaultProfile;
  return (profile.presetKey ?? styleKey) === styleKey
    && (profile.baseStyle ?? null) === (d.baseStyle ?? null)
    && (profile.artStyle ?? null) === (d.artStyle ?? null)
    && (profile.renderingTechnique ?? null) === (d.renderingTechnique ?? null);
}

function buildComposedVisualCue(profile: ComicStyleProfile): string {
  const base = profile.baseStyle;
  const art = profile.artStyle;
  const tech = profile.renderingTechnique;

  if (base === "animation_3d" && tech === "ink_wash") {
    return [
      "3D NPR ink-wash rendering combining dimensional CGI volumes with traditional brushstroke contours and ink textures",
      art ? ART_STYLE_CUES[art] : "",
    ].filter(Boolean).join(", ");
  }
  if (base === "animation_3d" && tech === "cel_shading") {
    return [
      "3D NPR cel-shaded rendering with crisp stylized outlines, clean stepped shadows, and volumetric depth",
      art ? ART_STYLE_CUES[art] : "",
    ].filter(Boolean).join(", ");
  }
  if (base === "live_action" && tech === "ink_wash") {
    return [
      "poetic live-action cinematography inspired by Chinese ink-wash atmosphere, soft mist, and restrained tonal contrast",
      art ? ART_STYLE_CUES[art] : "",
    ].filter(Boolean).join(", ");
  }

  return [
    base ? BASE_VISUAL_CUES[base] : "",
    art ? ART_STYLE_CUES[art] : "",
    tech ? TECHNIQUE_CUES[tech] : "",
  ].filter(Boolean).join("; ");
}

export type CompileComicStyleInput = {
  styleKey: string;
  styleProfile?: ComicStyleProfile | null;
  customStyleLabel?: string;
  customStyleDescription?: string;
};

export function compileComicStylePrompt(
  input: CompileComicStyleInput,
  target: "character" | "material" | "keyframe" | "video",
): string {
  const profile = input.styleProfile ?? null;
  const isVideo = target === "video";
  const customDesc = (input.customStyleDescription ?? profile?.customDescription ?? "").trim();

  // Fast path: untouched built-in preset or legacy custom dictionary label.
  if (!profile || (profile.mode === "preset" && !profile.genre && !profile.colorMood && !customDesc && matchesDefaultPreset(input.styleKey, profile))) {
    const style = input.customStyleLabel ? undefined : comicStyleDefinition(input.styleKey);
    const rendering = style?.image ?? `${input.customStyleLabel ?? input.styleKey} (visual rendering style only)`;
    const motion = isVideo && style ? `\nMotion and continuity: ${style.motion}.` : "";
    return `Visual style: ${rendering}.${motion}`;
  }

  const lines: string[] = [];

  if (profile.mode === "custom") {
    const baseParts = [
      profile.baseStyle ? BASE_VISUAL_CUES[profile.baseStyle] : "",
      profile.artStyle ? ART_STYLE_CUES[profile.artStyle] : "",
      profile.renderingTechnique ? TECHNIQUE_CUES[profile.renderingTechnique] : "",
    ].filter(Boolean);
    if (customDesc) {
      lines.push(`Visual style: ${customDesc} (apply strictly to visual rendering, palette, lighting, and texture).`);
      if (baseParts.length) lines.push(`Medium and craft: ${baseParts.join("; ")}.`);
    } else if (baseParts.length) {
      lines.push(`Visual style: ${baseParts.join("; ")}.`);
    } else {
      lines.push(`Visual style: ${input.customStyleLabel ?? input.styleKey} (visual rendering style only).`);
    }
  } else {
    const preset = matchesDefaultPreset(input.styleKey, profile) ? comicStyleDefinition(input.styleKey) : undefined;
    const visualCue = preset ? preset.image : buildComposedVisualCue(profile);
    lines.push(`Visual style: ${visualCue || `${input.customStyleLabel ?? input.styleKey} (visual rendering style only)`}.`);
  }

  if (profile.colorMood) {
    lines.push(`Color and atmosphere: ${COLOR_MOOD_CUES[profile.colorMood]}.`);
  }
  if (profile.genre) {
    const cue = target === "character" ? GENRE_CHARACTER_CUES[profile.genre] : GENRE_FULL_CUES[profile.genre];
    lines.push(`Setting and wardrobe cues: ${cue}.`);
  }
  if (profile.mode !== "custom" && customDesc) {
    lines.push(`Custom style direction: ${customDesc} (apply strictly to visual rendering, palette, lighting, and texture).`);
  }

  if (isVideo) {
    const preset = matchesDefaultPreset(input.styleKey, profile) ? comicStyleDefinition(input.styleKey) : undefined;
    if (preset) {
      lines.push(`Motion and continuity: ${preset.motion}.`);
    } else if (profile.baseStyle) {
      const baseMotion = BASE_MOTION_CUES[profile.baseStyle];
      const techMotion = profile.baseStyle !== "live_action" && profile.renderingTechnique
        ? TECHNIQUE_MOTION_OVERRIDES[profile.renderingTechnique]
        : undefined;
      const combined = [baseMotion, techMotion].filter(Boolean).join("; ");
      lines.push(`Motion and continuity: ${combined}.`);
    }
  }

  return lines.join("\n");
}

export function comicStylePrompt(
  styleKey: string,
  target: "image" | "video",
  customLabel?: string,
  styleProfile?: ComicStyleProfile | null,
  customStyleDescription?: string,
): string {
  return compileComicStylePrompt(
    { styleKey, styleProfile, customStyleLabel: customLabel, customStyleDescription },
    target === "video" ? "video" : "keyframe",
  );
}
