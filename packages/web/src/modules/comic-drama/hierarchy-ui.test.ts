// @vitest-environment happy-dom
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMIC_DRAMA_OUTLINE_MAX_CHARS, comicSystemDictionary,
  type ComicCastChange, type ComicDirectorProposal, type ComicDramaClip, type ComicDramaDetail, type ComicDramaEpisodeBrief, type ComicDramaSeries,
  type ComicDramaTreeListing, type ComicDramaView, type ComicImageTake, type ComicSeriesCast,
} from "@lot-agent/core/comic-drama";
import { api, ApiClientError } from "../../api/client.js";
import { LanguageProvider } from "../../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../../i18n/locale.js";
import { ComicClipOriginBadge, ComicWorkspaceHierarchyBar } from "./ComicHierarchyBar.js";
import { CastPanel } from "./CastPanel.js";
import { CharacterLibrary } from "./CharacterLibrary.js";
import { ComicDramaWorkspace } from "./ComicDramaWorkspace.js";
import { ComicEpisodeBudgetDialog } from "./ComicEpisodeBudgetDialog.js";
import { ComicImageGeneration } from "./ComicImageGeneration.js";
import { ComicSettingsPage } from "./ComicSettingsPage.js";
import { ComicVideoHistory } from "./ComicVideoHistory.js";
import { VideoTakeCard } from "./ComicVideoTakes.js";
import { GenerationQuoteDialog } from "./GenerationQuoteDialog.js";
import { DramaDialog } from "./DramaDialog.js";
import { DramaHub } from "./DramaHub.js";
import { MaterialLibrary } from "./MaterialLibrary.js";
import { useGenerationHistory } from "./GenerationHistory.js";
import { SeriesDialog } from "./SeriesDialog.js";
import { SeriesHistory } from "./SeriesHistory.js";
import { Storyboard } from "./Storyboard.js";
import { comicDramaApi } from "./api.js";
import { ComicUsdRateContext } from "./cost-points.js";
import { comicDirectorApi } from "./director-api.js";
import { comicEditApi } from "./edit-api.js";
import { comicGenerationApi } from "./generation-api.js";
import { comicLibraryApi } from "./library-api.js";

const uuid = (n: number) => `abcdef01-2345-4567-8abc-${String(n).padStart(12, "0")}`;

let root: Root | undefined;

beforeEach(() => {
  vi.spyOn(comicGenerationApi, "videoHistory").mockResolvedValue({ entries: [], nextCursor: null });
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactElement, locale: "zh" | "en" = "zh"): Promise<HTMLDivElement> {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "getProductLinks").mockResolvedValue({
    globle: locale === "zh" ? 0 : 1,
    webUrl: "https://example.com",
    tokenhubUrl: "https://example.com",
  } as never);
  localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(createElement(LanguageProvider, null, node));
    await Promise.resolve();
    await Promise.resolve();
  });
  return host;
}

const makeEpisodes = (dramaId: string): ComicDramaEpisodeBrief[] => [
  {
    id: uuid(10),
    dramaId,
    episodeNo: 1,
    title: "第一夜：风铃",
    logline: "雨夜重逢",
    revision: 2,
    archivedAt: null,
    updatedAt: "2026-11-20T10:00:00.000Z",
    clipCount: 3,
    completedCount: 3,
    generatingCount: 0,
    hasRender: true,
    coverMediaId: null,
    status: "exported",
  },
  {
    id: uuid(11),
    dramaId,
    episodeNo: 2,
    title: "第二夜：热咖啡",
    logline: "旧客上门",
    revision: 1,
    archivedAt: null,
    updatedAt: "2026-11-21T10:00:00.000Z",
    clipCount: 2,
    completedCount: 1,
    generatingCount: 0,
    hasRender: false,
    coverMediaId: null,
    status: "in_progress",
  },
];

it("regenerates an episode cast appearance using the locked outfit and waits for explicit sync", async () => {
  vi.useFakeTimers();
  try {
    const characterId = uuid(404), outfitId = uuid(405), requestId = uuid(406);
    const media = { id: uuid(407), mime: "image/png", sizeBytes: 1024, width: 512, height: 512, durationMs: null, hasThumbnail: true } as const;
    const entry: ComicSeriesCast = {
      archived: false, hasUpdates: false,
      snapshot: {
        schemaVersion: 1, characterId, outfitId, name: "Lily", outfitName: "Raincoat", aliases: [],
        age: "", personality: "", appearance: "", roleKey: null, assets: [{ kind: "slot", key: "front", version: 1, media }],
      },
    };
    const target = { kind: "slot", outfitId, key: "front" } as const;
    const running: ComicImageTake = {
      id: uuid(408), requestId, targetId: characterId, characterTarget: target, state: "running", mediaId: null,
      error: null, clipRevision: null, createdAt: "2026-11-20T10:00:00.000Z", mode: null, progress: 0, cancelRequested: false, canRecover: false,
    };
    let generated = false;
    vi.spyOn(comicDramaApi, "cast").mockImplementation(async () => ({ seriesRevision: 1, cast: [{ ...entry, hasUpdates: generated }] }));
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicLibraryApi, "links").mockResolvedValue({ url: "/fixture.png", thumbnailUrl: "/fixture-thumb.png" });
    vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({ preferences: {}, stylePresets: [] });
    vi.spyOn(comicGenerationApi, "characterTakes").mockResolvedValueOnce([]).mockResolvedValueOnce([running]).mockImplementation(async () => {
      generated = true;
      return [{ ...running, state: "ready", mediaId: uuid(409) }];
    });
    const preview = vi.spyOn(comicGenerationApi, "preview").mockResolvedValue({
      confirmationId: requestId, expiresAt: null, skipped: [], currency: "CNY", totalMicros: 1_000,
      items: [{ clipId: characterId, modelId: "fixture-image", unit: "image", quantity: 1, amountMicros: 1_000 }],
    });
    const confirm = vi.spyOn(comicGenerationApi, "confirm").mockResolvedValue({
      id: requestId, taskId: uuid(410), kind: "image", active: true, takes: [running],
    });
    const change = vi.fn(async () => true);
    const host = await mount(createElement(CastPanel, {
      seriesId: uuid(411), revision: 1, cast: [entry], disabled: false, change,
      style: { styleKey: "live_action", styleProfile: null, styleReferenceMediaId: null },
    }), "en");
    const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label)!;
    expect(button("Upload character sheet")).toBeTruthy();
    expect(button("Sync latest appearance").disabled).toBe(true);
    await act(async () => { button("Regenerate appearance with AI").click(); });
    await act(async () => { button("Preview cost").click(); });
    expect(preview).toHaveBeenCalledWith({ resource: "characters", id: characterId }, { ...target, styleKey: "live_action" }, expect.any(AbortSignal));
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => { button("Confirm cost and generate").click(); });
    expect(confirm).toHaveBeenCalledWith({ resource: "characters", id: characterId }, requestId);
    expect(host.querySelector('.comic-take-status[data-state="running"]')).toBeTruthy();
    expect(button("Use")).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(host.textContent).toContain("Image saved");
    expect(host.querySelector(".comic-cast-assets figcaption")?.textContent).toContain("Version 1");
    expect(change).not.toHaveBeenCalled();
    const result = host.querySelector(".comic-generation-status-list li")!;
    expect(result.contains(button("Use"))).toBe(true);
    expect(result.textContent).toContain("View original image");
    expect(button("Use").disabled).toBe(false);
    await act(async () => { button("Use").click(); button("Sync latest appearance").click(); });
    expect(change).toHaveBeenCalledWith({ action: "sync", characterId });
    expect(change).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["zh", "真人写实", "适用题材", "都市、霸总、古装、悬疑"],
  ["en", "Live action", "Suggested genres", "Urban drama, CEO romance, period drama, suspense"],
] as const)("lists the 12 built-in styles and suggested genres in the %s settings", async (locale, label, hint, genres) => {
  vi.spyOn(comicLibraryApi, "dictionary").mockResolvedValue([...comicSystemDictionary.style]);
  vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({
    stylePresets: [],
    preferences: {},
    customStyles: [{
      id: uuid(88),
      name: "复古港风",
      description: "35mm胶片与霓虹光影",
      styleProfile: { mode: "custom", baseStyle: "live_action", colorMood: "vintage" },
      referenceMediaId: null,
      referenceMedia: null,
      archived: false,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    }],
  });
  const host = await mount(createElement(ComicSettingsPage, { videoModels: [] }), locale);
  const cards = host.querySelectorAll(".comic-library-card");
  expect(cards).toHaveLength(12);
  expect(cards[0].textContent).toContain(label);
  expect(cards[0].textContent).toContain(`${hint} · ${genres}`);
  const customCards = host.querySelectorAll(".comic-custom-style-card");
  expect(customCards).toHaveLength(1);
  expect(customCards[0].textContent).toContain("复古港风");
});

it("offers 12 preset cards, 4 commercial combo cards, custom style entry, and dimension overrides in DramaDialog", async () => {
  vi.spyOn(comicLibraryApi, "dictionary").mockResolvedValue([...comicSystemDictionary.style]);
  vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({ stylePresets: [], preferences: {}, customStyles: [] });
  const save = vi.fn(async () => true);
  const host = await mount(createElement(DramaDialog, { models: [], close: vi.fn(), save, error: null }), "zh");
  const presetCards = host.querySelectorAll<HTMLButtonElement>("[data-style-key]");
  expect([...presetCards].map(card => card.dataset.styleKey)).toEqual(comicSystemDictionary.style.map(style => style.key));
  const comboCards = host.querySelectorAll<HTMLButtonElement>("[data-combo-key]");
  expect(comboCards).toHaveLength(4);
  expect(host.querySelector(".comic-style-card--create")).toBeTruthy();

  await act(async () => {
    comboCards[0]!.click();
    await Promise.resolve();
  });
  const darkPill = [...host.querySelectorAll<HTMLButtonElement>(".comic-style-pill")].find(b => b.textContent === "暗黑")!;
  await act(async () => {
    darkPill.click();
    await Promise.resolve();
  });
  const titleInput = host.querySelector<HTMLInputElement>('input[name="title"]')!;
  titleInput.value = "长安暗影";
  const form = host.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    title: "长安暗影",
    styleKey: "live_action",
    styleProfile: expect.objectContaining({
      mode: "composed",
      baseStyle: "live_action",
      artStyle: "chinese",
      renderingTechnique: "cinematic_realistic",
      genre: "costume",
      colorMood: "dark",
    }),
  }));
});

it("scopes bulk deletion to the current character archive filter", async () => {
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockResolvedValue([]);
  const character = {
    id: uuid(37), name: "草刺", aliases: [], tags: [], roleKey: null, age: "", appearance: "", personality: "", archived: true, cover: null,
  };
  let entries = [character, { ...character, id: uuid(38), name: "风铃" }];
  vi.spyOn(comicLibraryApi, "characters").mockImplementation(async ({ archived, query }) => ({
    entries: archived === "true" ? entries.filter(row => row.name.includes(query)) : [], more: false,
  }));
  const remove = vi.spyOn(comicLibraryApi, "deleteArchivedCharacter").mockImplementation(async id => {
    entries = entries.filter(row => row.id !== id);
    return { ok: true };
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const host = await mount(createElement(CharacterLibrary, { open: vi.fn() }));
  const batchButton = () => host.querySelector<HTMLButtonElement>("form button.comic-btn-danger");
  expect(batchButton()).toBeNull();
  await act(async () => { host.querySelector<HTMLInputElement>('form input[type="checkbox"]')!.click(); });
  expect(batchButton()?.disabled).toBe(true);
  await act(async () => { host.querySelector<HTMLInputElement>('[aria-label="选择「草刺」"]')!.click(); });
  expect(batchButton()?.textContent).toBe("批量删除（1）");

  await act(async () => {
    host.querySelector<HTMLInputElement>('input[name="query"]')!.value = "风铃";
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(batchButton()?.disabled).toBe(true);
  await act(async () => { host.querySelector<HTMLInputElement>('[aria-label="选择「风铃」"]')!.click(); });
  await act(async () => { batchButton()?.click(); });
  expect(confirm).toHaveBeenCalledOnce();
  expect(remove.mock.calls).toEqual([[uuid(38)]]);
  expect(host.textContent).toContain("暂无匹配的角色");
});

it.each([
  ["zh", "编辑", "编辑角色", "返回角色素材库"],
  ["en", "Edit", "Edit character", "Back to character library"],
] as const)("opens the same %s character detail from Edit and from the name", async (locale, edit, editProfile, back) => {
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
  const character = {
    id: uuid(35), name: "Lily", gender: "female" as const, age: "22", aliases: [], tags: [], roleKey: "lead",
    appearance: "Long hair", personality: "Reserved", archived: false, cover: null,
  };
  const archived = { ...character, id: uuid(36), name: "Archived", archived: true };
  vi.spyOn(comicLibraryApi, "characters").mockResolvedValue({ entries: [character, archived], more: false });
  const readDetail = vi.spyOn(comicLibraryApi, "character").mockResolvedValue({ ...character, outfits: [], assets: [] });
  vi.spyOn(comicGenerationApi, "characterTakes").mockResolvedValue([]);
  const open = vi.fn();
  function RoutedLibrary() {
    const [characterId, setCharacterId] = React.useState<string>();
    return createElement(CharacterLibrary, { characterId, open: id => { open(id); setCharacterId(id); } });
  }
  const host = await mount(createElement(RoutedLibrary), locale);
  const [activeCard, archivedCard] = host.querySelectorAll("article");
  expect(archivedCard.querySelectorAll("button")).toHaveLength(1);
  const editButton = [...activeCard.querySelectorAll("button")].find(button => button.textContent === edit)!;
  await act(async () => { editButton.click(); });
  expect(open).toHaveBeenLastCalledWith(character.id);
  expect(readDetail).toHaveBeenLastCalledWith(character.id, expect.any(AbortSignal));
  expect(host.querySelector("h1")?.textContent).toBe(character.name);
  expect([...host.querySelectorAll("button")].some(button => button.textContent === editProfile)).toBe(true);
  expect(host.querySelector("dialog")).toBeNull();
  const backButton = host.querySelector<HTMLButtonElement>(".comic-library-back button")!;
  expect(backButton.textContent).toBe(back);
  await act(async () => { backButton.click(); });
  const name = host.querySelector<HTMLButtonElement>(".comic-library-title")!;
  await act(async () => { name.click(); });
  expect(open).toHaveBeenLastCalledWith(character.id);
  expect(host.querySelector("h1")?.textContent).toBe(character.name);
  expect(host.querySelector("dialog")).toBeNull();
});

it.each([
  ["zh", "编辑角色", "取消", "绑定角色音色", "AI 生成配音音色", "生成中…", "音色审核中", "可用于配音"],
  ["en", "Edit character", "Cancel", "Bind character voice", "Generate AI voice", "Generating…", "Voice under review", "Ready for dubbing"],
] as const)("generates and binds a voice from the saved profile in the %s voice dialog", async (locale, edit, cancel, bind, action, working, reviewing, ready) => {
  vi.useFakeTimers();
  try {
    vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    const characterId = uuid(37);
    vi.spyOn(comicLibraryApi, "character").mockResolvedValue({
      id: characterId, name: "Lily", gender: "female", age: "22", aliases: [], tags: [], roleKey: "lead",
      appearance: "Long hair", personality: "Reserved", archived: false, cover: null, outfits: [], assets: [],
    });
    vi.spyOn(comicGenerationApi, "characterTakes").mockResolvedValue([]);
    vi.spyOn(comicEditApi, "voice").mockResolvedValue({ binding: { kind: "none" }, presets: [], clonesEnabled: false, clones: [] });
    const save = vi.spyOn(comicEditApi, "bindVoice").mockResolvedValue({ ok: true });
    const voice = { id: uuid(38), name: "Lily", status: "DEPLOYING" as const, voiceId: "provider-voice-id", previewMediaId: null };
    let finish!: (value: typeof voice) => void;
    const generate = vi.spyOn(comicLibraryApi, "designCharacterVoice").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const refresh = vi.spyOn(comicLibraryApi, "refreshCharacterVoice").mockResolvedValue({ ...voice, status: "OK" });
    const host = await mount(createElement(CharacterLibrary, { characterId, open: vi.fn() }), locale);
    const buttonFor = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label)!;
    await act(async () => { buttonFor(edit).click(); });
    const editDialog = host.querySelector("dialog")!;
    expect(editDialog.querySelector<HTMLSelectElement>('select[name="gender"]')?.value).toBe("female");
    expect(editDialog.textContent).not.toContain(action);
    await act(async () => { buttonFor(cancel).click(); });
    await act(async () => { buttonFor(bind).click(); });
    const dialog = host.querySelector("dialog")!;
    expect(dialog.getAttribute("aria-label")).toBe(bind);
    const form = dialog.querySelector("form")!;
    const submit = dialog.querySelector<HTMLButtonElement>("button.primary")!;
    const button = buttonFor(action);
    await act(async () => { button.click(); });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      language: locale, character: expect.objectContaining({ name: "Lily", gender: "female", age: "22", personality: "Reserved" }),
    }), expect.any(AbortSignal));
    expect(button.textContent).toBe(working);
    expect(submit.disabled).toBe(true);
    await act(async () => { finish(voice); });
    expect(dialog.textContent).toContain(voice.voiceId);
    expect(dialog.textContent).toContain(reviewing);
    expect(submit.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(refresh).toHaveBeenCalledWith(voice.id, expect.any(AbortSignal));
    expect(dialog.textContent).toContain(ready);
    expect(dialog.querySelector<HTMLSelectElement>("select[required]")?.value).toBe(voice.id);
    expect(submit.disabled).toBe(false);
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(save).toHaveBeenCalledWith(characterId, { kind: "library", voiceId: voice.id }, expect.any(AbortSignal));
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["zh", "人物配音", "创建音色", "使用参考音效", "上传本人录音"],
  ["en", "Character voices", "Create voice", "Use reference audio", "Upload a recording of my voice"],
] as const)("opens the third %s material tab and toggles the own-voice sample form", async (locale, tab, action, ownVoiceLabel, sample) => {
  vi.spyOn(comicLibraryApi, "materials").mockResolvedValue({ entries: [], more: false });
  vi.spyOn(comicGenerationApi, "materialTakes").mockResolvedValue([]);
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
  const fetcher = vi.fn().mockResolvedValue(Response.json({ entries: [], more: false, enabled: true }));
  vi.stubGlobal("fetch", fetcher);
  const host = await mount(createElement(MaterialLibrary), locale);
  const button = (label: string) => [...host.querySelectorAll("button")].find(element => element.textContent?.includes(label))!;
  expect(host.querySelectorAll("nav.comic-steps button")[2]).toBe(button(tab));
  await act(async () => { button(tab).click(); });
  expect(button(tab).getAttribute("aria-pressed")).toBe("true");
  expect(fetcher.mock.calls[0][0]).toContain("/comic-drama/voices?");
  await act(async () => { button(action).click(); });
  const dialog = host.querySelector("dialog")!;
  const mode = dialog.querySelector<HTMLInputElement>('input[type="checkbox"][name="useOwnVoice"]')!;
  expect(mode.labels?.[0]?.textContent?.trim()).toBe(ownVoiceLabel);
  expect(mode.checked).toBe(false);
  expect(dialog.querySelector('select[name="gender"]')).not.toBeNull();
  expect(dialog.querySelector('input[name="sample"]')).toBeNull();
  await act(async () => { mode.click(); });
  expect(mode.checked).toBe(true);
  expect(dialog.textContent).toContain(sample);
  expect(dialog.querySelector('select[name="gender"]')).toBeNull();
  const consent = dialog.querySelector<HTMLInputElement>('input[name="ownVoice"]')!;
  expect(consent.required).toBe(true);
  expect(consent.checked).toBe(false);
  await act(async () => { mode.click(); });
  expect(mode.checked).toBe(false);
  expect(dialog.querySelector('select[name="gender"]')).not.toBeNull();
  expect(dialog.querySelector('input[name="sample"]')).toBeNull();
});

it("opens the full description for the selected voice and closes the dialog", async () => {
  vi.spyOn(comicLibraryApi, "materials").mockResolvedValue({ entries: [], more: false });
  vi.spyOn(comicGenerationApi, "materialTakes").mockResolvedValue([]);
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
  const voicePrompt = "偏高音区，语速适中，吐字清晰。\n" + "补充音色描述。".repeat(20);
  const entries = [
    { id: uuid(21), name: "路人女童", kind: "design", status: "DEPLOYING", voicePrompt },
    { id: uuid(22), name: "路人大叔", kind: "design", status: "DEPLOYING", voicePrompt: "古代路人大叔" },
  ];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ entries, more: false, enabled: true })));
  const host = await mount(createElement(MaterialLibrary));
  const voiceTab = [...host.querySelectorAll<HTMLButtonElement>("nav button")].find(button => button.textContent === "人物配音")!;
  await act(async () => { voiceTab.click(); });
  const more = host.querySelector<HTMLButtonElement>('button[aria-label="更多 · 路人女童"]')!;
  expect(more.textContent).toBe("更多");
  expect(host.querySelector("dialog")).toBeNull();
  await act(async () => { more.click(); });
  const dialog = host.querySelector("dialog")!;
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector("h2")?.textContent).toBe("路人女童");
  expect(dialog.querySelector("p")?.textContent).toBe(voicePrompt);
  await act(async () => { dialog.querySelector("button")!.click(); });
  expect(host.querySelector("dialog")).toBeNull();
});

it.each([
  ["zh", "人物配音", "创建音色", "女声，青年感，偏低音区，语速偏慢"],
  ["en", "Character voices", "Create voice", "Female voice, Young adult, Slightly low pitch, Slightly slow pace"],
] as const)("submits selected %s design traits with the preview settings and no extra description", async (locale, tab, action, voicePrompt) => {
  vi.spyOn(comicLibraryApi, "materials").mockResolvedValue({ entries: [], more: false });
  vi.spyOn(comicGenerationApi, "materialTakes").mockResolvedValue([]);
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
    ? Response.json({ status: "DEPLOYING" }) : Response.json({ entries: [], more: false, enabled: true }));
  vi.stubGlobal("fetch", fetcher);
  const host = await mount(createElement(MaterialLibrary), locale);
  const button = (label: string) => [...host.querySelectorAll("button")].find(element => element.textContent?.includes(label))!;
  await act(async () => { button(tab).click(); });
  await act(async () => { button(action).click(); });
  const dialog = host.querySelector("dialog")!;
  expect(dialog.textContent).toContain(locale === "zh" ? "音色设计免费。" : "Voice design is free.");
  dialog.querySelector<HTMLInputElement>('input[name="name"]')!.value = "Detective";
  for (const [key, value] of Object.entries({
    gender: "女声", age: "青年感", pitch: "偏低音区", pace: "语速偏慢", sampleRate: "48000", previewFormat: "mp3",
  })) {
    dialog.querySelector<HTMLSelectElement>(`select[name="${key}"]`)!.value = value;
  }
  await act(async () => { dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const body = fetcher.mock.calls.find(([, init]) => init.method === "POST")?.[1].body as FormData | undefined;
  expect(JSON.parse(String(body?.get("fields")))).toMatchObject({
    kind: "design", language: locale, voicePrompt, sampleRate: 48000, previewFormat: "mp3",
  });
});

it.each([
  ["zh", "素材图片任务", "暂无素材图片任务", "图片已入库"],
  ["en", "Asset image tasks", "No asset image tasks yet", "Image saved"],
] as const)("renders %s material image tasks in their own tab instead of an inline details card", async (locale, tab, emptyCopy, readyCopy) => {
  vi.spyOn(comicLibraryApi, "materials").mockResolvedValue({ entries: [], more: false });
  vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
  vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
  const takes = [{
    id: uuid(31),
    targetId: uuid(32),
    characterTarget: null,
    state: "ready" as const,
    clipRevision: null,
    mediaId: uuid(33),
    error: null,
    createdAt: "2026-12-02T00:00:00.000Z",
    requestId: uuid(34),
    mode: null,
    progress: 100,
    cancelRequested: false,
    canRecover: false,
    materialName: "Old Alley",
    materialKind: "scene" as const,
  }];
  const materialTakes = vi.spyOn(comicGenerationApi, "materialTakes").mockResolvedValue(takes);
  const host = await mount(createElement(MaterialLibrary), locale);
  expect(host.querySelector("details")).toBeNull();
  const tasksTab = [...host.querySelectorAll<HTMLButtonElement>("nav.comic-steps button")].find(el => el.textContent?.includes(tab))!;
  expect(tasksTab.querySelector(".comic-step-badge")?.textContent).toBe("1");
  expect(host.textContent).not.toContain("Old Alley");
  await act(async () => { tasksTab.click(); });
  expect(tasksTab.getAttribute("aria-pressed")).toBe("true");
  expect(host.textContent).toContain("Old Alley");
  expect(host.textContent).toContain(readyCopy);

  materialTakes.mockResolvedValue([]);
  const refresh = [...host.querySelectorAll<HTMLButtonElement>("section.comic-edit-card button")].find(el => el.textContent)!;
  await act(async () => { refresh.click(); });
  expect(host.textContent).toContain(emptyCopy);
});

describe("3-tier drama -> episode -> clip workspace UI", () => {
  it("renders ComicWorkspaceHierarchyBar across zh and en and triggers episode switching", async () => {
    const dramaId = uuid(1);
    const episodes = makeEpisodes(dramaId);
    const onSelectEpisode = vi.fn();
    const onAddEpisode = vi.fn();

    const hostZh = await mount(createElement(ComicWorkspaceHierarchyBar, {
      dramaTitle: "雨夜便利店",
      episodeCount: 2,
      episodeId: uuid(11),
      episodeNo: 2,
      episodeTitle: "第二夜：热咖啡",
      episodes,
      activeClipOrdinal: 2,
      activeClipScene: "柜台特写",
      totalClips: 2,
      locked: false,
      onSelectEpisode,
      onAddEpisode,
      onEditDrama: vi.fn(),
      onOpenDramaHistory: vi.fn(),
    }), "zh");

    expect(hostZh.textContent).toContain("整部剧集");
    expect(hostZh.textContent).toContain("《雨夜便利店》");
    expect(hostZh.textContent).toContain("共 2 集");
    expect(hostZh.textContent).toContain("第 2 集");
    expect(hostZh.textContent).toContain("分镜 2/2");
    expect(hostZh.textContent).toContain("柜台特写");

    const select = hostZh.querySelector("select");
    expect(select).toBeTruthy();
    act(() => {
      if (select) {
        select.value = uuid(10);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    expect(onSelectEpisode).toHaveBeenCalledWith(uuid(10));

    act(() => root?.unmount());
    document.body.replaceChildren();

    const hostEn = await mount(createElement(ComicWorkspaceHierarchyBar, {
      dramaTitle: "Rainy Night Store",
      episodeCount: 2,
      episodeId: uuid(11),
      episodeNo: 2,
      episodeTitle: "Night 2",
      episodes,
      activeClipOrdinal: 1,
      activeClipScene: "Counter",
      totalClips: 2,
      locked: false,
      onSelectEpisode: vi.fn(),
      onAddEpisode,
      onEditDrama: vi.fn(),
      onOpenDramaHistory: vi.fn(),
    }), "en");

    expect(hostEn.textContent).toContain("Drama series");
    expect(hostEn.textContent).toContain("Rainy Night Store");
    expect(hostEn.textContent).toContain("2 episodes");
    expect(hostEn.textContent).toContain("Ep. 2");
    expect(hostEn.textContent).toContain("Clip 1/2");
  });

  it("shows ComicClipOriginBadge alongside Storyboard shot editor heading", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    const dramaId = uuid(1);
    const series: ComicDramaSeries = {
      id: uuid(11),
      dramaId,
      parentId: uuid(10),
      title: "第二夜：热咖啡",
      logline: "旧客上门",
      seriesGroup: "雨夜便利店",
      episodeNo: 2,
      styleKey: "thick_painting",
      aspectRatio: "9:16",
      videoModel: "doubao-seedance-2-5",
      revision: 1,
      archivedAt: null,
    };
    const clip2: ComicDramaClip = {
      id: uuid(22),
      dramaId,
      episodeId: uuid(11),
      revision: 1,
      selectionRevision: 1,
      ordinal: 2,
      draft: {
        schemaVersion: 1,
        durationMs: 4000,
        scene: "咖啡机蒸汽",
        shots: [{ id: uuid(32), framingKey: "closeup", movementKey: "fixed", description: "特写", durationShare: 100 }],
        lines: [],
      },
    };
    const host = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [clip2],
      cast: [],
      drafts: { [clip2.id]: { draft: clip2.draft } },
      disabled: false,
      locked: false,
      selected: clip2.id,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
    }), "zh");

    expect(host.querySelector(".comic-storyboard-main h2")?.textContent).toBe("分镜 2");
    expect(host.querySelector(".comic-clip-origin")?.textContent).toContain("雨夜便利店");
    expect(host.querySelector(".comic-clip-origin")?.textContent).toContain("第 2 集");
    expect(host.querySelector(".comic-clip-origin")?.textContent).toContain("第二夜：热咖啡");
    expect(host.querySelector(".comic-elements-card")?.textContent).toContain("基础元素");
    expect(host.querySelector(".comic-refs-card")?.textContent).toContain("参考文件");
    expect(host.querySelector(".comic-filmstrip")?.textContent).toContain("咖啡机蒸汽");
    expect(host.querySelector(".comic-filmstrip")?.textContent).not.toContain("生成或选择素材");
    const cutRow = host.querySelector<HTMLButtonElement>(".comic-cut-row")!;
    act(() => { cutRow.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const detailPopover = document.body.querySelector(".comic-cut-detail-popover");
    expect(detailPopover?.textContent).toContain("咖啡机蒸汽");
    expect(detailPopover?.textContent).toContain("生成或选择素材");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.body.querySelector(".comic-cut-detail-popover")).toBeNull();

    act(() => root?.unmount());
    document.body.replaceChildren();
    const badgeHost = await mount(createElement(ComicClipOriginBadge, {
      dramaTitle: "雨夜便利店",
      episodeNo: 2,
      episodeTitle: "第二夜：热咖啡",
      clipOrdinal: 2,
      totalClips: 5,
    }), "zh");
    expect(badgeHost.textContent).toContain("分镜 2/5");
  });

  it("renders grouped 3-tier dramas and episodes in SeriesHistory", async () => {
    const dramaId = uuid(1);
    const episodes = makeEpisodes(dramaId);
    const tree: ComicDramaTreeListing = {
      dramas: [{
        id: dramaId,
        title: "雨夜便利店",
        synopsis: "都会夜归人的奇幻便利店",
        outline: "全剧大纲",
        scriptContent: "总剧本",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-5",
        revision: 3,
        archivedAt: null,
        updatedAt: "2026-11-21T10:00:00.000Z",
        episodeCount: 2,
        clipCount: 5,
        completedClipCount: 4,
        generatingClipCount: 0,
        exportedEpisodeCount: 1,
        coverMediaId: null,
        status: "in_progress",
        episodes,
        castCount: 2,
        hasOutline: true,
        hasScript: true,
      }],
      nextCursor: null,
    };
    const archivedAt = "2026-11-30T12:00:00.000Z";
    const archivedDrama = { ...tree.dramas[0], id: uuid(47), title: "已归档整剧", archivedAt, episodes: [
      { ...episodes[0], id: uuid(48), dramaId: uuid(47), title: "归档整剧下的分集", archivedAt },
    ] };
    let archives = [{ ...tree.dramas[0], episodes: [{ ...episodes[1], archivedAt }] }, archivedDrama];
    vi.spyOn(comicDramaApi, "listDramas").mockImplementation(async params => (
      params.get("archived") === "true" ? { dramas: archives, nextCursor: null } : tree
    ));
    vi.spyOn(api, "getProductLinks").mockResolvedValue({
      globle: 0, webUrl: "https://example.com", tokenhubUrl: "https://example.com",
    } as never);

    const open = vi.fn();
    const onAddEpisode = vi.fn();
    const removeArchived = vi.fn(async (entry: ComicDramaTreeListing["dramas"][number] | ComicDramaEpisodeBrief) => {
      archives = "episodes" in entry ? archives.filter(drama => drama.id !== entry.id)
        : archives.filter(drama => drama.id !== entry.dramaId);
    });
    const host = await mount(createElement(SeriesHistory, {
      busy: false,
      focusDramaId: dramaId,
      open,
      derive: vi.fn(async () => true),
      change: vi.fn(async () => true),
      removeArchived,
      onCreateDrama: vi.fn(),
      onEditDrama: vi.fn(),
      onAddEpisode,
      onDramaChange: vi.fn(async () => true),
    }), "zh");

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const group = host.querySelector(".comic-drama-group");
    expect(group?.getAttribute("data-current")).toBe("true");
    expect(group?.textContent).toContain("整部剧集");
    expect(group?.textContent).toContain("雨夜便利店");
    expect(group?.textContent).toContain("共 2 集");
    expect(group?.textContent).toContain("第 1 集");
    expect(group?.textContent).toContain("第一夜：风铃");
    expect(group?.textContent).toContain("第 2 集");
    expect(group?.textContent).toContain("第二夜：热咖啡");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(async () => { host.querySelector<HTMLInputElement>('form input[type="checkbox"]')!.click(); });
    expect(host.querySelector('[aria-label="选择「雨夜便利店」"]')).toBeNull();
    expect(host.querySelector('[aria-label="删除「雨夜便利店」"]')).toBeNull();
    expect(host.querySelector('[aria-label="选择「第二夜：热咖啡」"]')).toBeTruthy();
    await act(async () => {
      for (const checkbox of host.querySelectorAll<HTMLInputElement>(".comic-archive-checkbox")) checkbox.click();
    });
    await act(async () => { host.querySelector<HTMLButtonElement>("form button.comic-btn-danger")!.click(); });
    expect(confirm).toHaveBeenCalledOnce();
    expect(removeArchived.mock.calls.map(([entry]) => entry.id)).toEqual([episodes[1].id, archivedDrama.id]);
    expect(host.querySelector(".comic-drama-tree")).toBeNull();
  });

  it("renders DramaHub 4-step preparation (outline -> cast -> script -> episodes) and clean episode creation flow", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({
      preferences: { defaultVideoModel: "doubao-seedance-2-0", defaultImageModel: null },
      stylePresets: [],
    });
    vi.spyOn(comicDramaApi, "listDramas").mockResolvedValue({ dramas: [], nextCursor: null });
    vi.spyOn(comicDramaApi, "dramaCast").mockResolvedValue({ cast: [], dramaRevision: 1 });

    // 1. DramaDialog creates a new drama cleanly without episode fields
    const saveDrama = vi.fn(async () => true);
    const dialogHost = await mount(createElement(DramaDialog, {
      models: [{ id: "doubao-seedance-2-0", name: "Seedance 2.0" }],
      close: vi.fn(),
      save: saveDrama,
      error: null,
    }), "zh");
    expect(dialogHost.textContent).toContain("新建新剧");
    expect(dialogHost.textContent).not.toContain("所属整部剧集");
    expect(dialogHost.textContent).not.toContain("第 1 集名称");

    act(() => root?.unmount());
    document.body.replaceChildren();

    // 2. DramaHub guides outline -> cast -> script -> Episode 1
    const dramaId = uuid(100);
    const view: ComicDramaView = {
      drama: {
        id: dramaId,
        title: "雨夜便利店",
        synopsis: "都市奇幻短剧",
        outline: "全剧共 10 集，围绕雨夜便利店的来客展开。",
        scriptContent: "【第 1 集】雨夜风铃响起。",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        revision: 1,
        archivedAt: null,
      },
      episodes: [],
      cast: [],
    };
    const onAddEpisode = vi.fn();
    const onEditDrama = vi.fn();
    const hubHost = await mount(createElement(DramaHub, {
      view,
      busy: false,
      onUpdated: vi.fn(),
      onReload: vi.fn(async () => {}),
      onEditDrama,
      onAddEpisode,
      onOpenEpisode: vi.fn(),
      onDeriveEpisode: vi.fn(async () => true),
      onChangeEpisode: vi.fn(async () => true),
      onOpenHistory: vi.fn(),
      onOpenCharacters: vi.fn(),
    }), "zh");

    expect(hubHost.textContent).toContain("《雨夜便利店》");
    expect(hubHost.textContent).toContain("全剧大纲");
    expect(hubHost.textContent).toContain("创建第 1 集");
    const modelButton = hubHost.querySelector<HTMLButtonElement>("button.comic-model-trigger");
    expect(modelButton?.textContent).toContain("更换默认视频模型 · Seedance 2.0");
    act(() => { modelButton?.click(); });
    expect(onEditDrama).toHaveBeenCalledWith(view.drama, true);

    const epStepBtn = Array.from(hubHost.querySelectorAll("nav button")).find(btn => btn.textContent?.includes("分集"));
    expect(epStepBtn).toBeTruthy();
    act(() => { epStepBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(hubHost.textContent).toContain("从第 1 集开始创建分集");

    act(() => root?.unmount());
    document.body.replaceChildren();

    // 3. SeriesDialog in addEpisode mode focuses strictly on Episode 1 with parent drama pill
    const epHost = await mount(createElement(SeriesDialog, {
      presetDrama: {
        id: dramaId,
        title: "雨夜便利店",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        nextEpisodeNo: 1,
        castCount: 3,
        episodes: [],
      },
      models: [{ id: "doubao-seedance-2-0", name: "Seedance 2.0" }],
      close: vi.fn(),
      save: vi.fn(async () => true),
      error: null,
    }), "zh");
    expect(epHost.textContent).toContain("创建第 1 集");
    expect(epHost.textContent).toContain("《雨夜便利店》");
    expect(epHost.textContent).toContain("自动带入全剧角色（3 名）");
    expect(epHost.textContent).not.toContain("新建整部剧集");
  });

  it("imports a TXT or DOCX outline, auto-saves it, and lets the user restore the original", async () => {
    vi.useFakeTimers();
    try {
      const drama: ComicDramaView["drama"] = {
        id: uuid(100), title: "Rainy Night", synopsis: "", outline: "Original outline", scriptContent: "Original script",
        styleKey: "thick_painting", aspectRatio: "9:16", videoModel: "doubao-seedance-2-0", revision: 1, archivedAt: null,
      };
      const importedOutline = "雨".repeat(COMIC_DRAMA_OUTLINE_MAX_CHARS - 1);
      const fileImport = vi.spyOn(comicDramaApi, "importDramaFile")
        .mockRejectedValueOnce(new ApiClientError("invalid file", 400, "DIRECTOR_FILE_INVALID"))
        .mockResolvedValueOnce({ text: "Imported outline", truncated: false })
        .mockResolvedValueOnce({ text: importedOutline + "🌧", truncated: false });
      const save = vi.spyOn(comicDramaApi, "saveDramaOutline").mockImplementation(async (_id, outline, revision) => ({
        ...drama, outline, revision: revision + 1,
      }));
      const scriptSave = vi.spyOn(comicDramaApi, "saveDramaScript");
      vi.spyOn(comicLibraryApi, "dictionary").mockResolvedValue([]);
      function HubFixture() {
        const [view, setView] = React.useState<ComicDramaView>({ drama, episodes: [], cast: [] });
        return createElement(DramaHub, {
          view,
          busy: false,
          onUpdated: setView,
          onReload: vi.fn(async () => {}),
          onEditDrama: vi.fn(),
          onAddEpisode: vi.fn(),
          onOpenEpisode: vi.fn(),
          onDeriveEpisode: vi.fn(async () => true),
          onChangeEpisode: vi.fn(async () => true),
          onOpenHistory: vi.fn(),
          onOpenCharacters: vi.fn(),
        });
      }
      const host = await mount(createElement(HubFixture), "en");
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
      const outline = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Drama outline"]')!;
      const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label)!;
      const selectFile = (file: File) => act(async () => {
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const autosave = () => act(async () => { await vi.advanceTimersByTimeAsync(650); });

      const openPicker = vi.spyOn(input, "click").mockImplementation(() => {});
      act(() => button("Import TXT / DOCX").click());
      expect(openPicker).toHaveBeenCalledOnce();
      expect(input.accept).toContain(".txt,.docx");
      await selectFile(new File(["invalid"], "outline.pdf"));
      expect(fileImport).not.toHaveBeenCalled();
      expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose a TXT or DOCX outline file.");

      await selectFile(new File(["invalid"], "outline.docx"));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't read the outline");
      expect(outline.value).toBe(drama.outline);
      expect(save).not.toHaveBeenCalled();

      const txt = new File(["Imported outline"], "outline.txt");
      await selectFile(txt);
      expect(fileImport).toHaveBeenLastCalledWith(drama.id, txt, expect.any(AbortSignal));
      expect(outline.value).toBe("Imported outline");
      await autosave();
      expect(save).toHaveBeenLastCalledWith(drama.id, "Imported outline", 1);

      const docx = new File(["docx"], "outline.DOCX");
      await selectFile(docx);
      expect(fileImport).toHaveBeenLastCalledWith(drama.id, docx, expect.any(AbortSignal));
      expect(outline.value).toBe(importedOutline);
      expect(host.querySelector('.comic-drama-editor [role="status"]')?.textContent).toContain("20,000");
      await autosave();
      expect(save).toHaveBeenLastCalledWith(drama.id, importedOutline, 2);

      act(() => button("Undo import").click());
      expect(outline.value).toBe("Imported outline");
      await autosave();
      expect(save).toHaveBeenLastCalledWith(drama.id, "Imported outline", 3);
      expect(scriptSave).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports DramaHub AI outline polish, CastPanel quick character creation with drama attribution, AI script modal, and jump-to-task focus", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([
      { id: uuid(100), title: "雨夜便利店", archived: false },
      { id: uuid(200), title: "长安雨夜", archived: false },
    ]);
    const polishSpy = vi.spyOn(comicDramaApi, "polishDramaOutline").mockResolvedValue({
      outline: "润色后的十集大纲：暴雨夜的便利店串联十位夜归人的执念与救赎。",
      modelId: "deepseek-v4.1-flash",
    });
    const genScriptSpy = vi.spyOn(comicDramaApi, "generateDramaScript").mockResolvedValue({
      script: "【第 1 集：风铃】\n场景：深夜便利店。",
      truncated: false,
      modelId: "deepseek-v4.1-flash",
    });

    const dramaId = uuid(100);
    const view: ComicDramaView = {
      drama: {
        id: dramaId,
        title: "雨夜便利店",
        synopsis: "都市奇幻短剧",
        outline: "女孩失恋后来到深夜便利店。",
        scriptContent: "",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        revision: 1,
        archivedAt: null,
      },
      episodes: [],
      cast: [{
        snapshot: {
          schemaVersion: 1,
          characterId: uuid(301),
          name: "沈青",
          aliases: [],
          age: "26",
          personality: "冷静",
          appearance: "风衣",
          roleKey: "lead",
          outfitId: uuid(401),
          outfitName: "雨夜风衣",
          assets: [],
        },
        archived: false,
        hasUpdates: false,
        originDramaId: uuid(200),
        originDramaTitle: "长安雨夜",
      }],
    };
    vi.spyOn(comicDramaApi, "dramaCast").mockResolvedValue({ cast: view.cast, dramaRevision: 1 });
    vi.spyOn(comicGenerationApi, "characterTakes").mockResolvedValue([]);

    const hubHost = await mount(createElement(DramaHub, {
      view,
      busy: false,
      onUpdated: vi.fn(),
      onReload: vi.fn(async () => {}),
      onEditDrama: vi.fn(),
      onAddEpisode: vi.fn(),
      onOpenEpisode: vi.fn(),
      onDeriveEpisode: vi.fn(async () => true),
      onChangeEpisode: vi.fn(async () => true),
      onOpenHistory: vi.fn(),
      onOpenCharacters: vi.fn(),
    }), "zh");

    // 1. Step 1: AI polish button below outline -> shows preview -> adopt updates textarea
    const polishBtn = Array.from(hubHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("AI 润色"));
    expect(polishBtn).toBeTruthy();
    await act(async () => {
      polishBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(polishSpy).toHaveBeenCalledWith(dramaId, { outline: "女孩失恋后来到深夜便利店。", language: "zh" }, expect.any(AbortSignal));
    expect(hubHost.textContent).toContain("AI 润色建议");
    const adoptPolishBtn = Array.from(hubHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("采用润色结果"));
    act(() => { adoptPolishBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const outlineArea = hubHost.querySelector('textarea[aria-label="全剧大纲"]') as HTMLTextAreaElement | null;
    expect(outlineArea?.value).toContain("润色后的十集大纲");

    // 2. Step 2: CastPanel shows cross-drama origin badge & "+ 新增角色" button with current drama preselected
    const castStepBtn = Array.from(hubHost.querySelectorAll("nav button")).find(btn => btn.textContent?.includes("角色"));
    await act(async () => {
      castStepBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(hubHost.textContent).toContain("跨剧 · 《长安雨夜》");

    const createCharSpy = vi.spyOn(comicLibraryApi, "createCharacter").mockResolvedValue({ id: uuid(302) });
    const createOutfitSpy = vi.spyOn(comicLibraryApi, "outfit").mockResolvedValue({ id: uuid(402), name: "默认造型" });
    let newCast: ComicSeriesCast[] = [];
    vi.mocked(comicDramaApi.dramaCast).mockImplementation(async () => ({ cast: newCast, dramaRevision: 1 }));
    const upload = vi.spyOn(comicLibraryApi, "characterUpload").mockImplementation(async () => {
      newCast = newCast.map(entry => ({ ...entry, hasUpdates: true }));
      return { mediaId: uuid(403), version: 1 };
    });
    const changeCastSpy = vi.fn(async (change: ComicCastChange) => {
      if (change.action === "add") newCast = [{
        ...view.cast[0], hasUpdates: false,
        snapshot: { ...view.cast[0].snapshot, characterId: change.characterId, outfitId: change.outfitId, outfitName: "默认造型", name: "林夏" },
      }];
      return true;
    });

    act(() => root?.unmount());
    document.body.replaceChildren();
    const castHost = await mount(createElement(CastPanel, {
      scope: "drama",
      seriesId: dramaId,
      dramaId,
      dramaTitle: "雨夜便利店",
      revision: 1,
      cast: [],
      disabled: false,
      change: changeCastSpy,
      onOpenLibrary: vi.fn(),
    }), "zh");

    const newCharBtn = Array.from(castHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("新增角色"));
    expect(newCharBtn).toBeTruthy();
    await act(async () => {
      newCharBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const dramaSelect = castHost.querySelector('select[name="dramaId"]') as HTMLSelectElement | null;
    expect(dramaSelect?.value).toBe(dramaId);
    const charNameInput = castHost.querySelector('input[name="name"]') as HTMLInputElement | null;
    if (charNameInput) charNameInput.value = "林夏";
    expect(castHost.querySelectorAll('input[name="imageAction"]')).toHaveLength(3);
    act(() => castHost.querySelector<HTMLInputElement>('input[name="imageAction"][value="upload"]')!.click());
    const charForm = castHost.querySelector("dialog form") as HTMLFormElement | null;
    await act(async () => {
      charForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createCharSpy).toHaveBeenCalledWith(expect.objectContaining({ name: "林夏", dramaId }));
    expect(createOutfitSpy).toHaveBeenCalledWith(uuid(302), "默认造型");
    expect(changeCastSpy).toHaveBeenCalledWith({ action: "add", characterId: uuid(302), outfitId: uuid(402) });
    const uploadDialog = castHost.querySelector<HTMLDialogElement>('dialog[aria-label="上传角色卡"]')!;
    expect(uploadDialog.querySelector<HTMLSelectElement>('select[name="key"]')?.value).toBe("character_sheet");
    const files = new DataTransfer();
    files.items.add(new File(["fixture"], "card.png", { type: "image/png" }));
    uploadDialog.querySelector<HTMLInputElement>('input[name="file"]')!.files = files.files;
    await act(async () => { uploadDialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(upload).toHaveBeenCalledWith(uuid(302), { kind: "slot", key: "character_sheet", outfitId: uuid(402) }, expect.any(File),
      expect.any(AbortSignal));
    expect(changeCastSpy).toHaveBeenCalledTimes(1);
    const uploadResult = castHost.querySelector(".comic-cast-card .comic-generation-status-list li")!;
    expect(uploadResult.textContent).toContain("已上传");
    const useUpload = [...uploadResult.querySelectorAll("button")].find(item => item.textContent === "选用")!;
    expect(useUpload.disabled).toBe(false);
    await act(async () => { useUpload.click(); });
    expect(changeCastSpy).toHaveBeenLastCalledWith({ action: "sync", characterId: uuid(302) });

    // 3. Step 3: DramaHub "AI 生成剧本" opens dialog with episodeCount & notes and populates script
    act(() => root?.unmount());
    document.body.replaceChildren();
    const scriptHubHost = await mount(createElement(DramaHub, {
      view,
      busy: false,
      initialTab: "script",
      onUpdated: vi.fn(),
      onReload: vi.fn(async () => {}),
      onEditDrama: vi.fn(),
      onAddEpisode: vi.fn(),
      onOpenEpisode: vi.fn(),
      onDeriveEpisode: vi.fn(async () => true),
      onChangeEpisode: vi.fn(async () => true),
      onOpenHistory: vi.fn(),
      onOpenCharacters: vi.fn(),
    }), "zh");
    const aiScriptBtn = Array.from(scriptHubHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("AI 生成剧本"));
    expect(aiScriptBtn).toBeTruthy();
    act(() => { aiScriptBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const epCountInput = scriptHubHost.querySelector('input[name="episodeCount"]') as HTMLInputElement | null;
    const notesInput = scriptHubHost.querySelector('textarea[name="notes"]') as HTMLTextAreaElement | null;
    expect(epCountInput).toBeTruthy();
    expect(notesInput).toBeTruthy();
    if (epCountInput) epCountInput.value = "8";
    if (notesInput) notesInput.value = "每集结尾加悬念";
    const genForm = scriptHubHost.querySelector("dialog form") as HTMLFormElement | null;
    await act(async () => {
      genForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(genScriptSpy).toHaveBeenCalledWith(dramaId, {
      episodeCount: 8,
      notes: "每集结尾加悬念",
      outline: "女孩失恋后来到深夜便利店。",
      language: "zh",
    }, expect.any(AbortSignal));
    const scriptArea = scriptHubHost.querySelector('textarea[aria-label="全剧剧本"]') as HTMLTextAreaElement | null;
    expect(scriptArea?.value).toContain("【第 1 集：风铃】");

    // 4. Step 4: ComicImageGeneration renders jump button beside "生成中" and focuses generation results below
    act(() => root?.unmount());
    document.body.replaceChildren();
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({ takes: [], approvedTakeId: null, approvedMediaId: null, selectionRevision: 1 });
    const selectClip = vi.fn();
    const clipA: ComicDramaClip = {
      id: uuid(501),
      revision: 1,
      selectionRevision: 1,
      ordinal: 1,
      draft: {
        schemaVersion: 1, durationMs: 5000, scene: "便利店内",
        shots: [{ id: uuid(601), framingKey: "medium", movementKey: "fixed", description: "镜1", durationShare: 100 }],
        lines: [],
      },
      progress: {
        keyframeState: "ready", keyframeMediaId: uuid(701), keyframeApproved: true, keyframeStale: false,
        videoState: "running", videoTakeCount: 1, adoptedVideoTakeId: null, adoptedVideoVersion: null,
        adoptedVideoMediaId: null, adoptedStale: false, castSnapshotStale: false,
      },
    };
    const genHost = await mount(createElement(ComicImageGeneration, {
      detail: {
        series: {
          id: uuid(11), dramaId, parentId: null, title: "第一集", logline: "", seriesGroup: "雨夜便利店",
          episodeNo: 1, styleKey: "thick_painting", aspectRatio: "9:16", videoModel: "doubao-seedance-2-0",
          revision: 1, archivedAt: null,
        },
        clips: [clipA],
        script: null,
        cast: [],
      },
      selected: clipA.id,
      select: selectClip,
      getSaved: async () => null,
      disabled: false,
      initialMode: "from_keyframe",
      choose: vi.fn(),
      editClip: vi.fn(),
    }), "zh");

    expect(genHost.textContent).toContain("当前有 1 个分镜正在生成中，请稍候查看进度。");
    const jumpBtn = genHost.querySelector(".comic-jump-task-btn") as HTMLButtonElement | null;
    expect(jumpBtn).toBeTruthy();
    const resultsEl = genHost.querySelector(".comic-generation-results") as HTMLDivElement | null;
    const scrollMock = vi.fn();
    const focusMock = vi.fn();
    if (resultsEl) {
      resultsEl.scrollIntoView = scrollMock;
      resultsEl.focus = focusMock;
    }
    act(() => { jumpBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
    });
    expect(scrollMock).toHaveBeenCalled();
    expect(focusMock).toHaveBeenCalled();
  });

  it("auto-fills SeriesDialog and DramaHub Step 4 from generated multi-episode master script", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({
      preferences: { defaultVideoModel: "doubao-seedance-2-0", defaultImageModel: null },
      stylePresets: [],
    });
    vi.spyOn(comicDramaApi, "listDramas").mockResolvedValue({ dramas: [], nextCursor: null });

    const dramaId = uuid(101);
    const masterScript = [
      "【第 1 集：雨夜里的过期快乐】",
      "【00:00-00:06 | 写字楼·深夜】",
      "冷白灯下，丽丽独自敲键盘。",
      "",
      "【第 2 集：热咖啡】",
      "【00:00-00:08 | 便利店收银台】",
      "小田递出一杯热拿铁。",
    ].join("\n");

    const onAddEpisode = vi.fn();
    const hubView: ComicDramaView = {
      drama: {
        id: dramaId,
        title: "雨夜便利店",
        synopsis: "都市短剧",
        outline: "全剧共 2 集。",
        scriptContent: masterScript,
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        revision: 2,
        archivedAt: null,
      },
      episodes: [makeEpisodes(dramaId)[0]!],
      cast: [],
    };

    const hubHost = await mount(createElement(DramaHub, {
      view: hubView,
      busy: false,
      initialTab: "episodes",
      onUpdated: vi.fn(),
      onReload: vi.fn(async () => {}),
      onEditDrama: vi.fn(),
      onAddEpisode,
      onOpenEpisode: vi.fn(),
      onDeriveEpisode: vi.fn(async () => true),
      onChangeEpisode: vi.fn(async () => true),
      onOpenHistory: vi.fn(),
      onOpenCharacters: vi.fn(),
    }), "zh");

    expect(hubHost.textContent).toContain("识别 2 集");
    expect(hubHost.textContent).toContain("已从全剧剧本识别 1 集待创建分集");
    expect(hubHost.textContent).toContain("热咖啡");
    expect(hubHost.textContent).toContain("带入本集内容并创建");

    const prefillBtn = Array.from(hubHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("带入本集内容并创建"));
    act(() => { prefillBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onAddEpisode).toHaveBeenCalledWith({ episodeNo: 2, scriptContent: masterScript });

    act(() => root?.unmount());
    document.body.replaceChildren();

    const save = vi.fn(async () => true);
    const dlgHost = await mount(createElement(SeriesDialog, {
      presetDrama: {
        id: dramaId,
        title: "雨夜便利店",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        nextEpisodeNo: 1,
        castCount: 2,
        episodes: [],
        scriptContent: masterScript,
      },
      models: [{ id: "doubao-seedance-2-0", name: "Seedance 2.0" }],
      close: vi.fn(),
      save,
      error: null,
    }), "zh");

    const titleInput = dlgHost.querySelector('input[name="title"]') as HTMLInputElement;
    const epNoInput = dlgHost.querySelector('input[name="episodeNo"]') as HTMLInputElement;
    const scriptArea = dlgHost.querySelector('textarea[name="initialScript"]') as HTMLTextAreaElement;
    expect(titleInput.value).toBe("雨夜里的过期快乐");
    expect(scriptArea.value).toContain("【第 1 集：雨夜里的过期快乐】");
    expect(scriptArea.value).not.toContain("【第 2 集：热咖啡】");
    expect(dlgHost.textContent).toContain("已从全剧剧本自动带入第 1 集内容，可直接修改");

    // Switch episodeNo to 2 while untouched -> auto-switches to Episode 2 title & script
    const setInputValue = (el: HTMLInputElement | HTMLTextAreaElement, next: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(el, next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(async () => {
      setInputValue(epNoInput, "2");
      await Promise.resolve();
    });
    expect(titleInput.value).toBe("热咖啡");
    expect(scriptArea.value).toContain("【第 2 集：热咖啡】");
    expect(scriptArea.value).not.toContain("【第 1 集：雨夜里的过期快乐】");

    // User modifies script manually -> switching episodeNo back to 1 preserves edit and shows restore button
    await act(async () => {
      setInputValue(scriptArea, "用户自定义修改的第 2 集剧本");
      await Promise.resolve();
    });
    expect(dlgHost.textContent).toContain("恢复第 2 集原文");

    await act(async () => {
      setInputValue(epNoInput, "1");
      await Promise.resolve();
    });
    expect(scriptArea.value).toBe("用户自定义修改的第 2 集剧本");

    // Clearing script submits explicit empty string initialScript: ""
    await act(async () => {
      setInputValue(scriptArea, "");
      await Promise.resolve();
    });
    const form = dlgHost.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ episodeNo: 1, initialScript: "" }),
      undefined,
    );

    // Verify English rendering
    act(() => root?.unmount());
    document.body.replaceChildren();
    const enHost = await mount(createElement(DramaHub, {
      view: hubView,
      busy: false,
      initialTab: "episodes",
      onUpdated: vi.fn(),
      onReload: vi.fn(async () => {}),
      onEditDrama: vi.fn(),
      onAddEpisode: vi.fn(),
      onOpenEpisode: vi.fn(),
      onDeriveEpisode: vi.fn(async () => true),
      onChangeEpisode: vi.fn(async () => true),
      onOpenHistory: vi.fn(),
      onOpenCharacters: vi.fn(),
    }), "en");
    expect(enHost.textContent).toContain("1 pending episode(s) detected from drama script");
    expect(enHost.textContent).toContain("Pre-fill & create episode");
  });

  it("renders Storyboard AI generation CTAs for empty clips, blank clips, and inline proposal preview", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    const dramaId = uuid(1);
    const series: ComicDramaSeries = {
      id: uuid(11),
      dramaId,
      parentId: null,
      title: "雨夜里的过期快乐",
      logline: "",
      seriesGroup: "雨夜便利店",
      episodeNo: 1,
      styleKey: "thick_painting",
      aspectRatio: "9:16",
      videoModel: "doubao-seedance-2-5",
      revision: 1,
      archivedAt: null,
    };
    const onGenerateFromScript = vi.fn();
    const emptyHost = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [],
      cast: [],
      drafts: {},
      disabled: false,
      locked: false,
      selected: null,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
      hasScript: true,
      scriptCharCount: 240,
      onGenerateFromScript,
    }), "zh");
    expect(emptyHost.textContent).toContain("从本集剧本一键生成分镜");
    const emptyAiBtn = Array.from(emptyHost.querySelectorAll("button")).find(
      btn => btn.textContent?.includes("AI 从本集剧本生成分镜"),
    );
    act(() => { emptyAiBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onGenerateFromScript).toHaveBeenCalledTimes(1);

    act(() => root?.unmount());
    document.body.replaceChildren();

    const blankClip: ComicDramaClip = {
      id: uuid(301),
      revision: 1,
      selectionRevision: 1,
      ordinal: 1,
      draft: { schemaVersion: 1, durationMs: 6000, scene: "", shots: [], lines: [] },
    };
    const blankHost = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [blankClip],
      cast: [],
      drafts: { [blankClip.id]: { draft: blankClip.draft } },
      disabled: false,
      locked: false,
      selected: blankClip.id,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
      hasScript: true,
      scriptCharCount: 240,
      onGenerateFromScript,
    }), "zh");
    expect(blankHost.textContent).toContain("检测到本集已有剧本与选角，当前分镜尚未填写");
    const blankAiBtn = Array.from(blankHost.querySelectorAll("button")).find(
      btn => btn.textContent?.includes("AI 一键带入剧本生成分镜"),
    );
    act(() => { blankAiBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onGenerateFromScript).toHaveBeenCalledTimes(2);

    act(() => root?.unmount());
    document.body.replaceChildren();

    const filledClip: ComicDramaClip = {
      ...blankClip,
      draft: {
        schemaVersion: 1,
        durationMs: 5000,
        scene: "已有分镜",
        shots: [{ id: uuid(302), framingKey: "medium", movementKey: "fixed", description: "原镜头", durationShare: 100 }],
        lines: [],
      },
    };
    const previewProposal: ComicDirectorProposal = {
      id: uuid(401),
      conversationId: uuid(402),
      baseRevision: 1,
      createdAt: "2026-11-26T00:00:00.000Z",
      input: { requestId: uuid(403), expectedRevision: 1, mode: "paste", language: "zh", text: "剧本", action: "breakdown" },
      original: "剧本",
      status: "ready",
      appliedRevision: null,
      proposal: {
        script: "",
        roles: [],
        clips: [{
          schemaVersion: 1,
          durationMs: 6000,
          scene: "写字楼深夜",
          shots: [{ id: uuid(404), framingKey: "close_up", movementKey: "push", description: "丽丽敲键盘", durationShare: 100 }],
          lines: [{ id: uuid(405), speaker: "丽丽", text: "方案又被驳回了。", emotionKey: "sad", speed: 1 }],
        }],
      },
    };
    const onApplyBreakdownPreview = vi.fn();
    const onDismissBreakdownPreview = vi.fn();
    const previewHost = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [filledClip],
      cast: [],
      drafts: { [filledClip.id]: { draft: filledClip.draft } },
      disabled: false,
      locked: false,
      selected: filledClip.id,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
      hasScript: true,
      breakdownProposal: previewProposal,
      onGenerateFromScript,
      onApplyBreakdownPreview,
      onDismissBreakdownPreview,
    }), "zh");
    expect(previewHost.textContent).toContain("写字楼深夜");
    const replaceBtn = Array.from(previewHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("替换现有分镜"));
    const dismissBtn = Array.from(previewHost.querySelectorAll("button")).find(btn => btn.textContent?.includes("放弃"));
    act(() => { replaceBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onApplyBreakdownPreview).toHaveBeenCalledWith("replace");
    act(() => { dismissBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onDismissBreakdownPreview).toHaveBeenCalledTimes(1);

    act(() => root?.unmount());
    document.body.replaceChildren();
    const enHost = await mount(createElement(Storyboard, {
      dramaTitle: "Rainy Night Store",
      series,
      clips: [],
      cast: [],
      drafts: {},
      disabled: false,
      locked: false,
      selected: null,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
      hasScript: true,
      scriptCharCount: 240,
      onGenerateFromScript,
    }), "en");
    expect(enHost.textContent).toContain("Generate storyboard from episode script");
    expect(enHost.textContent).toContain("AI Generate from Episode Script");
  });

  it("shows Storyboard issue popover on hover in zh and en and dismisses on Escape", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    const dramaId = uuid(1);
    const series: ComicDramaSeries = {
      id: uuid(11),
      dramaId,
      parentId: null,
      title: "第一夜",
      logline: "",
      seriesGroup: "雨夜便利店",
      episodeNo: 1,
      styleKey: "thick_painting",
      aspectRatio: "9:16",
      videoModel: "doubao-seedance-2-5",
      revision: 1,
      archivedAt: null,
    };
    const issueClip: ComicDramaClip = {
      id: uuid(610),
      revision: 1,
      selectionRevision: 1,
      ordinal: 1,
      draft: {
        schemaVersion: 1,
        durationMs: 4000,
        scene: "收银台",
        shots: [{ id: uuid(611), framingKey: "medium", movementKey: "fixed", description: "对峙", durationShare: 100 }],
        lines: [{ id: uuid(612), speaker: "林夏", text: "你好", emotionKey: null, speed: 1 }],
      },
    };
    const hostZh = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [issueClip],
      cast: [],
      drafts: { [issueClip.id]: { draft: issueClip.draft } },
      disabled: false,
      locked: false,
      selected: issueClip.id,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
    }), "zh");
    const modeZh = hostZh.querySelector<HTMLSelectElement>('select[aria-label="音频来源模式"]')!;
    expect(modeZh.value).toBe("audio_driven");
    expect(modeZh.options[0].value).toBe(modeZh.value);
    const triggerZh = hostZh.querySelector(".comic-pill-trigger");
    expect(triggerZh?.textContent).toBe("2 项提醒");
    act(() => { triggerZh?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const tooltipZh = document.body.querySelector('[role="tooltip"]');
    expect(tooltipZh?.textContent).toContain("分镜 1 · 2 项提醒");
    expect(tooltipZh?.textContent).toContain("林夏");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    act(() => root?.unmount());
    document.body.replaceChildren();
    const hostEn = await mount(createElement(Storyboard, {
      dramaTitle: "Rainy Night Store",
      series,
      clips: [issueClip],
      cast: [],
      drafts: { [issueClip.id]: { draft: issueClip.draft } },
      disabled: false,
      locked: false,
      selected: issueClip.id,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
    }), "en");
    expect(hostEn.querySelector<HTMLSelectElement>('select[aria-label="Audio source mode"]')?.value).toBe("audio_driven");
    const triggerEn = hostEn.querySelector(".comic-pill-trigger");
    expect(triggerEn?.textContent).toBe("2 alerts");
    act(() => { triggerEn?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const tooltipEn = document.body.querySelector('[role="tooltip"]');
    expect(tooltipEn?.textContent).toContain("Clip 1 · 2 alert(s)");
  });

  it("guides users from unconfirmed from_keyframe quotes to keyframe approval or direct references", async () => {
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({
      takes: [], approvedTakeId: null, approvedMediaId: null, selectionRevision: 1,
    });
    const previewSpy = vi.spyOn(comicGenerationApi, "preview")
      .mockResolvedValueOnce({
        confirmationId: null,
        expiresAt: null,
        items: [],
        skipped: [{ clipId: uuid(701), reason: "KEYFRAME_NOT_CONFIRMED" }],
        totalMicros: null,
        currency: "CNY",
      })
      .mockResolvedValueOnce({
        confirmationId: uuid(799),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        items: [{
          clipId: uuid(701), modelId: "doubao-seedance-2-5", unit: "second", quantity: 5, amountMicros: 500_001,
          referenceVersions: [{ mediaId: uuid(704), kind: "appearance", characterName: "丽丽", version: 2 }],
        }],
        skipped: [],
        totalMicros: 500_001,
        currency: "CNY",
      });

    const clipNoFrame: ComicDramaClip = {
      id: uuid(701),
      revision: 1,
      selectionRevision: 1,
      ordinal: 1,
      draft: {
        schemaVersion: 1,
        durationMs: 5000,
        scene: "暴雨便利店",
        shots: [{ id: uuid(702), framingKey: "medium", movementKey: "fixed", description: "推进", durationShare: 100 }],
        lines: [],
      },
      progress: {
        keyframeState: "none", keyframeMediaId: null, keyframeApproved: false, keyframeCandidateAvailable: false,
        keyframeStale: false, videoState: "none", videoTakeCount: 0, adoptedVideoTakeId: null,
        adoptedVideoVersion: null, adoptedVideoMediaId: null, adoptedStale: false, castSnapshotStale: false,
      },
    };
    const clipReadyCandidate: ComicDramaClip = {
      ...clipNoFrame,
      id: uuid(703),
      ordinal: 2,
      draft: { ...clipNoFrame.draft, scene: "门铃响起" },
      progress: {
        ...clipNoFrame.progress!,
        keyframeState: "ready",
        keyframeCandidateAvailable: true,
      },
    };
    const detail = {
      series: {
        id: uuid(11), dramaId: uuid(1), parentId: null, title: "第一集", logline: "", seriesGroup: "雨夜便利店",
        episodeNo: 1, styleKey: "thick_painting", aspectRatio: "9:16" as const, videoModel: "doubao-seedance-2-5",
        revision: 1, archivedAt: null,
      },
      clips: [clipNoFrame, clipReadyCandidate],
      script: null,
      cast: [],
    };
    const selectMock = vi.fn();
    const host = await mount(createElement(ComicImageGeneration, {
      detail,
      selected: clipNoFrame.id,
      select: selectMock,
      getSaved: async () => detail,
      disabled: false,
      initialMode: "from_keyframe",
      choose: vi.fn(),
      editClip: vi.fn(),
    }), "zh");

    expect(host.textContent).toContain("未生成首帧");
    expect(host.textContent).toContain("待确认首帧");
    expect(host.textContent).toContain("当前分镜尚未生成并确认首帧，暂无法按首帧预估费用或提交生成。");

    const previewBtn = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent === "预览视频费用");
    await act(async () => {
      previewBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const dialog = host.querySelector("dialog");
    expect(dialog?.textContent).toContain("请先确认当前分镜的首帧");
    expect(dialog?.textContent).toContain("所选分镜均尚未确认首帧，暂无法预估费用或提交生成");
    const approveFrameBtn = Array.from(dialog?.querySelectorAll("button") ?? []).find(btn => btn.textContent === "去确认首帧");
    const switchRefBtn = Array.from(dialog?.querySelectorAll("button") ?? []).find(btn => btn.textContent === "改用直接参考生成");
    expect(approveFrameBtn).toBeTruthy();
    expect(switchRefBtn).toBeTruthy();

    await act(async () => {
      switchRefBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(previewSpy).toHaveBeenCalledTimes(2);
    expect(previewSpy.mock.calls[1]?.[1]).toMatchObject({ mode: "references" });
    expect(host.querySelector("dialog")?.textContent).toContain("doubao-seedance-2-5");
    expect(host.querySelector("dialog")?.textContent).toContain("丽丽 角色定妆照 V2");
    expect(host.querySelector(".comic-quote-amount")?.textContent).toBe("50.01 积分");
    expect(host.querySelector(".comic-quote-total")?.lastElementChild?.textContent).toBe("50.01 积分");
  });

  it("renders dollar-based generation quotes as credits in English", async () => {
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
    const host = await mount(createElement(ComicUsdRateContext, { value: 7 }, createElement(GenerationQuoteDialog, {
      quote: {
        confirmationId: uuid(799), expiresAt: null, skipped: [], currency: "USD", totalMicros: 4_501,
        items: [{ clipId: uuid(701), modelId: "fixture-image", unit: "image", quantity: 1, amountMicros: 4_501 }],
      },
      label: () => "Clip 1", close: vi.fn(), confirm: vi.fn(), submitted: vi.fn(),
    })), "en");

    expect(host.querySelector(".comic-quote-amount")?.textContent).toBe("3.16 credits");
    expect(host.querySelector(".comic-quote-total")?.lastElementChild?.textContent).toBe("3.16 credits");
  });

  it("renders budget unit prices and mixed-currency charges in credits", async () => {
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
    const settled = [{ currency: "CNY", amountMicros: 5_004 }, { currency: "USD", amountMicros: 8_000 }] as const;
    const quoted = { currency: "CNY", amountMicros: 5_801 } as const;
    vi.spyOn(comicGenerationApi, "episodeBudget").mockResolvedValue({
      revision: 1, knownPoints: 2.0001, unverifiedCount: 1,
      items: [
        { kind: "video", modelId: "fixture-video", quantity: 2, estimatedPoints: 2.0001 },
        { kind: "speech", modelId: "fixture-tts", quantity: 3, estimatedPoints: null },
      ],
      costs: { settled: [...settled], settledTakeCount: 2, quotedUnbilled: [quoted], unbilledReadyCount: 1, pendingReconcileCount: 0 },
      estimatedMonetaryTotals: [...settled, quoted],
    });
    const detail = { series: { id: uuid(106), revision: 1 }, clips: [] } as unknown as ComicDramaDetail;
    const host = await mount(createElement(ComicUsdRateContext, { value: 7.1 },
      createElement(ComicEpisodeBudgetDialog, { detail, close: vi.fn() })), "zh");

    expect(host.textContent).toContain("1.01 积分/秒");
    expect(host.textContent).toContain("按网关账单计费");
    expect(host.querySelector(".comic-quote-total")?.lastElementChild?.textContent).toBe("约 2.01 积分");
    expect(host.textContent).toContain("已花费 6.19 积分");
    expect(host.textContent).toContain("未出账估算 0.59 积分");
    expect(host.textContent).toContain("已花费与未出账小计 6.77 积分");
  });

  it("opens model settings from a rejected video, warns about style, and saves only the episode model", async () => {
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
    const seriesId = uuid(750);
    const clipId = uuid(751);
    const currentModel = "doubao-seedance-2-5";
    const nextModel = "doubao-seedance-2-0";
    const detail: ComicDramaDetail = {
      series: {
        id: seriesId, dramaId: uuid(752), parentId: null, title: "第一集", logline: "", seriesGroup: "多多小侦探",
        episodeNo: 1, styleKey: "thick_painting", aspectRatio: "9:16", videoModel: currentModel, revision: 1, archivedAt: null,
      },
      clips: [{
        id: clipId, ordinal: 1, revision: 1, selectionRevision: 1,
        draft: { schemaVersion: 1, durationMs: 5000, scene: "", shots: [], lines: [] },
      }],
      script: null,
      cast: [],
    };
    const get = vi.spyOn(comicDramaApi, "get").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 0 });
    vi.spyOn(comicDramaApi, "listDramas").mockResolvedValue({ dramas: [], nextCursor: null });
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({ takes: [], approvedTakeId: null, approvedMediaId: null, selectionRevision: 1 });
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([{
      id: uuid(753), targetId: clipId, requestId: uuid(754), state: "failed", clipRevision: 1, clipSelectionRevision: 1,
      characterTarget: null, mediaId: null, error: "VIDEO_GENERATION_REJECTED", mode: "references", progress: 0,
      cancelRequested: false, canRecover: false, creditCheck: null, version: 1, adopted: false, modelId: currentModel,
      durationMs: 5000, createdAt: "2026-11-30T08:54:19.000Z", completedAt: null, seriesId, seriesTitle: detail.series.title,
      ordinal: 1, scene: "", posterMediaId: null,
    }]);
    const update = vi.spyOn(comicDramaApi, "update").mockImplementation(async () => {
      const series = { ...detail.series, videoModel: nextModel, revision: 2 };
      get.mockResolvedValue({ ...detail, series });
      return series;
    });
    const preview = vi.spyOn(comicGenerationApi, "preview");
    const host = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(755), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId, active: true, models: [{ id: currentModel }, { id: nextModel }],
      navigate: vi.fn(), replacePath: vi.fn(), onOpenAssistant: vi.fn(), onOpenDigitalEmployee: vi.fn(), onLogout: vi.fn(),
    }));
    const clickButton = async (scope: ParentNode, label: string) => {
      const button = [...scope.querySelectorAll("button")].find(entry => entry.textContent?.trim() === label);
      expect(button).toBeTruthy();
      await act(async () => { button!.click(); });
    };
    await clickButton(host.querySelector(".comic-steps")!, "5生成");
    await clickButton(host, "制作视频");
    await clickButton(host.querySelector(".comic-video-card")!, "更换视频模型");
    const dialog = host.querySelector("dialog")!;
    expect(dialog.textContent).toContain("更换本集视频模型");
    expect(dialog.textContent).toContain("更换视频模型后，画面风格可能不连贯。");
    const model = dialog.querySelector<HTMLSelectElement>('select[name="videoModel"]')!;
    await act(async () => {
      model.value = nextModel;
      model.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await clickButton(dialog, "保存");
    expect(update).toHaveBeenCalledWith(seriesId, expect.objectContaining({ videoModel: nextModel }), 1);
    expect(host.querySelector(".comic-model-trigger")?.textContent).toContain("Seedance 2.0");
    expect(host.querySelector(".comic-video-card")?.textContent).not.toContain("更换视频模型");
    expect(preview).not.toHaveBeenCalled();

    act(() => root?.unmount());
    document.body.replaceChildren();
    const english = await mount(createElement(SeriesDialog, {
      series: detail.series, models: [{ id: currentModel }], focusVideoModel: true, close: vi.fn(),
      save: vi.fn(async () => true), error: null,
    }), "en");
    expect(english.textContent).toContain("Changing the video model may make the visual style inconsistent across shots.");
    expect(english.textContent).toContain("No other video models are available to this account.");
    expect(english.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  });

  it("saves the current clip's audio mode before opening video and scopes the first-frame warning to that clip", async () => {
    const seriesId = uuid(760);
    const [firstId, secondId] = [uuid(761), uuid(762)];
    const detail: ComicDramaDetail = {
      series: {
        id: seriesId, dramaId: uuid(763), parentId: null, title: "第一集", logline: "", seriesGroup: null, episodeNo: 1,
        styleKey: "thick_painting", aspectRatio: "9:16", videoModel: "doubao-seedance-2-0", revision: 1, archivedAt: null,
      },
      clips: [firstId, secondId].map((id, index) => ({
        id, ordinal: index + 1, revision: 1, selectionRevision: 1,
        draft: {
          schemaVersion: 1, durationMs: 5000, scene: "门外", shots: [], lines: [],
          videoInputs: { audioMode: "audio_driven", references: [] },
        },
      })),
      script: null, cast: [],
    };
    vi.spyOn(comicDramaApi, "get").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 0 });
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);
    const save = vi.spyOn(comicDramaApi, "saveClip").mockImplementation(async (_id, _clipId, draft) => ({
      clip: { ...detail.clips[0], draft, revision: 2 }, seriesRevision: 2,
    }));
    const preview = vi.spyOn(comicGenerationApi, "preview").mockResolvedValue({
      confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
    });
    const host = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(764), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId, active: true, models: [],
      navigate: vi.fn(), replacePath: vi.fn(), onOpenAssistant: vi.fn(), onOpenDigitalEmployee: vi.fn(), onLogout: vi.fn(),
    }));
    const click = async (selector: string, text: string) => {
      const button = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(entry => entry.textContent === text)!;
      await act(async () => { button.click(); });
    };
    const choose = async (label: string, value: string) => {
      const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
      await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    const warning = () => host.querySelector('.comic-generation-picker [role="note"]');

    await click(".comic-drawer-tabs button", "成片详情");
    await choose("音频来源模式", "native_audio");
    await click(".comic-clip-inspector button", "生成视频");
    expect(save).toHaveBeenCalledWith(seriesId, firstId, expect.objectContaining({
      videoInputs: { audioMode: "native_audio", references: [] },
    }), 1);
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="视频生成方式"]')?.value).toBe("from_keyframe");
    expect(warning()).toBeNull();
    await click(".comic-generation-results button", "预览视频费用");
    expect(preview).toHaveBeenCalledWith({ resource: "series", id: seriesId }, {
      mode: "from_keyframe", expectedSeriesRevision: 2, targets: [{ clipId: firstId, expectedRevision: 2 }],
    });
    await click("dialog button", "取消");
    await choose("当前分镜", secondId);
    expect(warning()?.textContent).toContain("当前分镜开启了音频驱动口型");
    await click(".comic-generation-picker [role=note] button", "改用直接参考生成");
    expect(warning()).toBeNull();
  });

  it("refreshes non-selected video badges and episode counts as each video finishes", async () => {
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.useFakeTimers();
    try {
      const seriesId = uuid(11);
      const makeDetail = (completed: number): ComicDramaDetail => ({
        series: {
          id: seriesId, dramaId: uuid(1), parentId: null, title: "第一集", logline: "", seriesGroup: "雨夜便利店",
          episodeNo: 1, styleKey: "thick_painting", aspectRatio: "9:16", videoModel: "doubao-seedance-2-0",
          revision: 1, archivedAt: null,
        },
        clips: [1, 2, 3].map(ordinal => ({
          id: uuid(500 + ordinal), ordinal, revision: 1, selectionRevision: 1,
          draft: { schemaVersion: 1, durationMs: 5000, scene: "", shots: [], lines: [] },
          progress: {
            keyframeState: "none", keyframeMediaId: null, keyframeApproved: false, keyframeStale: false,
            videoState: ordinal <= completed ? "ready" : "running", videoTakeCount: 1, adoptedVideoTakeId: null,
            adoptedVideoVersion: null, adoptedVideoMediaId: null, adoptedStale: false, castSnapshotStale: false,
          },
        })),
        script: null,
        cast: [],
        summary: {
          seriesId, title: "第一集", archived: false, clipCount: 3, completedCount: completed, generatingCount: 3 - completed,
          totalDurationMs: 15_000, estimatedMicros: null, estimatedUnverifiedCount: 0, spentMicros: 0, spentUnverifiedCount: 0, currency: "CNY",
          costs: {
            settled: [], settledTakeCount: 0, quotedUnbilled: [], unbilledReadyCount: 0, pendingReconcileCount: 0,
            remainingEstimate: { currency: "CNY", amountMicros: null, unverifiedCount: 0 },
          },
        },
      });
      const initial = makeDetail(1);
      const get = vi.spyOn(comicDramaApi, "get").mockResolvedValue(initial);
      vi.spyOn(comicDramaApi, "open").mockResolvedValue(initial);
      vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: initial.summary! });
      vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 0 });
      vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
      vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
      vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
      vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
      vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({ takes: [], approvedTakeId: null, approvedMediaId: null, selectionRevision: 1 });
      const take = {
        id: uuid(810), targetId: uuid(501), requestId: uuid(812), mediaId: uuid(813), posterMediaId: null,
        characterTarget: null, mode: "references" as const, progress: 100, cancelRequested: false,
        canRecover: false, creditCheck: null, clipRevision: 1, createdAt: "2026-11-30T10:00:00.000Z",
        state: "ready" as const, error: null, version: 1, adopted: false, modelId: "doubao-seedance-2-0",
        durationMs: 5000, completedAt: "2026-11-30T10:02:00.000Z", seriesId, seriesTitle: "第一集",
        ordinal: 1, scene: "门外", clipSelectionRevision: 1,
      };
      const history = vi.spyOn(comicGenerationApi, "videoHistory").mockResolvedValue({ entries: [take], nextCursor: null });
      vi.spyOn(comicLibraryApi, "links").mockImplementation(async id => ({ url: "/test/" + id, thumbnailUrl: null }));
      const preview = vi.spyOn(comicGenerationApi, "preview");
      const videos = vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);
      const host = await mount(createElement(ComicDramaWorkspace, {
        user: { id: uuid(777), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
        pathname: "/comic-drama/series/" + seriesId, active: true, models: [],
        navigate: vi.fn(), replacePath: vi.fn(), onOpenAssistant: vi.fn(), onOpenDigitalEmployee: vi.fn(), onLogout: vi.fn(),
      }));
      const stage = Array.from(host.querySelectorAll(".comic-steps button")).find(button => button.textContent?.includes("生成"));
      expect(stage).toBeTruthy();
      await act(async () => { (stage as HTMLButtonElement).click(); });
      const screening = host.querySelector(".comic-latest-video")!;
      expect(screening.querySelector("video")?.getAttribute("src")).toBe("/test/" + take.mediaId);
      expect(history.mock.calls[0]![0].get("seriesId")).toBe(seriesId);
      expect(host.textContent).toContain("视频版本 · 分镜 1");
      expect(host.querySelector("details.comic-batch-controls")?.hasAttribute("open")).toBe(false);
      const modes = [...host.querySelectorAll<HTMLButtonElement>(".comic-generation-modes button")];
      expect(modes.map(button => button.textContent)).toEqual(["制作视频", "制作首帧"]);
      expect(modes[0].getAttribute("aria-pressed")).toBe("true");
      expect(modes[1].getAttribute("aria-pressed")).toBe("false");
      const methods = host.querySelector<HTMLSelectElement>('select[aria-label="视频生成方式"]')!;
      expect([...methods.options].slice(0, 2).map(option => option.value)).toEqual(["references", "from_keyframe"]);
      expect(methods.value).toBe("references");

      const badges = () => Array.from(host.querySelectorAll(".comic-generation-targets .comic-pill"), badge => badge.textContent);
      const batch = () => host.querySelector(".comic-batch-banner")?.textContent;
      const episode = () => host.querySelector(".comic-episode-stats")?.textContent;
      expect(badges()).toEqual(["待采用", "生成中", "生成中"]);
      expect(videos).toHaveBeenCalledWith(seriesId, initial.clips[0]!.id, expect.any(AbortSignal));

      history.mockResolvedValue({ entries: [{ ...take, id: uuid(814), mediaId: uuid(815), targetId: uuid(502), ordinal: 2 }], nextCursor: null });
      get.mockResolvedValue(makeDetail(2));
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(badges()).toEqual(["待采用", "待采用", "生成中"]);
      expect(batch()).toContain("生成中 1");
      expect(episode()).toContain("已完成 2/3");
      expect(screening.querySelector("video")?.getAttribute("src")).toBe("/test/" + uuid(815));

      get.mockResolvedValue(makeDetail(3));
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(badges()).toEqual(["待采用", "待采用", "待采用"]);
      expect(batch()).not.toContain("生成中");
      expect(episode()).toContain("已完成 3/3");
      const requests = get.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(get).toHaveBeenCalledTimes(requests);
      expect(videos).toHaveBeenCalledTimes(1);
      await act(async () => { screening.querySelector("button")!.click(); });
      expect(host.textContent).toContain("视频版本 · 分镜 2");
      expect(preview).not.toHaveBeenCalled();
      expect(host.querySelector(".comic-quick-prompts")?.textContent).toContain("预估分镜 2 的视频费用");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops idle polling via shouldPoll, backs off on 429 Retry-After, and pauses when hidden", async () => {
    vi.useFakeTimers();
    try {
      let currentData: Array<{ state: "running" | "ready" }> = [{ state: "running" }];
      const load = vi.fn<() => Promise<Array<{ state: "running" | "ready" }>>>(async () => currentData);
      function Probe() {
        const res = useGenerationHistory(load, 5_000, 0, {
          shouldPoll: rows => rows.some(r => r.state === "running"),
        });
        return createElement("span", null, String(res.current?.length ?? 0));
      }
      await mount(createElement(Probe), "zh");
      expect(load).toHaveBeenCalledTimes(1);

      currentData = [{ state: "ready" }];
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(load).toHaveBeenCalledTimes(2);

      // Should NOT poll again once settled
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(load).toHaveBeenCalledTimes(2);

      // Verify 429 Retry-After backoff
      act(() => root?.unmount());
      document.body.replaceChildren();
      const load429 = vi.fn<() => Promise<Array<{ state: "running" | "ready" }>>>()
        .mockRejectedValueOnce(new ApiClientError("rate limited", 429, undefined, {}, 12_000))
        .mockResolvedValueOnce([{ state: "ready" }]);
      function Probe429() {
        useGenerationHistory(load429, 5_000, 0, {
          shouldPoll: rows => rows.some(r => r.state === "running"),
        });
        return null;
      }
      await mount(createElement(Probe429), "zh");
      expect(load429).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(load429).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
      expect(load429).toHaveBeenCalledTimes(2);

      // Verify hidden tab pauses polling until visible
      act(() => root?.unmount());
      document.body.replaceChildren();
      let visibility: DocumentVisibilityState = "hidden";
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
      const loadVis = vi.fn(async () => [{ state: "running" as const }]);
      function ProbeVis() {
        useGenerationHistory(loadVis, 5_000, 0, { shouldPoll: () => true });
        return null;
      }
      await mount(createElement(ProbeVis), "zh");
      expect(loadVis).toHaveBeenCalledTimes(0);
      visibility = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await Promise.resolve();
      });
      expect(loadVis).toHaveBeenCalledTimes(1);
      delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows selecting 1-3 keyframes per clip and generating 1 extra keyframe from history", async () => {
    const clipId = uuid(301);
    const seriesId = uuid(300);
    const detail: ComicDramaDetail = {
      series: {
        id: seriesId, dramaId: uuid(99), title: "第一夜", parentId: null, logline: "", seriesGroup: null, episodeNo: 1,
        styleKey: "thick_painting", videoModel: "doubao-seedance-2-5", aspectRatio: "9:16", revision: 1, archivedAt: null,
      },
      clips: [{
        id: clipId, ordinal: 1, revision: 2, selectionRevision: 1,
        draft: {
          schemaVersion: 1, durationMs: 8000, scene: "雨夜街口", lines: [],
          shots: [{ id: uuid(302), framingKey: "wide", movementKey: "fixed", description: "全景开场", durationShare: 100 }],
        },
        progress: {
          keyframeApproved: false, keyframeCandidateAvailable: true, keyframeMediaId: null, keyframeStale: false,
          keyframeState: "ready", videoState: "none", latestVideoState: "none",
          videoTakeCount: 0, adoptedVideoTakeId: null, adoptedVideoVersion: null,
          adoptedVideoMediaId: null, adoptedStale: false, castSnapshotStale: false,
        },
      }],
      script: null,
      cast: [],
    };
    vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({
      approvedTakeId: null,
      approvedMediaId: null,
      selectionRevision: 1,
      takes: [{
        id: uuid(303), targetId: clipId, requestId: uuid(309), characterTarget: null, state: "ready", clipRevision: 2,
        mediaId: uuid(304), error: null, mode: "keyframe", progress: 100, cancelRequested: false,
        canRecover: false, creditCheck: null, frameIndex: 1, shotIndex: 0, createdAt: "2026-11-30T10:00:00.000Z",
      }],
    });
    const preview = vi.spyOn(comicGenerationApi, "preview").mockResolvedValue({
      confirmationId: null, expiresAt: null, items: [], skipped: [], totalMicros: null, currency: "CNY",
    });

    const host = await mount(createElement(ComicImageGeneration, {
      detail,
      selected: clipId,
      select: vi.fn(),
      getSaved: async () => detail,
      disabled: false,
      initialMode: "keyframe",
      choose: vi.fn(),
      editClip: vi.fn(),
    }), "zh");

    const previewBtn = [...host.querySelectorAll("button")].find(b => b.textContent === "预览首帧费用")!;
    const countSelector = '[role="group"][aria-label="每分镜生成张数"]';
    const countGroup = previewBtn.parentElement!.querySelector(countSelector)!;
    const [oneBtn, twoBtn, threeBtn] = countGroup.querySelectorAll("button");
    expect(oneBtn.textContent).toBe("1 张");
    expect(oneBtn.getAttribute("aria-pressed")).toBe("true");
    expect(twoBtn.textContent).toBe("2 张");
    expect(threeBtn.textContent).toBe("3 张");
    await act(async () => { twoBtn.click(); });
    expect(oneBtn.getAttribute("aria-pressed")).toBe("false");
    expect(twoBtn.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      previewBtn.click();
    });
    expect(preview).toHaveBeenCalledWith(
      { resource: "series", id: seriesId },
      expect.objectContaining({ mode: "keyframe", keyframeCount: 2 }),
    );
    const cancelQuote = () => [...host.querySelectorAll<HTMLButtonElement>("dialog button")].find(b => b.textContent === "取消")!.click();
    await act(async () => { cancelQuote(); });

    const batch = host.querySelector<HTMLDetailsElement>("details.comic-batch-controls")!;
    batch.open = true;
    const batchCountGroup = batch.querySelector(countSelector)!;
    expect(batchCountGroup.querySelector('[aria-pressed="true"]')?.textContent).toBe("2 张");
    await act(async () => { batchCountGroup.querySelectorAll("button")[2].click(); });
    expect(threeBtn.getAttribute("aria-pressed")).toBe("true");
    const batchPreview = [...batch.querySelectorAll("button")].find(b => b.textContent === "预览待处理费用（1）")!;
    await act(async () => { batchPreview.click(); });
    expect(preview).toHaveBeenLastCalledWith(
      { resource: "series", id: seriesId },
      expect.objectContaining({ mode: "keyframe", keyframeCount: 3 }),
    );
    await act(async () => { cancelQuote(); });

    const extraBtn = [...host.querySelectorAll("button")].find(b => b.textContent === "再生成 1 张")!;
    expect(extraBtn).toBeTruthy();
    await act(async () => {
      extraBtn.click();
      await Promise.resolve();
    });
    expect(preview).toHaveBeenLastCalledWith(
      { resource: "series", id: seriesId },
      { mode: "keyframe", expectedSeriesRevision: 1, targets: [{ clipId, expectedRevision: 2, shotIndex: 1 }] },
    );
  });

  it("renders cleaner VideoTakeCard footer, archive action, and Archived tab with restore and delete in ComicVideoHistory", async () => {
    const activeTake = {
      id: uuid(401), targetId: uuid(402), requestId: uuid(403), mediaId: uuid(404), posterMediaId: null,
      characterTarget: null, mode: "from_keyframe" as const, progress: 100, cancelRequested: false,
      canRecover: false, creditCheck: null, clipRevision: 1, createdAt: "2026-11-30T10:00:00.000Z",
      archivedAt: null, state: "ready" as const, error: null, version: 2, adopted: true,
      modelId: "doubao-seedance-2-5", durationMs: 7040, completedAt: "2026-11-30T10:02:00.000Z",
      seriesId: uuid(405), seriesTitle: "第一集", ordinal: 1, scene: "街角", clipSelectionRevision: 1,
    };
    const archivedTake = { ...activeTake, id: uuid(406), version: 1, adopted: false, archivedAt: "2026-11-30T12:00:00.000Z" };
    const blockedTake = { ...archivedTake, id: uuid(407), version: 3 };
    const removableTake = { ...archivedTake, id: uuid(408), version: 4 };
    let archivedTakes = [archivedTake, blockedTake, removableTake];

    const historySpy = vi.spyOn(comicGenerationApi, "videoHistory").mockImplementation(async params => {
      const isArchived = params?.get("archived") === "true";
      return { entries: isArchived ? archivedTakes : [activeTake], nextCursor: null };
    });
    vi.spyOn(comicLibraryApi, "characters").mockResolvedValue({
      entries: [], page: 1, pageSize: 20, total: 0, totalPages: 0,
    } as never);
    const archiveSpy = vi.spyOn(comicGenerationApi, "archiveVideoTake").mockResolvedValue({ ...activeTake, adopted: false, archivedAt: "2026-11-30T12:00:00.000Z" });
    const restoreSpy = vi.spyOn(comicGenerationApi, "restoreVideoTake").mockResolvedValue({ ...archivedTake, archivedAt: null });
    const deleteSpy = vi.spyOn(comicGenerationApi, "deleteVideoTake").mockImplementation(async id => {
      if (id === blockedTake.id) throw new ApiClientError("in use", 409, "TAKE_IN_USE");
      archivedTakes = archivedTakes.filter(take => take.id !== id);
      return { ok: true };
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

    const cardHost = await mount(createElement(VideoTakeCard, {
      take: activeTake,
      refresh: vi.fn(),
      choose: vi.fn(),
      togglePreview: vi.fn(),
    }), "zh");
    expect(cardHost.textContent).toContain("分镜 1 · 版本 2 · 已采用");
    expect(cardHost.textContent).toContain("视频已入库");
    expect(cardHost.querySelector(".comic-video-card-footer")).toBeTruthy();
    const archiveBtn = [...cardHost.querySelectorAll("button")].find(b => b.textContent === "归档")!;
    expect(archiveBtn).toBeTruthy();
    await act(async () => {
      archiveBtn.click();
      await Promise.resolve();
    });
    expect(archiveSpy).toHaveBeenCalledWith(activeTake.id);

    act(() => root?.unmount());
    document.body.replaceChildren();

    const histHost = await mount(createElement(ComicVideoHistory, {
      open: vi.fn(),
      choose: vi.fn(),
    }), "zh");
    expect(historySpy).toHaveBeenCalledWith(expect.any(URLSearchParams), expect.any(AbortSignal));
    const archivedTabBtn = [...histHost.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent === "已归档")!;
    expect(archivedTabBtn).toBeTruthy();
    await act(async () => {
      archivedTabBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(histHost.textContent).not.toContain("采用状态");
    const restoreBtn = [...histHost.querySelectorAll("button")].find(b => b.textContent === "还原")!;
    expect(restoreBtn).toBeTruthy();
    await act(async () => {
      restoreBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(restoreSpy).toHaveBeenCalledWith(archivedTake.id);
    const deleteBtn = [...histHost.querySelectorAll("button")].find(b => b.textContent === "永久删除")!;
    expect(deleteBtn).toBeTruthy();
    await act(async () => {
      deleteBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(deleteSpy).toHaveBeenCalledWith(archivedTake.id);

    confirm.mockClear();
    const batch = histHost.querySelector<HTMLButtonElement>("form button.comic-btn-danger")!;
    await act(async () => {
      for (const checkbox of histHost.querySelectorAll<HTMLInputElement>(".comic-archive-checkbox")) checkbox.click();
    });
    expect(batch.textContent).toBe("批量删除（2）");
    await act(async () => { batch.click(); });
    expect(confirm).toHaveBeenCalledOnce();
    expect(deleteSpy.mock.calls.map(([id]) => id)).toEqual([archivedTake.id, blockedTake.id, removableTake.id]);
    expect(histHost.querySelector('ul[role="alert"]')?.textContent).toContain("该视频正在剪辑工程或导出任务中使用");
    expect(histHost.querySelectorAll(".comic-video-card")).toHaveLength(1);
    expect(histHost.querySelector<HTMLInputElement>(".comic-archive-checkbox")?.checked).toBe(true);
    expect(batch.textContent).toBe("批量删除（1）");
  });

  it("allows per-episode style overrides in SeriesDialog while inheriting whole-drama defaults", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockResolvedValue([...comicSystemDictionary.style]);
    vi.spyOn(comicLibraryApi, "settings").mockResolvedValue({ stylePresets: [], preferences: {}, customStyles: [] });
    vi.spyOn(comicDramaApi, "listDramas").mockResolvedValue({ dramas: [], nextCursor: null });
    const save = vi.fn(async () => true);
    const host = await mount(createElement(SeriesDialog, {
      presetDrama: {
        id: uuid(70),
        title: "仙途",
        styleKey: "thick_painting",
        styleProfile: {
          mode: "composed",
          presetKey: "thick_painting",
          baseStyle: "anime_2d",
          artStyle: "chinese",
          renderingTechnique: "impasto",
          genre: "xianxia",
          colorMood: "ethereal",
        },
        styleReferenceMediaId: uuid(71),
        aspectRatio: "9:16",
        videoModel: null,
        nextEpisodeNo: 2,
        episodes: [],
      },
      models: [],
      close: vi.fn(),
      save,
      error: null,
    }), "zh");
    expect(host.textContent).toContain("国风 · 厚涂 · 修仙 · 唯美");

    const vintagePill = [...host.querySelectorAll<HTMLButtonElement>(".comic-style-pill")].find(b => b.textContent === "复古")!;
    await act(async () => {
      vintagePill.click();
      await Promise.resolve();
    });
    const titleInput = host.querySelector<HTMLInputElement>('input[name="title"]')!;
    titleInput.value = "第 2 集：往事";
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      title: "第 2 集：往事",
      styleKey: "thick_painting",
      styleReferenceMediaId: uuid(71),
      styleProfile: expect.objectContaining({
        mode: "composed",
        genre: "xianxia",
        colorMood: "vintage",
      }),
    }), undefined);
  });

  it("defaults generation page to video mode on entry and resets to video after leaving keyframe mode", async () => {
    const seriesId = uuid(880);
    const clipId = uuid(881);
    const approvedDetail: ComicDramaDetail = {
      series: {
        id: seriesId, dramaId: uuid(882), parentId: null, title: "第一集", logline: "", seriesGroup: null, episodeNo: 1,
        styleKey: "thick_painting", aspectRatio: "9:16", videoModel: "doubao-seedance-2-0", revision: 1, archivedAt: null,
      },
      clips: [{
        id: clipId, ordinal: 1, revision: 1, selectionRevision: 1,
        draft: {
          schemaVersion: 1, durationMs: 5000, scene: "夜雨", shots: [], lines: [],
          videoInputs: { audioMode: "native_audio", references: [] },
        },
        progress: {
          keyframeState: "ready", keyframeMediaId: uuid(883), keyframeApproved: true, keyframeStale: false,
          videoState: "none", videoTakeCount: 0, adoptedVideoTakeId: null, adoptedVideoVersion: null,
          adoptedVideoMediaId: null, adoptedStale: false, castSnapshotStale: false,
        },
      }],
      script: null,
      cast: [],
    };
    vi.spyOn(comicDramaApi, "get").mockResolvedValue(approvedDetail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(approvedDetail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 0 });
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "keyframes").mockResolvedValue({ takes: [], approvedTakeId: null, approvedMediaId: null, selectionRevision: 1 });
    vi.spyOn(comicGenerationApi, "videoHistory").mockResolvedValue({ entries: [], nextCursor: null });
    vi.spyOn(comicGenerationApi, "preview").mockResolvedValue({
      confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
    });

    const standalone = await mount(createElement(ComicImageGeneration, {
      detail: approvedDetail,
      selected: clipId,
      select: vi.fn(),
      getSaved: async () => approvedDetail,
      disabled: false,
      choose: vi.fn(),
      editClip: vi.fn(),
    }), "zh");
    expect(standalone.querySelector<HTMLSelectElement>('select[aria-label="视频生成方式"]')?.value).toBe("from_keyframe");

    act(() => root?.unmount());
    document.body.replaceChildren();
    const host = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(884), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId, active: true, models: [],
      navigate: vi.fn(), replacePath: vi.fn(), onOpenAssistant: vi.fn(), onOpenDigitalEmployee: vi.fn(), onLogout: vi.fn(),
    }));
    const click = async (selector: string, text: string) => {
      const btn = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(entry => entry.textContent?.includes(text))!;
      expect(btn).toBeTruthy();
      await act(async () => { btn.click(); });
    };
    await click(".comic-actions button", "首帧已完成");
    expect(host.textContent).toContain("首帧审核 · 分镜 1");
    await click(".comic-steps button", "4分镜");
    await click(".comic-steps button", "5生成");
    const modes = [...host.querySelectorAll<HTMLButtonElement>(".comic-generation-modes button")];
    expect(modes[0].getAttribute("aria-pressed")).toBe("true");
    expect(modes[1].getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("视频版本 · 分镜 1");
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="视频生成方式"]')?.value).toBe("from_keyframe");
  });

  it("renders numbered storyboard references, quick-generate bar, right-drawer asset filters, and character outfit showcase", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
    vi.spyOn(comicLibraryApi, "links").mockImplementation(async id => ({ url: `/media/${id}`, thumbnailUrl: `/thumb/${id}` }));

    const seriesId = uuid(910);
    const clipId = uuid(911);
    const actorId = uuid(912);
    const slotMediaId = uuid(913);
    const sceneMediaId = uuid(914);
    const kfMediaId = uuid(915);
    const videoMediaId = uuid(916);
    const mockImg = (id: string) => ({
      id, mime: "image/png" as const, sizeBytes: 1024, width: 1024, height: 1024, durationMs: null, hasThumbnail: true,
    });
    const detail: ComicDramaDetail = {
      series: {
        id: seriesId, dramaId: uuid(917), parentId: null, title: "第一集", logline: "", seriesGroup: "都市夜话",
        episodeNo: 1, styleKey: "thick_painting", styleReferenceMediaId: uuid(918), aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0", revision: 1, archivedAt: null,
      },
      clips: [{
        id: clipId, ordinal: 1, revision: 1, selectionRevision: 1,
        draft: {
          schemaVersion: 1, durationMs: 5000, scene: "会议室对峙",
          sceneRef: { materialId: uuid(919), mediaId: sceneMediaId, name: "会议室" },
          cast: [{ characterId: actorId, slotKey: "front", expressionKey: null }],
          shots: [{ id: uuid(920), framingKey: "medium", movementKey: "fixed", description: "双人对峙", durationShare: 100 }],
          lines: [],
        },
        progress: {
          keyframeState: "ready", keyframeMediaId: kfMediaId, keyframeApproved: true, keyframeStale: false,
          videoState: "ready", videoTakeCount: 1, adoptedVideoTakeId: uuid(921), adoptedVideoVersion: 1,
          adoptedVideoMediaId: videoMediaId, adoptedStale: false, castSnapshotStale: false,
        },
      }],
      script: null,
      cast: [{
        snapshot: {
          schemaVersion: 1, characterId: actorId, name: "Seraphina", aliases: [], age: "25",
          personality: "冷静", appearance: "西装", roleKey: "lead", outfitId: uuid(922), outfitName: "日常造型",
          assets: [{ kind: "slot", key: "front", version: 1, media: mockImg(slotMediaId) }],
        },
        archived: false,
        hasUpdates: false,
      }],
    };
    vi.spyOn(comicDramaApi, "get").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 1 });
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    const videosSpy = vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);

    const wsHost = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(923), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId, active: true, models: [],
      navigate: vi.fn(), replacePath: vi.fn(), onOpenAssistant: vi.fn(), onOpenDigitalEmployee: vi.fn(), onLogout: vi.fn(),
    }), "zh");

    expect(wsHost.querySelector(".comic-elements-card")?.textContent).toContain("基础元素");
    expect(wsHost.querySelector(".comic-refs-numbered-grid")?.textContent).toContain("图 1");
    expect(wsHost.querySelector(".comic-refs-numbered-grid")?.textContent).toContain("图 2");
    expect(wsHost.querySelector(".comic-refs-numbered-grid")?.textContent).toContain("图 3");
    expect(wsHost.querySelector(".comic-refs-generate-bar")?.textContent).toContain("视频生成");
    expect(wsHost.querySelector(".comic-refs-generate-bar")?.textContent).toContain("首帧生成");
    expect(wsHost.querySelector(".comic-clip-inspector")?.textContent).toContain("分镜素材");
    expect(videosSpy).not.toHaveBeenCalled();

    const filterBtns = [...wsHost.querySelectorAll<HTMLButtonElement>(".comic-inspector-filters button")];
    expect(filterBtns.map(btn => btn.textContent)).toEqual(["全部", "图片", "视频"]);
    await act(async () => { filterBtns[1]!.click(); });
    expect(wsHost.querySelectorAll(".comic-inspector-asset-card")).toHaveLength(1);
    expect(wsHost.querySelector(".comic-inspector-asset-card")?.textContent).toContain("已确认首帧");

    act(() => root?.unmount());
    document.body.replaceChildren();

    const charId = uuid(930);
    const outfitId1 = uuid(931);
    const outfitId2 = uuid(932);
    const charDetail = {
      id: charId, name: "Seraphina Vane", gender: "female" as const, age: "25", aliases: ["Sera"], tags: [],
      roleKey: "lead", appearance: "长发", personality: "冷静", archived: false, cover: null,
      outfits: [{ id: outfitId1, name: "睡衣" }, { id: outfitId2, name: "日常造型" }],
      assets: [
        { kind: "slot" as const, key: "front", outfitId: outfitId1, version: 1, media: mockImg(uuid(933)) },
        { kind: "slot" as const, key: "side", outfitId: outfitId1, version: 1, media: mockImg(uuid(934)) },
      ],
    };
    vi.spyOn(comicLibraryApi, "characters").mockResolvedValue({ entries: [charDetail], more: false });
    vi.spyOn(comicLibraryApi, "character").mockResolvedValue(charDetail);
    vi.spyOn(comicGenerationApi, "characterTakes").mockResolvedValue([]);

    const charHostZh = await mount(createElement(CharacterLibrary, { characterId: charId, open: vi.fn() }), "zh");
    expect(charHostZh.querySelector(".comic-character-hero-actions")?.textContent).toContain("表情管理");
    expect(charHostZh.querySelector(".comic-character-assets-heading")?.textContent).toContain("共 2 个造型");
    const outfitCards = charHostZh.querySelectorAll(".comic-outfit-card");
    expect(outfitCards).toHaveLength(2);
    expect(outfitCards[0]?.textContent).toContain("睡衣");
    expect(outfitCards[0]?.textContent).toContain("2");
    const exprBtn = [...charHostZh.querySelectorAll<HTMLButtonElement>(".comic-character-hero-actions button")]
      .find(btn => btn.textContent?.includes("表情管理"))!;
    await act(async () => { exprBtn.click(); });
    expect(charHostZh.querySelector(".comic-character-assets-heading")?.textContent).toContain("共 0 张表情");

    act(() => root?.unmount());
    document.body.replaceChildren();

    const charHostEn = await mount(createElement(CharacterLibrary, { characterId: charId, open: vi.fn() }), "en");
    expect(charHostEn.querySelector(".comic-character-hero-actions")?.textContent).toContain("Expressions");
    expect(charHostEn.querySelector(".comic-character-assets-heading")?.textContent).toContain("2 look(s)");
  });

  it("groups storyboard preview and clip list above the editor with quick search, jumpbar, and drawer cast fix", async () => {
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async (domain) => [
      ...(comicSystemDictionary[domain] ?? []),
    ] as never);
    const listMaterials = vi.spyOn(comicLibraryApi, "materials").mockResolvedValue({ entries: [], more: false });
    vi.spyOn(comicLibraryApi, "links").mockImplementation(async id => ({ url: `/media/${id}`, thumbnailUrl: `/thumb/${id}` }));
    vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([]);
    const dramaId = uuid(1001);
    const seriesId = uuid(1002);
    const clipId = uuid(1003);
    const clip2Id = uuid(1010);
    const actorId = uuid(1004);
    const slotMediaId = uuid(1005);
    const mockImg = (id: string) => ({
      id, mime: "image/png" as const, sizeBytes: 1024, width: 1024, height: 1024, durationMs: null, hasThumbnail: true,
    });
    const castMember: ComicDramaDetail["cast"][number] = {
      snapshot: {
        schemaVersion: 1,
        characterId: actorId,
        name: "林夏",
        aliases: [],
        age: "24",
        personality: "冷静",
        appearance: "风衣",
        roleKey: "lead",
        outfitId: uuid(1006),
        outfitName: "雨夜风衣",
        assets: [{ kind: "slot", key: "front", version: 1, media: mockImg(slotMediaId) }],
      },
      archived: false,
      hasUpdates: false,
    };
    const series: ComicDramaSeries = {
      id: seriesId,
      dramaId,
      parentId: null,
      title: "第一夜",
      logline: "",
      seriesGroup: "雨夜便利店",
      episodeNo: 1,
      styleKey: "thick_painting",
      aspectRatio: "9:16",
      videoModel: "doubao-seedance-2-0",
      revision: 1,
      archivedAt: null,
    };
    const clip: ComicDramaClip = {
      id: clipId,
      dramaId,
      episodeId: seriesId,
      ordinal: 1,
      revision: 1,
      selectionRevision: 1,
      draft: {
        schemaVersion: 1,
        durationMs: 5000,
        scene: "柜台对峙",
        cast: [{ characterId: actorId, slotKey: "front", expressionKey: null }],
        shots: [{ id: uuid(1007), framingKey: "medium", movementKey: "fixed", description: "近景对峙", durationShare: 100 }],
        lines: [{ id: uuid(1008), speaker: "林夏", text: "别动", emotionKey: null, speed: 1 }],
      },
    };
    const clip2: ComicDramaClip = {
      id: clip2Id,
      dramaId,
      episodeId: seriesId,
      ordinal: 2,
      revision: 1,
      selectionRevision: 1,
      draft: {
        schemaVersion: 1,
        durationMs: 4000,
        scene: "修车摊夜谈",
        cast: [],
        shots: [{ id: uuid(1011), framingKey: "wide", movementKey: "fixed", description: "雨巷远景", durationShare: 100 }],
        lines: [{ id: uuid(1012), speaker: "陈叔", text: "钥匙找到了吗", emotionKey: null, speed: 1 }],
      },
      progress: {
        keyframeState: "none",
        keyframeMediaId: null,
        keyframeApproved: false,
        keyframeStale: false,
        videoState: "ready",
        videoTakeCount: 1,
        adoptedVideoTakeId: uuid(1013),
        adoptedVideoVersion: 1,
        adoptedVideoMediaId: uuid(1014),
        adoptedStale: false,
        castSnapshotStale: false,
      },
    };
    const copySpy = vi.fn();
    const removeSpy = vi.fn();
    const genFromScriptSpy = vi.fn();
    const openEditorSpy = vi.fn();
    const editSpy = vi.fn();
    const sbZh = await mount(createElement(Storyboard, {
      dramaTitle: "雨夜便利店",
      series,
      clips: [clip, clip2],
      cast: [castMember],
      drafts: { [clipId]: { draft: clip.draft }, [clip2Id]: { draft: clip2.draft } },
      disabled: false,
      locked: false,
      selected: clipId,
      select: vi.fn(),
      edit: editSpy,
      add: vi.fn(),
      copy: copySpy,
      remove: removeSpy,
      reorder: vi.fn(),
      hasScript: true,
      onGenerateFromScript: genFromScriptSpy,
      onOpenEditor: openEditorSpy,
    }), "zh");

    const board = sbZh.querySelector(".comic-storyboard")!;
    const [overview, main, aside] = board.children;
    expect(overview?.classList.contains("comic-storyboard-overview")).toBe(true);
    expect(overview?.firstElementChild?.classList.contains("comic-storyboard-monitor")).toBe(true);
    expect(overview?.lastElementChild?.classList.contains("comic-filmstrip")).toBe(true);
    expect(main?.classList.contains("comic-storyboard-main")).toBe(true);
    expect(aside?.querySelector(".comic-storyboard-references")).not.toBeNull();

    const filmstripBarText = sbZh.querySelector(".comic-filmstrip-bar")?.textContent ?? "";
    expect(filmstripBarText).toContain("添加分镜");
    expect(filmstripBarText).not.toContain("复制分镜");
    expect(filmstripBarText).not.toContain("删除分镜");
    expect(filmstripBarText).not.toContain("AI 从剧本生成分镜");
    expect(filmstripBarText).not.toContain("成片预览");

    const moreBtn = sbZh.querySelector<HTMLButtonElement>(".comic-filmstrip-search .comic-filmstrip-more")!;
    expect(moreBtn).toBeTruthy();
    await act(async () => { moreBtn.click(); });
    const menu = document.body.querySelector<HTMLElement>('[role="menu"].comic-filmstrip-menu')!;
    expect(menu).toBeTruthy();
    expect(menu.textContent).toContain("复制分镜");
    expect(menu.textContent).toContain("AI 从剧本生成分镜");
    expect(menu.textContent).toContain("成片预览");
    expect(menu.textContent).toContain("删除分镜");
    const copyMenuItem = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find(btn => btn.textContent?.includes("复制分镜"))!;
    await act(async () => { copyMenuItem.click(); });
    expect(copySpy).toHaveBeenCalledWith(clipId);
    expect(document.body.querySelector(".comic-filmstrip-menu")).toBeNull();

    await act(async () => { moreBtn.click(); });
    expect(document.body.querySelector(".comic-filmstrip-menu")).not.toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.body.querySelector(".comic-filmstrip-menu")).toBeNull();

    const cuts = [...sbZh.querySelectorAll(".comic-cut")];
    expect(cuts).toHaveLength(2);
    expect(cuts[0]?.textContent).toContain("柜台对峙");
    expect(cuts[0]?.textContent).not.toContain("生成或选择素材");
    expect(cuts[0]?.textContent).not.toContain("草稿");
    expect(cuts[1]?.textContent).toContain("修车摊夜谈");
    expect(cuts[1]?.textContent).toContain("2 项提醒");
    expect(cuts[1]?.textContent).not.toContain("已采用成片");

    const secondRow = cuts[1]!.querySelector<HTMLButtonElement>(".comic-cut-row")!;
    act(() => { secondRow.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const detailPop = document.body.querySelector(".comic-cut-detail-popover");
    expect(detailPop?.textContent).toContain("修车摊夜谈");
    expect(detailPop?.textContent).toContain("已采用成片");
    expect(detailPop?.textContent).toContain("采用 v1");
    expect(detailPop?.textContent).toContain("00:04");

    const secondAlert = cuts[1]!.querySelector<HTMLElement>(".comic-pill-trigger")!;
    act(() => { secondAlert.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    expect(document.body.querySelector(".comic-cut-detail-popover")).toBeNull();
    const issuePop = document.body.querySelector(".comic-issue-popover");
    expect(issuePop?.textContent).toContain("陈叔");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.body.querySelector(".comic-issue-popover")).toBeNull();

    const searchInput = sbZh.querySelector<HTMLInputElement>('input[aria-label="搜索分镜"]')!;
    const setSearch = async (val: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(searchInput, val);
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await setSearch("修车摊");
    expect(sbZh.querySelectorAll(".comic-cut")).toHaveLength(1);
    expect(sbZh.querySelector(".comic-filmstrip-search-count")?.textContent).toBe("1/2");

    await setSearch("02");
    expect(sbZh.querySelectorAll(".comic-cut")).toHaveLength(1);
    expect(sbZh.querySelector(".comic-cut-title")?.textContent).toBe("修车摊夜谈");

    await setSearch("钥匙");
    expect(sbZh.querySelectorAll(".comic-cut")).toHaveLength(1);
    expect(sbZh.querySelector(".comic-cut-title")?.textContent).toBe("修车摊夜谈");

    await setSearch("不存在的台词");
    expect(sbZh.querySelectorAll(".comic-cut")).toHaveLength(0);
    expect(sbZh.querySelector(".comic-filmstrip-empty")?.textContent).toContain("没有匹配的分镜");
    const clearBtn = sbZh.querySelector<HTMLButtonElement>(".comic-filmstrip-empty button")!;
    await act(async () => { clearBtn.click(); });
    expect(sbZh.querySelectorAll(".comic-cut")).toHaveLength(2);

    const jumpButtons = [...sbZh.querySelectorAll<HTMLButtonElement>(".comic-editor-jumpbar button")];
    expect(jumpButtons.map(btn => btn.textContent)).toEqual(["基础设置", "镜头1", "台词1", "出镜人物1", "素材引用0"]);

    expect(sbZh.querySelector('.comic-element-group[data-kind="cast"]')?.classList.contains("is-empty")).toBe(false);
    expect(sbZh.querySelector('.comic-element-group[data-kind="scene"]')?.classList.contains("is-empty")).toBe(true);

    const upload = vi.spyOn(comicLibraryApi, "materialUpload");
    const openFile = vi.spyOn(HTMLInputElement.prototype, "click");
    const cases = [
      { kind: "scene", label: "场景", fileName: "街景.png", type: "image/png", field: "sceneRef" },
      { kind: "prop", label: "道具", fileName: "手提包.jpg", type: "image/jpeg", field: "propRefs" },
      { kind: "sound", label: "音效", fileName: "脚步声.wav", type: "audio/wav", field: "sfxRefs" },
    ] as const;
    for (const [index, { kind, label, fileName, type, field }] of cases.entries()) {
      const row = sbZh.querySelector(`.comic-element-group[data-kind="${kind}"]`)!;
      const input = row.querySelector<HTMLInputElement>('input[type="file"]')!;
      const materialId = uuid(1100 + index);
      const mediaId = uuid(1110 + index);
      const name = fileName.split(".")[0];
      upload.mockResolvedValueOnce({ id: materialId, mediaId });
      act(() => row.querySelector<HTMLButtonElement>(`button[aria-label="上传${label}"]`)!.click());
      expect(openFile.mock.contexts.at(-1)).toBe(input);
      expect(sbZh.querySelector(".comic-clip-editor .comic-track-picker")).toBeNull();
      expect(input.accept).toContain(type);

      const file = new File(["fixture"], fileName, { type });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(upload).toHaveBeenLastCalledWith({ kind, name, categoryKey: null, tags: [], dramaId }, file, expect.any(AbortSignal));
      const ref = { materialId, mediaId, name };
      expect(editSpy).toHaveBeenLastCalledWith(clipId, expect.objectContaining({ [field]: kind === "scene" ? ref : [ref] }));
    }

    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    for (const { kind, label } of cases) {
      scrollSpy.mockClear();
      const button = sbZh.querySelector<HTMLButtonElement>(`button[aria-label="从素材库选择${label}"]`)!;
      await act(async () => { button.click(); });
      expect(listMaterials).toHaveBeenLastCalledWith(expect.objectContaining({ kind }), expect.any(AbortSignal));
      const pickerEl = sbZh.querySelector(".comic-clip-editor .comic-track-picker");
      expect(document.activeElement).toBe(pickerEl?.querySelector("input"));
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
      expect(scrollSpy.mock.instances).toContain(pickerEl);
    }
    expect(upload).toHaveBeenCalledTimes(cases.length);

    let resolveDeferred: (value: { entries: never[]; more: boolean }) => void = () => {};
    listMaterials.mockImplementationOnce(() => new Promise(resolve => { resolveDeferred = resolve; }));
    scrollSpy.mockClear();
    const scenePickBtn = sbZh.querySelector<HTMLButtonElement>('button[aria-label="从素材库选择场景"]')!;
    await act(async () => { scenePickBtn.click(); });
    const pickerEl = sbZh.querySelector<HTMLElement>(".comic-clip-editor .comic-track-picker")!;
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.instances[0]).toBe(pickerEl);
    await act(async () => { resolveDeferred({ entries: [], more: false }); });
    expect(scrollSpy).toHaveBeenCalledTimes(2);
    expect(scrollSpy.mock.instances[1]).toBe(pickerEl);
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });

    scrollSpy.mockClear();
    const pickerSearch = pickerEl.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(pickerSearch, "雨巷");
      pickerSearch.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(scrollSpy).not.toHaveBeenCalled();

    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return {
        x: 0, y: 0, width: 600, height: this.classList.contains("comic-track-picker") ? window.innerHeight + 120 : 40,
        top: 0, left: 0, right: 600, bottom: 40, toJSON: () => ({}),
      } as DOMRect;
    });
    scrollSpy.mockClear();
    await act(async () => {
      sbZh.querySelector<HTMLButtonElement>('button[aria-label="从素材库选择道具"]')!.click();
    });
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: "smooth", block: "start" });
    rectSpy.mockRestore();

    const addRefBtn = sbZh.querySelector<HTMLButtonElement>(".comic-refs-card .comic-panel-actions button")!;
    await act(async () => { addRefBtn.click(); });
    expect(sbZh.querySelector<HTMLDetailsElement>("details.comic-video-references")?.open).toBe(true);

    act(() => root?.unmount());
    document.body.replaceChildren();

    const sbEn = await mount(createElement(Storyboard, {
      dramaTitle: "Rainy Store",
      series,
      clips: [clip],
      cast: [castMember],
      drafts: { [clipId]: { draft: clip.draft } },
      disabled: false,
      locked: false,
      selected: clipId,
      select: vi.fn(),
      edit: vi.fn(),
      add: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
      reorder: vi.fn(),
    }), "en");
    const enJump = [...sbEn.querySelectorAll<HTMLButtonElement>(".comic-editor-jumpbar button")];
    expect(enJump.map(btn => btn.textContent)).toEqual(["Basics", "Shots1", "Dialogue1", "On-screen person1", "Materials0"]);
    expect(sbEn.querySelector<HTMLInputElement>('input[aria-label="Search clips"]')).not.toBeNull();
    expect(sbEn.querySelector('button[aria-label="Upload Scene"]')).not.toBeNull();
    expect(sbEn.querySelector('button[aria-label="Choose Scene from library"]')).not.toBeNull();

    act(() => root?.unmount());
    document.body.replaceChildren();

    const missingCastClip: ComicDramaClip = {
      ...clip,
      draft: { ...clip.draft, cast: [] },
    };
    const detail: ComicDramaDetail = {
      series,
      clips: [missingCastClip],
      script: null,
      cast: [castMember],
    };
    vi.spyOn(comicDramaApi, "get").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId: null, drama: null, episodeCount: 1, castCount: 1 });
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "videos").mockResolvedValue([]);

    const wsHost = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(1009), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId,
      active: true,
      models: [],
      navigate: vi.fn(),
      replacePath: vi.fn(),
      onOpenAssistant: vi.fn(),
      onOpenDigitalEmployee: vi.fn(),
      onLogout: vi.fn(),
    }), "zh");

    const addCastFromDrawer = [...wsHost.querySelectorAll<HTMLButtonElement>(".comic-clip-inspector .comic-issue-banner button")]
      .find(btn => btn.textContent?.includes("一键加入出镜"));
    expect(addCastFromDrawer).toBeTruthy();
    await act(async () => { addCastFromDrawer!.click(); });
    expect(wsHost.querySelectorAll(".comic-clip-editor .comic-cast-row")).toHaveLength(1);
    expect(wsHost.querySelector(".comic-clip-inspector .comic-issue-banner")?.textContent ?? "").not.toContain("林夏");
  });

  it("provides the episode materials step for scene, prop, and sound assets scoped directly to the drama", async () => {
    const dramaId = uuid(1200);
    const seriesId = uuid(1201);
    const sceneMatId = uuid(1202);
    const sceneMediaId = uuid(1203);
    const sharedMatId = uuid(1204);
    const sharedMediaId = uuid(1205);
    const mockImg = { id: sceneMediaId, mime: "image/png" as const, sizeBytes: 1024, width: 1024, height: 1024, durationMs: null, hasThumbnail: true };
    const sceneMat = {
      id: sceneMatId,
      kind: "scene" as const,
      name: "雨夜站台",
      categoryKey: null,
      tags: ["夜景"],
      dramaId,
      dramaTitle: "夜班列车",
      archived: false,
      version: 1,
      media: mockImg,
    };
    const sharedProp = {
      id: sharedMatId,
      kind: "prop" as const,
      name: "旧怀表",
      categoryKey: null,
      tags: [],
      dramaId: null,
      dramaTitle: null,
      archived: false,
      version: 1,
      media: { ...mockImg, id: sharedMediaId },
    };

    const series: ComicDramaSeries = {
      id: seriesId,
      dramaId,
      parentId: null,
      title: "第一夜",
      logline: "",
      seriesGroup: "夜班列车",
      episodeNo: 1,
      styleKey: "thick_painting",
      aspectRatio: "9:16",
      videoModel: "doubao-seedance-2-0",
      revision: 1,
      archivedAt: null,
    };
    const detail: ComicDramaDetail = {
      drama: {
        id: dramaId,
        title: "夜班列车",
        synopsis: "",
        outline: "",
        scriptContent: "",
        styleKey: "thick_painting",
        aspectRatio: "9:16",
        videoModel: "doubao-seedance-2-0",
        revision: 1,
        archivedAt: null,
      },
      series,
      clips: [],
      script: null,
      cast: [],
      dramaMaterialCount: 1,
    };

    vi.spyOn(comicDramaApi, "get").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "open").mockResolvedValue(detail);
    vi.spyOn(comicDramaApi, "currentSummary").mockResolvedValue({ seriesId, summary: null });
    vi.spyOn(comicDramaApi, "currentDrama").mockResolvedValue({ seriesId, dramaId, drama: detail.drama!, episodeCount: 1, castCount: 0 });
    vi.spyOn(comicDramaApi, "listDramaOptions").mockResolvedValue([{ id: dramaId, title: "夜班列车", archived: false }]);
    vi.spyOn(comicDirectorApi, "state").mockResolvedValue({ conversationId: null, proposals: [] });
    vi.spyOn(api, "getManagedBalance").mockResolvedValue({ balance: 0, totalUsed: 0, totalRecharged: 0, usedRatio: 0 });
    vi.spyOn(comicGenerationApi, "costRate").mockResolvedValue({ usdToCnyRate: 7 });
    vi.spyOn(comicGenerationApi, "creditPauses").mockResolvedValue([]);
    vi.spyOn(comicGenerationApi, "materialTakes").mockResolvedValue([]);
    vi.spyOn(comicLibraryApi, "dictionary").mockImplementation(async domain => [...comicSystemDictionary[domain]]);
    vi.spyOn(comicLibraryApi, "links").mockImplementation(async id => ({ url: `/media/${id}`, thumbnailUrl: `/thumb/${id}` }));
    const materialsSpy = vi.spyOn(comicLibraryApi, "materials").mockImplementation(async params => {
      if (params.dramaId === "unassigned" && params.kind === "prop") return { entries: [sharedProp], more: false };
      if (params.dramaId === dramaId && params.kind === "scene") return { entries: [sceneMat], more: false };
      return { entries: [], more: false };
    });
    const uploadSpy = vi.spyOn(comicLibraryApi, "materialUpload").mockResolvedValue({ id: uuid(1206), mediaId: uuid(1207) });
    const editSpy = vi.spyOn(comicLibraryApi, "editMaterial").mockResolvedValue({ ok: true });
    const previewSpy = vi.spyOn(comicGenerationApi, "newMaterialPreview").mockResolvedValue({
      confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
    });

    const host = await mount(createElement(ComicDramaWorkspace, {
      user: { id: uuid(1299), name: "User", username: null, phone: null, apiKeys: [], activeKeyIndex: 0 },
      pathname: "/comic-drama/series/" + seriesId,
      active: true,
      models: [],
      navigate: vi.fn(),
      replacePath: vi.fn(),
      onOpenAssistant: vi.fn(),
      onOpenDigitalEmployee: vi.fn(),
      onLogout: vi.fn(),
    }), "zh");

    const stepButtons = [...host.querySelectorAll<HTMLButtonElement>("nav.comic-steps button")];
    expect(stepButtons[2]?.textContent).toContain("3");
    expect(stepButtons[2]?.textContent).toContain("本集素材");
    await act(async () => { stepButtons[2]!.click(); });

    expect(host.querySelector(".comic-episode-materials")).not.toBeNull();
    expect(host.textContent).toContain("雨夜站台");
    expect(host.textContent).toContain("归属 · 《夜班列车》");

    // Upload in episode materials assigns directly to dramaId
    const uploadBtn = [...host.querySelectorAll<HTMLButtonElement>(".comic-episode-materials button")]
      .find(btn => btn.textContent?.includes("上传场地"))!;
    await act(async () => { uploadBtn.click(); });
    const uploadDialog = host.querySelector("dialog")!;
    expect(uploadDialog.textContent).toContain("上传后直接归属到这部剧集");
    const nameInput = uploadDialog.querySelector<HTMLInputElement>('input[name="name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(nameInput, "月台长椅");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const fileInput = uploadDialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["img"], "bench.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    await act(async () => {
      uploadDialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(uploadSpy).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "scene", name: "月台长椅", dramaId }),
      file,
      expect.any(AbortSignal),
    );

    // AI generation for scene/prop locks dramaId directly
    const aiBtn = [...host.querySelectorAll<HTMLButtonElement>(".comic-episode-materials button")]
      .find(btn => btn.textContent?.includes("AI 生成场地"))!;
    await act(async () => { aiBtn.click(); });
    const genDialog = host.querySelector("dialog")!;
    expect(genDialog.textContent).toContain("生成后直接归属到这部剧集");
    genDialog.querySelector<HTMLInputElement>('input[name="name"]')!.value = "候车大厅";
    genDialog.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]')!.value = "雨夜老式火车站候车厅";
    await act(async () => {
      genDialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(previewSpy).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "scene", name: "候车大厅", dramaId }),
      expect.any(AbortSignal),
    );
    await act(async () => {
      [...genDialog.querySelectorAll("button")].find(b => b.textContent?.trim() === "取消")!.click();
    });

    // Prop tab supports adopting shared material from library into this drama
    const propTab = [...host.querySelectorAll<HTMLButtonElement>(".comic-episode-material-tabs button")]
      .find(btn => btn.textContent?.includes("道具"))!;
    await act(async () => { propTab.click(); });
    const adoptBtn = [...host.querySelectorAll<HTMLButtonElement>(".comic-episode-materials button")]
      .find(btn => btn.textContent?.includes("从素材库归入本剧"))!;
    await act(async () => { adoptBtn.click(); });
    const adoptDialog = host.querySelector("dialog")!;
    expect(adoptDialog.textContent).toContain("旧怀表");
    const confirmAdopt = [...adoptDialog.querySelectorAll<HTMLButtonElement>("button")]
      .find(btn => btn.textContent?.trim() === "归入本剧")!;
    await act(async () => { confirmAdopt.click(); });
    expect(editSpy).toHaveBeenCalledWith(sharedMatId, expect.objectContaining({ name: "旧怀表", dramaId }));
    await act(async () => {
      [...adoptDialog.querySelectorAll("button")].find(b => b.textContent?.trim() === "关闭")!.click();
    });

    // Sound tab hides AI generation and renders upload-only notice
    const soundTab = [...host.querySelectorAll<HTMLButtonElement>(".comic-episode-material-tabs button")]
      .find(btn => btn.textContent?.includes("音效"))!;
    await act(async () => { soundTab.click(); });
    expect(host.textContent).toContain("暂不支持 AI 生成音效");
    expect([...host.querySelectorAll("button")].some(btn => btn.textContent?.includes("AI 生成"))).toBe(false);

    // Global MaterialLibrary supports filtering by dramaId
    act(() => { root?.unmount(); });
    document.body.replaceChildren();
    const libHost = await mount(createElement(MaterialLibrary), "zh");
    const dramaSelect = libHost.querySelector<HTMLSelectElement>('select[aria-label="按归属剧目筛选"]')!;
    expect(dramaSelect).not.toBeNull();
    await act(async () => {
      dramaSelect.value = dramaId;
      dramaSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(materialsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "scene", dramaId }),
      expect.any(AbortSignal),
    );
  });
});
