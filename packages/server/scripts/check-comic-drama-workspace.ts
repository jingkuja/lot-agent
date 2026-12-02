/** Isolated workspace verification using real routes and PostgreSQL, with optional W5 Redis and a fake image gateway. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { Pool } from "pg";
import {
  COMIC_DRAMA_API_ROOT, COMIC_MEDIA_PATH, type ComicDramaContent, type ComicDramaDetail, type ComicDramaTreeListing,
} from "@lot-agent/core/comic-drama";
import { createComicDramaRoutes } from "../src/comic-drama/routes.js";
import { PgComicDramaRepository } from "../src/comic-drama/repository.js";
import { PgComicDictionary } from "../src/comic-drama/dictionary.js";
import { PgComicLibrary } from "../src/comic-drama/library-repository.js";
import { PgComicSettings } from "../src/comic-drama/settings-repository.js";
import { ComicMediaLibrary } from "../src/comic-drama/media-library.js";
import { PgComicRenders } from "../src/comic-drama/render-repository.js";
import { createComicLibraryRoutes } from "../src/comic-drama/library-routes.js";
import { createComicVoiceRoutes } from "../src/comic-drama/voice-routes.js";
import { ComicVoices } from "../src/comic-drama/voices.js";
import { comicFixturePng, verifyComicLibrary } from "./fixtures/check-comic-drama-library.js";
import { verifyComicCast } from "./fixtures/check-comic-drama-cast.js";
import { mountComicGenerationFixture, verifyComicGeneration } from "./fixtures/check-comic-drama-generation.js";
import { verifyComicVideo, w6Seedance25 } from "./fixtures/check-comic-drama-video.js";
import { verifyComicSettlements } from "./fixtures/check-comic-drama-settlements.js";
import { mountComicEdits, verifyComicEdits } from "./fixtures/check-comic-drama-edits.js";
import { mountComicRenderFixture, verifyComicRenders } from "./fixtures/check-comic-drama-renders.js";
import { directorDraft, mountComicDirector, verifyComicDirector } from "./fixtures/check-comic-drama-director.js";
import { verifyComicRelease } from "./fixtures/check-comic-drama-release.js";
import { comicRollout } from "../src/comic-drama/rollout.js";
import { migrations } from "../src/db/migrations/index.js";
import { runMigrations } from "../src/db/migration-runner.js";

const database = process.env.COMIC_DRAMA_TEST_DATABASE_URL;
if (!database) throw new Error("Use a disposable local COMIC_DRAMA_TEST_DATABASE_URL");
const url = new URL(database);
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /^\/comic_drama_test_[a-z0-9_]+$/.test(url.pathname));
const pool = new Pool({ connectionString: database });
const app = new Hono<{ Variables: { userId: string } }>();
const owner = randomUUID(), other = randomUUID();
const model = "doubao-seedance-2-0";
const fields = { title: "雨夜便利店", styleKey: "thick_painting", aspectRatio: "9:16", videoModel: model };
let enabled = true;
const rolloutEnv: NodeJS.ProcessEnv = { COMIC_DRAMA_FACTORY: "1" };
const accepting = () => comicRollout(rolloutEnv).accepting();
const fixtureOwner = (token?: string) => token === "Bearer fixture-one" ? owner : token === "Bearer fixture-two" ? other : undefined;
app.get("/api/public/product", c => c.json({
  globle: 1, comicDramaEnabled: enabled && comicRollout(rolloutEnv).showEntry(fixtureOwner(c.req.header("Authorization"))),
}));
app.use(`${COMIC_DRAMA_API_ROOT}/*`, async (c, next) => {
  if (!enabled) return c.notFound();
  const user = fixtureOwner(c.req.header("Authorization"));
  if (!user) return c.json({ code: "UNAUTHORIZED" }, 401);
  if (!comicRollout(rolloutEnv).admits(user)) return c.notFound();
  c.set("userId", user);
  await next();
});
const seriesRepo = new PgComicDramaRepository(pool);
app.get(`${COMIC_DRAMA_API_ROOT}/cost-rate`, c => c.json({ usdToCnyRate: 7 }));
app.route(COMIC_DRAMA_API_ROOT, createComicDramaRoutes(seriesRepo, async (user, id) => user === owner && [model, w6Seedance25].includes(id)));
const fixtureMediaDir = await mkdtemp(join(tmpdir(), "lot-comic-library-"));
const library = new PgComicLibrary(pool);
let clockOffset = 0;
const files = new ComicMediaLibrary(fixtureMediaDir, library, {
  masterKey: "cd".repeat(32), now: () => Date.now() + clockOffset, publicBaseUrl: "https://comic-fixture.invalid",
});
const renders = new PgComicRenders(pool);
app.route(COMIC_DRAMA_API_ROOT, createComicLibraryRoutes(library, new PgComicDictionary(pool), files, new PgComicSettings(pool)));
app.route(COMIC_DRAMA_API_ROOT, createComicVoiceRoutes(new ComicVoices(pool, files), accepting));
app.route(COMIC_MEDIA_PATH.slice(0, -1), files.publicRoutes({
  resolve: async token => token === "fixture-one" ? { userId: owner } : token === "fixture-two" ? { userId: other } : null,
}, (id, key) => renders.hasFile(id, key)));
const fixtureUser = { id: owner, name: "Comic fixture" };
app.get("/api/auth/me", c => c.json(fixtureUser));
app.get("/api/auth/mode", c => c.json({ debug: true, user: fixtureUser }));
app.get("/api/models", c => c.json({ llm: [], image: [], video: [model, w6Seedance25].map(id => ({ id, name: id })) }));
app.get("/api/agents", c => c.json([{ id: "general", name: "通用助手", type: "general", installed: true }]));
app.get("/api/conversations", c => c.json({ items: [], nextCursor: null }));
app.get("/api/conversations/projects", c => c.json([]));
app.get("/api/usage/balance", c => c.json({ balance: 0 }));
app.get("/api/digital-employee/today", c => c.json({ employee: { name: "Fixture" }, items: [], running: [] }));

const req = (path: string, method = "GET", body?: unknown, account = "fixture-one") => app.request(
  COMIC_DRAMA_API_ROOT + "/series" + path, { method, headers: { Authorization: `Bearer ${account}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) },
);
async function json<T>(path: string, method = "GET", body?: unknown, status = 200): Promise<T> {
  const response = await req(path, method, body);
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${path} ${JSON.stringify(data)}`);
  return data as T;
}

let generation: Awaited<ReturnType<typeof mountComicGenerationFixture>> | undefined;
try {
  const count = await pool.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
  assert.equal(count.rows[0].n, 0, "Test database must be empty");
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  await runMigrations(pool, migrations.filter(migration => migration.version < 32));
  await pool.query("INSERT INTO schema_migrations(version,name) VALUES (32,'comic-drama')");
  await pool.query("CREATE TABLE public.cd_series (legacy_draft text); INSERT INTO public.cd_series VALUES ('retained')");
  await runMigrations(pool, migrations);
  await runMigrations(pool, migrations);
  assert.equal((await pool.query("SELECT legacy_draft FROM public.cd_series")).rows[0].legacy_draft, "retained");
  await pool.query("INSERT INTO users(id,name) VALUES ($1,'Owner one'),($2,'Owner two')", [owner, other]);
  const edits = await mountComicEdits(app, pool, files, fixtureMediaDir, owner, accepting);
  const director = mountComicDirector(app, pool, owner, accepting);
  const redisUrl = process.env.COMIC_DRAMA_TEST_REDIS_URL;
  if (redisUrl) {
    generation = await mountComicGenerationFixture({
      app, database: url, redisUrl, pool, library, series: seriesRepo, media: files, mediaRoot: fixtureMediaDir,
      receiptPath: join(fixtureMediaDir, "receipts"), owner, accepting,
    });
  }
  const pauseRender = generation && mountComicRenderFixture(app, pool, files, generation.queue, accepting);
  assert.equal((await req("", "GET", undefined, "bad")).status, 401);
  assert.equal((await req("", "POST", { ...fields, ownerId: other })).status, 400);
  assert.equal((await req("", "POST", fields, "fixture-two")).status, 400);
  const { series } = await json<ComicDramaDetail>("", "POST", fields, 201);
  const path = "/" + series.id;
  assert.deepEqual(await json("/current"), { seriesId: series.id });
  const separate = await req("", "POST", { ...fields, videoModel: null }, "fixture-two");
  assert.equal(separate.status, 201);
  const otherSeries = (await separate.json() as ComicDramaDetail).series;
  assert.equal((await req(path, "GET", undefined, "fixture-two")).status, 404);
  assert.equal((await req("/current", "PUT", { seriesId: series.id }, "fixture-two")).status, 404);
  await assert.rejects(pool.query("UPDATE lot_comic_drama.cd_user_state SET current_series_id=$1 WHERE owner_id=$2", [series.id, other]), { code: "23503" });
  const one = await json<ComicDramaContent>(path + "/clips", "POST", { expectedRevision: 1 }, 201);
  const two = await json<ComicDramaContent>(path + "/clips", "POST", { expectedRevision: one.seriesRevision }, 201);
  const [clip1, clip2] = two.clips;
  const clipPath = path + "/clips/" + clip1.id;
  const patch = (scene: string) => req(clipPath, "PATCH", { expectedRevision: 1, draft: { ...clip1.draft, scene } });
  const writes = await Promise.all([patch("甲"), patch("乙")]);
  assert.deepEqual(writes.map(result => result.status).sort(), [200, 409]);
  assert.deepEqual(await writes.find(result => result.status === 409)?.json(), { code: "REVISION_CONFLICT", currentRevision: 2 });
  const live = await json<ComicDramaDetail>(path);
  assert.equal((await req(clipPath, "PATCH", { expectedRevision: 2, draft: clip1.draft }, "fixture-two")).status, 404);
  assert.equal((await req(path + "/clips/order", "PUT", { expectedRevision: live.series.revision, clipIds: [clip1.id, otherSeries.id] })).status, 400);
  const sorted = await json<ComicDramaContent>(path + "/clips/order", "PUT", { expectedRevision: live.series.revision, clipIds: [clip2.id, clip1.id] });
  assert.deepEqual(sorted.clips.map(clip => [clip.id, clip.ordinal, clip.revision]), [[clip2.id, 1, 1], [clip1.id, 2, 2]]);
  const script = await json<ComicDramaContent>(path + "/script", "PUT", { expectedRevision: sorted.seriesRevision, content: "柜台遇见一个人。" });
  assert.equal(script.script?.version, 1);
  const duplicate = await json<ComicDramaDetail>(path + "/copy", "POST", {}, 201);
  assert.equal(duplicate.script?.content, script.script?.content);
  assert.deepEqual(duplicate.clips.map(clip => clip.draft), script.clips.map(clip => clip.draft));
  assert.ok(duplicate.clips.every(clip => !script.clips.some(original => original.id === clip.id)));
  const sequel = await json<ComicDramaDetail>(path + "/sequel", "POST", {}, 201);
  assert.equal(sequel.series.parentId, series.id);
  assert.equal(sequel.series.episodeNo, 2);
  assert.deepEqual(sequel.clips, []);
  assert.deepEqual(await json("/current"), { seriesId: sequel.series.id });
  await json("/" + sequel.series.id + "/archive", "POST", { expectedRevision: sequel.series.revision });
  assert.deepEqual(await json("/current"), { seriesId: null });
  assert.equal((await req("/current", "PUT", { seriesId: sequel.series.id })).status, 404);
  const archivedTree = await app.request(COMIC_DRAMA_API_ROOT + "/dramas?archived=true", { headers: { Authorization: "Bearer fixture-one" } });
  assert.equal(archivedTree.status, 200);
  const archivedDrama = ((await archivedTree.json()) as ComicDramaTreeListing).dramas.find(drama => drama.id === series.dramaId);
  assert.equal(archivedDrama?.archivedAt, null);
  assert.deepEqual(archivedDrama?.episodes.map(episode => episode.id), [sequel.series.id]);
  const history = await json<{ entries: Array<{ id: string }> }>("?query=" + encodeURIComponent(fields.title));
  assert.deepEqual(new Set(history.entries.map(entry => entry.id)), new Set([series.id, duplicate.series.id]));
  assert.equal((await req("/" + duplicate.series.id, "DELETE", { expectedRevision: duplicate.series.revision })).status, 200);
  assert.equal((await req("/" + duplicate.series.id)).status, 404);
  console.log("PASS W2 PG/HTTP: migrations, auth, model eligibility, owner isolation, concurrent CAS, order, script, copy, sequel, archive, delete");

  await verifyComicLibrary(app, ms => { clockOffset += ms; });
  await verifyComicCast(app);
  const voiceId = randomUUID();
  await pool.query(`INSERT INTO lot_comic_drama.cd_voices (owner_id,id,name,kind,target_model,credential_scope,prefix,status)
    VALUES($1,$2,'Archive fixture','design','qwen-audio-3.0-tts-plus','fixture','archivefixture','failed')`, [owner, voiceId]);
  const voiceRequest = (path: string, method: string, account = "fixture-one", body?: object) => app.request(COMIC_DRAMA_API_ROOT + path, {
    method, headers: { Authorization: `Bearer ${account}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });
  const voicePath = "/voices/" + voiceId;
  assert.equal((await voiceRequest(voicePath, "DELETE")).status, 404);
  assert.equal((await voiceRequest(voicePath, "PATCH", "fixture-one", { archived: true })).status, 200);
  assert.equal((await voiceRequest(voicePath, "DELETE", "fixture-two")).status, 404);
  assert.equal((await voiceRequest(voicePath, "DELETE")).status, 200);
  assert.equal((await voiceRequest(voicePath, "PATCH", "fixture-one", { archived: false })).status, 404);
  const voices = await (await voiceRequest("/voices?archived=true", "GET")).json() as { entries: { id: string }[] };
  assert.ok(voices.entries.every(voice => voice.id !== voiceId));
  console.log("PASS archive deletion PG/HTTP: owner and archive state checks, item visibility, and disabled restore");
  if (generation) await verifyComicGeneration(app, pool, generation);
  const videoFixture = generation ? await verifyComicVideo(app, pool, generation.video, ms => { clockOffset += ms; }) : null;
  if (videoFixture) await verifyComicSettlements(pool, owner, videoFixture.episode);
  const videoEpisode = videoFixture?.episode;
  const editFixture = await verifyComicEdits(app, pool, seriesRepo, files, fixtureMediaDir, owner, other, edits);
  if (pauseRender) await verifyComicRenders(app, pool, files, fixtureMediaDir, owner, editFixture, pauseRender);
  const directorEpisode = await verifyComicDirector(app, pool, seriesRepo, owner, other, director);
  await verifyComicRelease(app, pool, directorEpisode, generation, rolloutEnv, owner, editFixture.b1);

  if (process.argv.includes("--ui")) {
    const project = fileURLToPath(new URL("../../../packages/web", import.meta.url));
    const require = createRequire(import.meta.url);
    const { chromium, _electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
    const dist = join(project, "dist");
    const html = await readFile(join(dist, "index.html"), "utf8");
    const browserApp = new Hono();
    browserApp.route("/", app);
    browserApp.get("/api/*", c => c.notFound());
    browserApp.get("/assets/*", serveStatic({ root: dist }));
    browserApp.get("*", c => c.html(html));
    const server = serve({ fetch: browserApp.fetch, hostname: "127.0.0.1", port: 0 });
    try {
      await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const base = "http://127.0.0.1:" + address.port;
      const browser = await chromium.launch({ channel: "chrome", headless: true });
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const errors: string[] = [];
        await context.addInitScript(() => {
          localStorage.setItem("lot_token", "fixture-one");
          if (!localStorage.getItem("lot:language")) localStorage.setItem("lot:language", "zh");
        });
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        page.on("pageerror", (error: Error) => { errors.push(error.message); console.error(error); });
        if (videoFixture) {
          const url = base + "/comic-drama/series/" + videoFixture.referenceEpisode;
          await page.goto(url);
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /分镜/ }).click();
          await page.getByText("分镜视频输入（2）", { exact: true }).click();
          await page.getByText("参考音频 1/10 · 4 s / 30 s", { exact: true }).waitFor();
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /生成/ }).click();
          await page.getByRole("button", { name: "制作视频", exact: true }).click();
          await page.getByLabel("视频生成方式", { exact: true }).selectOption("references");
          await page.getByText("批量制作分镜", { exact: true }).click();
          await page.getByRole("button", { name: "预览待处理费用（2）", exact: true }).click();
          const quote = page.getByRole("dialog", { name: "生成费用预览" });
          await quote.getByText(/误差范围待通道实测/).waitFor();
          await quote.getByText("输出时长（秒） · 实际 31 · 允许 4–30").waitFor();
          await quote.getByRole("button", { name: "编辑分镜", exact: true }).click();
          await page.getByRole("heading", { name: "分镜 2", exact: true }).waitFor();
          await page.evaluate(() => localStorage.setItem("lot:language", "en"));
          await page.setViewportSize({ width: 390, height: 844 });
          await page.reload();
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          const editor = page.locator("details.comic-video-references");
          await editor.getByText("Clip video inputs (2)", { exact: true }).click();
          await editor.getByLabel("Output resolution", { exact: true }).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.setViewportSize({ width: 1440, height: 900 });
          assert.deepEqual(errors, []);
          console.log("PASS video input Web: zh quote, correction link, English dark mobile");
        }
        await page.goto(base + "/assistant");
        const comicTab = page.getByRole("tab", { name: "漫剧工厂", exact: true });
        await comicTab.click().catch(async (error: unknown) => {
          console.error("comic tab unavailable", { url: page.url(), body: (await page.locator("body").innerText()).slice(0, 600) });
          throw error;
        });
        await page.getByRole("button", { name: /新建新剧/ }).first().click();
        await page.getByLabel("剧名").fill("W2 浏览器剧集");
        await page.getByRole("button", { name: "创建新剧", exact: true }).click();
        await page.getByRole("heading", { name: "《W2 浏览器剧集》" }).waitFor();
        await page.getByRole("button", { name: /创建第 1 集/ }).first().click();
        await page.getByLabel("分集名称").fill("W2 浏览器剧集");
        await page.getByRole("button", { name: "创建并进入本集", exact: true }).click();
        await page.getByRole("heading", { name: "W2 浏览器剧集" }).waitFor();
        for (const scene of ["雨夜进店", "柜台相遇"]) {
          await page.getByRole("button", { name: /添加分镜/ }).click();
          await page.getByLabel("场景", { exact: true }).fill(scene);
          await page.getByRole("button", { name: /添加镜头/ }).click();
          await page.getByLabel("镜头描述").fill(scene + "的镜头");
          await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
        }
        const deepLink = page.url();
        await page.getByRole("button", { name: "上移", exact: true }).click();
        await page.locator(".comic-cut").first().getByText("柜台相遇").waitFor();
        await page.getByRole("button", { name: /剧本/ }).click();
        await page.getByLabel("剧本正文").fill("雨夜的便利店仍在营业。");
        await page.getByRole("button", { name: "历史剧集", exact: true }).click();
        await page.getByRole("textbox", { name: "搜索剧集" }).fill("雨夜便利店");
        await page.getByRole("button", { name: "搜索", exact: true }).click();
        await page.locator(".comic-history-title").filter({ hasText: "雨夜便利店" }).first().click();
        await page.getByRole("heading", { name: "雨夜便利店", exact: true }).waitFor();
        await page.reload();
        await page.getByRole("heading", { name: "雨夜便利店", exact: true }).waitFor();
        await page.goto(deepLink);
        await page.locator(".comic-cut").first().getByText("柜台相遇").waitFor();
        await page.getByRole("button", { name: /剧本/ }).click();
        assert.equal(await page.getByLabel("剧本正文").inputValue(), "雨夜的便利店仍在营业。");
        await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /分镜/ }).click();
        const secondWindow = await context.newPage();
        await secondWindow.goto(deepLink);
        await secondWindow.getByLabel("场景", { exact: true }).fill("另一窗口版本");
        await secondWindow.getByRole("status").filter({ hasText: "已保存" }).waitFor();
        await page.getByLabel("场景", { exact: true }).fill("本地冲突版本");
        await page.getByRole("button", { name: "对比最新版本" }).click();
        await page.getByText("另一窗口版本", { exact: false }).last().waitFor();
        assert.equal(await page.getByLabel("场景", { exact: true }).inputValue(), "本地冲突版本");
        await page.getByRole("button", { name: "使用本地改动重新保存" }).click();
        await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
        await secondWindow.close();
        await page.reload();
        assert.equal(await page.getByLabel("场景", { exact: true }).inputValue(), "本地冲突版本");
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (process.env.COMIC_DRAMA_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_DRAMA_SCREENSHOT, fullPage: true });

        await page.setViewportSize({ width: 1440, height: 900 });
        await page.getByRole("button", { name: "设置", exact: true }).click();
        await page.getByRole("button", { name: "数据字典", exact: true }).click();
        await page.getByRole("button", { name: /添加字典条目/ }).click();
        await page.getByLabel("英文键").fill("rain_hood");
        await page.getByLabel("中文名称").fill("雨帽");
        await page.getByLabel("英文名称").fill("Rain hood");
        await page.getByLabel("印尼语名称").fill("Topi hujan");
        await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
        await page.getByText("雨帽", { exact: true }).waitFor();
        await page.getByRole("button", { name: "角色素材库", exact: true }).click();
        await page.getByRole("button", { name: /新建角色/ }).click();
        await page.getByLabel("角色名称").fill("W3 角色");
        await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
        await page.getByRole("heading", { name: "W3 角色" }).waitFor();
        await page.getByRole("button", { name: /新增套装/ }).click();
        await page.getByLabel("套装名称").fill("雨衣");
        await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
        const fixtureImage = { name: "fixture.png", mimeType: "image/png", buffer: await comicFixturePng() };
        await page.getByRole("button", { name: /上传角色图片/ }).click();
        await page.getByLabel("造型槽位").selectOption("rain_hood");
        await page.getByLabel("选择文件").setInputFiles(fixtureImage);
        await page.getByRole("dialog").getByRole("button", { name: "上传", exact: true }).click();
        await page.getByRole("img", { name: "雨帽" }).waitFor();
        await page.waitForFunction(() => Array.from(document.images).some(img => img.alt === "雨帽" && img.naturalWidth === 480));
        await page.getByRole("button", { name: "素材库", exact: true }).click();
        await page.getByRole("button", { name: /上传素材/ }).click();
        await page.getByLabel("素材名称").fill("W3 夜景");
        await page.getByLabel("分类", { exact: true }).selectOption("dusk");
        await page.getByLabel("选择文件").setInputFiles(fixtureImage);
        await page.getByRole("dialog").getByRole("button", { name: "上传", exact: true }).click();
        await page.getByRole("img", { name: "W3 夜景" }).waitFor();
        const card = page.locator(".comic-library-card").filter({ hasText: "W3 夜景" });
        await card.getByRole("button", { name: "替换文件" }).click();
        await page.getByLabel("选择文件").setInputFiles({ ...fixtureImage, buffer: await comicFixturePng("#6f473d") });
        await page.getByRole("dialog").getByRole("button", { name: "上传", exact: true }).click();
        await card.getByText(/版本 2/).waitFor();
        await card.getByRole("button", { name: "版本历史" }).click();
        const versionsDialog = page.getByRole("dialog", { name: "版本历史" });
        await versionsDialog.getByRole("img", { name: "版本 1" }).waitFor();
        await versionsDialog.getByRole("button", { name: "查看原件" }).first().click();
        const originalDialog = page.getByRole("dialog", { name: "查看原件" });
        await originalDialog.locator("img").waitFor();
        await originalDialog.getByRole("button", { name: "关闭", exact: true }).click();
        await versionsDialog.getByRole("button", { name: "关闭", exact: true }).click();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
        assert.ok(await page.evaluate(() => {
          const main = document.querySelector(".comic-workspace")!;
          return main.scrollWidth <= main.clientWidth + 1;
        }));
        if (process.env.COMIC_LIBRARY_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_LIBRARY_SCREENSHOT, fullPage: true });
        await page.goto(deepLink);
        console.log("PASS W3 Web: custom dictionary, character and outfit, custom slot upload, thumbnail, material replacement and version history");

        await page.setViewportSize({ width: 1440, height: 900 });
        const steps = page.getByRole("navigation", { name: "制作步骤" });
        await steps.getByRole("button", { name: /选角/ }).click();
        await page.getByRole("button", { name: /选择角色/ }).click();
        await page.getByLabel("角色名称").selectOption({ label: "W3 角色 · 通用" });
        await page.getByLabel("造型套装").selectOption({ label: "雨衣" });
        await page.getByRole("button", { name: "锁定造型" }).click();
        const castCard = page.locator(".comic-cast-card").filter({ hasText: "W3 角色" });
        await castCard.getByText(/版本 1/).waitFor();
        await steps.getByRole("button", { name: /分镜/ }).click();
        await page.getByLabel("添加出镜角色").selectOption({ label: "W3 角色" });
        await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();

        await page.getByRole("button", { name: "历史剧集", exact: true }).click();
        const episodeRow = page.locator(".comic-series-grid article").filter({ hasText: "W2 浏览器剧集" });
        await episodeRow.getByRole("button", { name: "续写下一集" }).click();
        assert.equal(await page.getByRole("checkbox", { name: "沿用上一集的角色与画风" }).isChecked(), true);
        await page.getByRole("button", { name: "创建并打开", exact: true }).click();
        await page.getByRole("heading", { name: "W2 浏览器剧集 #2", exact: true }).waitFor();
        await steps.getByRole("button", { name: /选角/ }).click();
        await castCard.getByText(/版本 1/).waitFor();
        const sequelLink = page.url();
        await page.getByRole("button", { name: "角色素材库", exact: true }).click();
        await page.getByRole("button", { name: "W3 角色", exact: true }).click();
        await page.getByRole("button", { name: /上传角色图片/ }).click();
        await page.getByLabel("造型槽位").selectOption("rain_hood");
        await page.getByLabel("选择文件").setInputFiles({ ...fixtureImage, buffer: await comicFixturePng("#8a4747") });
        await page.getByRole("dialog").getByRole("button", { name: "上传", exact: true }).click();
        await page.locator(".comic-library-card").getByText(/版本 2/).waitFor();
        await page.goto(sequelLink);
        await steps.getByRole("button", { name: /选角/ }).click();
        await castCard.getByText("角色库有更新", { exact: true }).waitFor();
        await castCard.getByText(/版本 1/).waitFor();
        await castCard.getByRole("button", { name: "同步最新造型" }).click();
        await castCard.getByText(/版本 2/).waitFor();
        await page.goto(deepLink);
        await steps.getByRole("button", { name: /选角/ }).click();
        await castCard.getByText(/版本 1/).waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
        assert.ok(await page.evaluate(() => {
          const main = document.querySelector(".comic-workspace")!;
          return main.scrollWidth <= main.clientWidth + 1;
        }));
        if (process.env.COMIC_CAST_SCREENSHOT) {
          await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>(".comic-cast-card img")).some(img => img.naturalWidth > 0));
          await page.screenshot({ path: process.env.COMIC_CAST_SCREENSHOT });
        }
        console.log("PASS W4 Web: cast, storyboard binding, locked sequel, library update and episode-scoped sync");

        if (generation) {
          await page.setViewportSize({ width: 1440, height: 900 });
          await steps.getByRole("button", { name: /生成/ }).click();
          const original = generation.counts.submits;
          await page.getByRole("button", { name: "预览首帧费用", exact: true }).click();
          const fee = page.getByRole("dialog", { name: "生成费用预览" });
          await fee.getByText("预估合计").waitFor();
          await fee.getByText(/参考图版本 · V1/).waitFor();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          await fee.locator(".comic-quote-total").getByText("4.00 积分", { exact: true }).waitFor();
          assert.ok(await fee.evaluate((element: HTMLElement) => element.getBoundingClientRect().width < innerWidth));
          if (process.env.COMIC_GENERATION_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_GENERATION_SCREENSHOT });
          await fee.getByRole("button", { name: "取消", exact: true }).click();
          await fee.waitFor({ state: "hidden" });
          assert.equal(generation.counts.submits, original);

          await page.setViewportSize({ width: 1440, height: 900 });
          await page.getByText("批量制作分镜", { exact: true }).click();
          for (const box of await page.getByRole("checkbox", { name: /^选择分镜/ }).all()) await box.check();
          await page.getByRole("button", { name: "预览批量费用（2）", exact: true }).click();
          await fee.getByText("fixture-image", { exact: false }).nth(1).waitFor();
          await fee.getByRole("button", { name: "确认费用并生成" }).evaluate((button: HTMLElement) => { button.click(); button.click(); });
          const batch = page.locator(".comic-edit-card").filter({ has: page.getByRole("heading", { name: "批量生成进度" }) });
          await batch.getByText("图片已入库", { exact: true }).nth(1).waitFor();
          assert.equal(generation.counts.submits, original + 2);
          await page.getByRole("img", { name: "首帧图片" }).waitFor();
          await page.getByRole("button", { name: "确认此首帧" }).click();
          await page.getByText("已确认首帧", { exact: true }).waitFor();
          await page.reload();
          await steps.getByRole("button", { name: /生成/ }).click();
          await page.getByText("已确认首帧", { exact: true }).waitFor();

          await page.getByRole("button", { name: "角色素材库", exact: true }).click();
          await page.getByRole("button", { name: "W3 角色", exact: true }).click();
          await page.getByRole("button", { name: "表情", exact: true }).click();
          await page.getByRole("button", { name: "生成表情", exact: true }).click();
          const expressionPicker = page.getByRole("dialog", { name: "生成表情", exact: true });
          await expressionPicker.getByLabel("表情", { exact: true }).selectOption("smile");
          await expressionPicker.getByRole("button", { name: "预览费用", exact: true }).click();
          await fee.getByRole("button", { name: "确认费用并生成" }).click();
          await page.getByRole("img", { name: "微笑" }).waitFor();
          assert.equal(generation.counts.submits, original + 3);
          console.log("PASS W5 Web: cancel zero submits, batch pricing, double click, private previews, durable approval and generated expression");

          await page.getByRole("button", { name: "素材库", exact: true }).click();
          await page.evaluate(() => localStorage.setItem("lot:language", "en"));
          await page.setViewportSize({ width: 390, height: 844 });
          await page.reload();
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          await page.getByRole("button", { name: "Generate asset image", exact: true }).click();
          const materialPicker = page.getByRole("dialog", { name: "Generate asset image", exact: true });
          await materialPicker.locator('input[name="name"]').fill("W5 Web Station");
          await materialPicker.locator('textarea[name="prompt"]').fill("An empty rainy train station");
          await materialPicker.locator('select[name="style"]').selectOption("webtoon");
          await materialPicker.getByText(/Reference images.*4/).click();
          await materialPicker.getByRole("checkbox", { name: /W3 夜景/ }).check();
          assert.ok(await materialPicker.evaluate((element: HTMLElement) => element.getBoundingClientRect().width < innerWidth));
          await materialPicker.getByRole("button", { name: "Preview cost", exact: true }).click();
          const assetQuote = page.getByRole("dialog");
          await assetQuote.getByText(/fixture-image/).waitFor();
          assert.equal(generation.counts.submits, original + 3);
          await assetQuote.getByRole("button", { name: /Confirm.*generate/i }).click();
          await page.getByRole("img", { name: "W5 Web Station" }).waitFor();
          assert.equal(generation.counts.submits, original + 4);

          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.goto(deepLink);
          await steps.getByRole("button", { name: /分镜/ }).click();
          await page.getByRole("button", { name: "生成道具图", exact: true }).click();
          await page.getByLabel("素材名称").fill("W5 分镜道具");
          await page.getByLabel("画面描述").fill("一把铜钥匙");
          await page.getByRole("dialog").getByRole("button", { name: "预览费用", exact: true }).click();
          await fee.getByRole("button", { name: "确认费用并生成" }).click();
          await page.getByRole("button", { name: "绑定到此分镜", exact: true }).click();
          await page.locator(".comic-ref-chip").getByText(/W5 分镜道具/).waitFor();
          assert.equal(generation.counts.submits, original + 5);
          console.log("PASS image assets Web: English dark mobile material form, image reference, pricing, and storyboard result binding");
          await page.goto(deepLink);
        }

        if (generation && videoEpisode) {
          await page.getByRole("button", { name: "历史成片", exact: true }).click();
          await page.getByRole("heading", { name: "历史成片", exact: true }).waitFor();
          await page.locator('input[name="seriesQuery"]').fill("W6 video fixture");
          await page.locator('select[name="adopted"]').selectOption("true");
          await Promise.all([
            page.waitForResponse((response: { url(): string; ok(): boolean }) =>
              response.ok() && /\/comic-drama\/(clips|videos)\?.*adopted=true/.test(response.url())),
            page.getByRole("button", { name: "筛选", exact: true }).click(),
          ]);
          const adopted = page.locator(".comic-video-card").filter({ hasText: /W6 video fixture.*版本 1 · 已采用/ });
          await adopted.getByText(/W6 video fixture.*版本 1 · 已采用/).waitFor();
          const open = adopted.getByRole("button", { name: "打开对应分镜" });
          await open.click();
          await page.waitForURL("**/series/" + videoEpisode);
          await page.getByLabel("视频生成方式", { exact: true }).waitFor();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          await page.getByRole("button", { name: "整集费用预估", exact: true }).click();
          const budget = page.getByRole("dialog", { name: "整集费用预估" });
          await budget.getByText("可估积分小计", { exact: true }).waitFor();
          await budget.getByText("补充制作计划与重做项", { exact: true }).click();
          await budget.getByLabel("未命中缓存的配音（句）", { exact: true }).fill("3");
          await budget.getByRole("button", { name: "重新估算", exact: true }).click();
          const speechBudget = budget.getByRole("listitem").filter({ hasText: "新配音" });
          await speechBudget.getByText("按网关账单计费", { exact: true }).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          await budget.getByRole("button", { name: "关闭", exact: true }).click();
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.getByLabel("为已采用的分镜生成新版").check();
          const beforeVideo = generation.video.submitted.length;
          const previewVideo = page.getByRole("button", { name: "预览视频费用", exact: true });
          const fee = page.getByRole("dialog", { name: "生成费用预览" });
          await previewVideo.click();
          await fee.getByText(/4 秒视频/).waitFor();
          await fee.getByRole("button", { name: "取消", exact: true }).click();
          assert.equal(generation.video.submitted.length, beforeVideo);
          await previewVideo.click();
          generation.video.creditBalances.set("W6 ready", 80);
          await fee.getByRole("button", { name: "确认费用并生成", exact: true }).click();
          const creditWarning = page.getByRole("region", { name: "视频积分检查" });
          await creditWarning.getByText("当前可用 560.00 积分，预计需要 700.00 积分").waitFor();
          assert.equal(generation.video.submitted.length, beforeVideo);
          await creditWarning.getByRole("button", { name: "去充值", exact: true }).click();
          const topup = page.getByRole("dialog", { name: "积分充值" });
          await topup.getByRole("button", { name: "关闭", exact: true }).click();
          generation.video.creditBalances.set("W6 ready", 100);
          await creditWarning.getByRole("button", { name: "重新检查积分", exact: true }).click();
          const newest = page.locator(".comic-video-card").filter({ hasText: "版本 2" });
          await newest.getByText("视频已入库", { exact: true }).waitFor();
          await newest.getByRole("button", { name: "采用此版本", exact: true }).click();
          await newest.getByText(/版本 2 · 已采用/).waitFor();
          assert.equal(generation.video.submitted.length, beforeVideo + 1);
          const players = page.locator(".comic-video-card video");
          assert.equal(await players.count(), 0);
          await newest.getByRole("button", { name: "预览视频", exact: true }).click();
          await newest.locator("video").evaluate((player: HTMLVideoElement) => player.play());
          await page.waitForFunction(() => {
            const player = document.querySelector<HTMLVideoElement>(".comic-video-card video");
            return player?.videoWidth === 320 && player.duration === 4 && player.currentTime > 0;
          });
          const previousPlayer = await newest.locator("video").elementHandle();
          assert.ok(previousPlayer);
          const older = page.locator(".comic-video-card").filter({ hasText: "版本 1" });
          await older.getByRole("button", { name: "预览视频", exact: true }).click();
          await older.locator("video").waitFor();
          assert.equal(await players.count(), 1);
          assert.equal(await newest.locator("video").count(), 0);
          assert.ok(await previousPlayer.evaluate((player: HTMLVideoElement) => player.paused && !player.hasAttribute("src")));
          await previousPlayer.dispose();
          await older.getByRole("button", { name: "关闭预览", exact: true }).click();
          assert.equal(await players.count(), 0);
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            newest.getByRole("button", { name: "下载视频", exact: true }).click(),
          ]);
          assert.equal(download.suggestedFilename(), "comic-v2.mp4");
          await newest.getByRole("button", { name: "截帧另存", exact: true }).click();
          const frame = page.getByRole("dialog", { name: "截帧另存", exact: true });
          await frame.getByLabel("素材名称").fill("W6 界面截帧");
          await frame.getByRole("button", { name: "保存", exact: true }).click();
          await newest.getByText("已保存截帧", { exact: true }).waitFor();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (process.env.COMIC_VIDEO_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_VIDEO_SCREENSHOT, fullPage: true });
          await newest.getByRole("button", { name: "选作剪辑片源", exact: true }).click();
          await page.waitForURL(/\/editor\/sources\/[a-f0-9-]+$/);
          const secondSource = page.url();
          await page.reload();
          await page.getByRole("heading", { name: "剪辑片源预览", exact: true }).waitFor();
          await page.locator(".comic-editor-source").getByText(/W6 video fixture.*版本 2 · 已采用/).waitFor();
          await page.waitForFunction(() => document.querySelector<HTMLVideoElement>(".comic-editor-source video")?.videoWidth === 320);
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (process.env.COMIC_EDITOR_SOURCE_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_EDITOR_SOURCE_SCREENSHOT, fullPage: true });
          await page.getByRole("button", { name: "历史成片", exact: true }).click();
          await page.locator(".comic-video-card").filter({ hasText: "W6 video fixture" }).filter({ hasText: "版本 1" })
            .filter({ hasText: "W6 ready" }).getByRole("button", { name: "选作剪辑片源", exact: true }).click();
          await page.locator(".comic-editor-source").getByText(/W6 video fixture.*版本 1/).waitFor();
          assert.notEqual(page.url(), secondSource, "selection is the exact version");
          await page.getByRole("button", { name: "选择其他片源", exact: true }).click();
          await page.getByRole("heading", { name: "选择剪辑片源", exact: true }).waitFor();
          await page.goto(deepLink);
          await page.setViewportSize({ width: 1440, height: 900 });
          console.log("PASS W6 Web: adopted filter, reopen clip, video quote cancel, regeneration, playback, adoption and frame save");
          console.log("PASS budget and credit Web: narrow dark budget, low balance notice, recharge entry and recheck");
          console.log("PASS W7 Web: workspace and history selection, exact-version reload, and narrow editing preview");
        }

        const editLink = base + "/comic-drama/editor/" + editFixture.projectId;
        const saveEdit = async () => {
          const [response] = await Promise.all([
            page.waitForResponse((response: { url(): string; request(): { method(): string } }) =>
              response.url().endsWith("/api/comic-drama/edits/" + editFixture.projectId) && response.request().method() === "PATCH"),
            page.getByRole("button", { name: "保存工程", exact: true }).click(),
          ]);
          assert.equal(response.status(), 200, await response.text());
          await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
        };
        await page.goto(editLink);
        await page.getByRole("heading", { name: "W8 预告", exact: true }).waitFor();
        await page.getByText("总时长 10.6 秒", { exact: true }).waitFor();
        await page.waitForFunction(() => document.querySelector<HTMLVideoElement>(".comic-timeline-player video")?.videoWidth === 320);
        await page.getByRole("button", { name: "添加片源", exact: true }).click();
        await page.locator(".comic-video-card").filter({ hasText: "W8 跨集素材" }).filter({ hasText: "版本 1" })
          .getByRole("button", { name: "选作剪辑片源", exact: true }).click();
        await page.getByLabel("入点（秒）", { exact: true }).fill("0.4");
        await page.getByLabel("出点（秒）", { exact: true }).fill("7.6");
        await page.getByRole("button", { name: "应用裁切", exact: true }).click();
        await page.getByText("总时长 17.8 秒", { exact: true }).waitFor();
        await saveEdit();
        await page.reload();
        await page.getByText("总时长 17.8 秒", { exact: true }).waitFor();
        assert.equal(await page.locator(".comic-video-track li").count(), 3);
        await page.getByRole("button", { name: "下一片段", exact: true }).click();
        await page.getByText("片段 2 / 3", { exact: true }).waitFor();
        await page.waitForFunction(() => {
          const player = document.querySelector<HTMLVideoElement>(".comic-timeline-player video");
          return player?.videoWidth === 320 && Math.abs(player.currentTime - 0.4) < 0.05;
        });
        await page.locator(".comic-track-label").nth(2).click();
        await page.getByRole("button", { name: "替换为采用版（版本 2）", exact: true }).click();
        const replaceEdit = page.getByRole("dialog", { name: "替换为采用版（版本 2）", exact: true });
        assert.equal(await replaceEdit.getByLabel("出点（秒）").inputValue(), "5");
        await replaceEdit.getByRole("button", { name: "取消", exact: true }).click();
        await page.locator(".comic-track-label").first().click();
        const line = page.locator(".comic-dialogue-line").filter({ hasText: "第二句台词" });
        await line.getByRole("button", { name: "合成此句", exact: true }).click();
        await line.getByText("已复用缓存", { exact: true }).waitFor();
        await line.getByRole("button", { name: "加入配音轨", exact: true }).click();
        await saveEdit();
        await page.reload();
        await line.getByRole("button", { name: "移除配音", exact: true }).waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if (process.env.COMIC_EDIT_SCREENSHOT) await page.screenshot({ path: process.env.COMIC_EDIT_SCREENSHOT, fullPage: true });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(base + "/comic-drama/editor/sources/" + editFixture.a1.takeId);
        await page.getByRole("button", { name: "以此片源创建工程", exact: true }).click();
        const newEdit = page.getByRole("dialog", { name: "新建剪辑工程", exact: true });
        await newEdit.getByLabel("工程名称").fill("W8 界面工程");
        await newEdit.getByRole("button", { name: "创建工程", exact: true }).click();
        await page.getByRole("heading", { name: "W8 界面工程", exact: true }).waitFor();
        await page.getByText("总时长 6 秒", { exact: true }).waitFor();
        const editWindow = await context.newPage();
        try {
          await editWindow.goto(page.url());
          await editWindow.getByLabel("工程名称").fill("W8 自动保存");
          await editWindow.getByRole("heading", { name: "W8 自动保存", exact: true }).waitFor();
          await page.getByLabel("工程名称").fill("W8 保留本地改动");
          await page.getByRole("alert").filter({ hasText: "其他窗口已保存工程，本地修改仍在本页" }).waitFor();
          assert.equal(await page.getByLabel("工程名称").inputValue(), "W8 保留本地改动");
          page.once("dialog", (dialog: { accept(): Promise<void> }) => { void dialog.accept(); });
          await page.getByRole("button", { name: "重新读取工程", exact: true }).click();
          await page.getByRole("heading", { name: "W8 自动保存", exact: true }).waitFor();
        } finally { await editWindow.close(); }
        console.log("PASS W8 Web: exact source, trim, preview, cached speech, replacement confirmation, autosave, conflict and dark mobile");
        await page.goto(deepLink);

        let w9EditLink: string | undefined;
        if (pauseRender) {
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
          assert.equal(await page.getByText("拆分镜差异样例").count(), 0);
          assert.equal(await page.getByLabel("剧本正文").inputValue(), "雨夜的便利店仍在营业。");
          await page.goto(base + "/comic-drama/editor/sources/" + editFixture.a1.takeId);
          await page.getByRole("button", { name: "以此片源创建工程", exact: true }).click();
          const createFilm = page.getByRole("dialog", { name: "新建剪辑工程", exact: true });
          await createFilm.getByLabel("工程名称").fill("W9 界面成片");
          await createFilm.getByRole("button", { name: "创建工程", exact: true }).click();
          await page.getByRole("heading", { name: "W9 界面成片", exact: true }).waitFor();
          w9EditLink = page.url();
          await page.getByRole("button", { name: "添加片源", exact: true }).click();
          await page.locator(".comic-video-card").filter({ hasText: "W8 跨集素材" }).filter({ hasText: "版本 1" })
            .getByRole("button", { name: "选作剪辑片源", exact: true }).click();
          await page.getByLabel("入点（秒）", { exact: true }).fill("0.4");
          await page.getByLabel("出点（秒）", { exact: true }).fill("7.6");
          await page.getByRole("button", { name: "应用裁切", exact: true }).click();
          await page.getByLabel("入场转场", { exact: true }).selectOption("crossfade");
          await page.getByRole("button", { name: "应用片段设置", exact: true }).click();
          await page.getByText("总时长 12.7 秒", { exact: true }).waitFor();
          const tracks = page.locator(".comic-multitrack");
          assert.equal(await tracks.locator(".comic-track-row").count(), 5);
          await tracks.getByRole("button", { name: "添加音乐", exact: true }).click();
          await tracks.locator(".comic-track-picker li").filter({ hasText: "W9 配乐样例" }).getByRole("button", { name: "添加到轨道" }).click();
          const trackInspector = tracks.locator(".comic-track-inspector");
          await trackInspector.getByLabel("循环").check();
          await trackInspector.getByLabel("时长（秒）", { exact: true }).fill("12.7");
          await trackInspector.getByLabel("淡出（秒）", { exact: true }).fill("0.3");
          await trackInspector.getByRole("button", { name: "应用轨道设置", exact: true }).click();
          await tracks.getByRole("button", { name: "添加音效", exact: true }).click();
          await tracks.locator(".comic-track-picker li").filter({ hasText: "W9 音效样例" }).getByRole("button", { name: "添加到轨道" }).click();
          await trackInspector.getByLabel("时间锚点", { exact: true }).selectOption({ label: "片段 2" });
          await trackInspector.getByLabel("偏移（秒）", { exact: true }).fill("0.25");
          await trackInspector.getByRole("button", { name: "应用轨道设置", exact: true }).click();
          await tracks.getByRole("slider", { name: "定位播放位置", exact: true }).press("Home");
          await tracks.getByRole("textbox", { name: "字幕文字", exact: true }).fill("W9 字幕");
          await tracks.getByRole("button", { name: "在播放头添加字幕", exact: true }).click();
          await page.locator(".comic-preview-caption").getByText("W9 字幕", { exact: true }).waitFor();
          await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
          await page.reload();
          await tracks.locator(".comic-track-lane[data-track=music] button").waitFor();
          await tracks.locator(".comic-track-lane[data-track=sfx] button").waitFor();
          await tracks.locator(".comic-track-lane[data-track=subtitles] button").waitFor();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (process.env.COMIC_TRACKS_SCREENSHOT) await tracks.screenshot({ path: process.env.COMIC_TRACKS_SCREENSHOT });
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.getByRole("button", { name: "导出 MP4", exact: true }).click();
          await page.getByText("导出完成", { exact: true }).waitFor({ timeout: 60_000 });
          await page.getByRole("button", { name: "播放导出成片", exact: true }).click();
          await page.waitForFunction(() => {
            const player = document.querySelector<HTMLVideoElement>(".comic-render-panel video");
            return player?.videoHeight === 1920 && Math.abs(player.duration - 12.7) < 0.04;
          });
          await page.evaluate(() => localStorage.setItem("lot:language", "en"));
          await page.reload();
          await page.getByRole("heading", { name: "Project timeline", exact: true }).waitFor();
          await page.getByRole("button", { name: "Export MP4", exact: true }).waitFor();
          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.goto(deepLink);
          console.log("PASS W9 Web: example diff, five tracks, anchored audio, captions, 12.7s export, private playback, dark mobile and English");

          await page.goto(w9EditLink!);
          const exports = page.locator(".comic-export-history li");
          const firstDownload = await Promise.all([
            page.waitForEvent("download"), exports.first().getByRole("button", { name: "下载 MP4", exact: true }).click(),
          ]).then(([download]) => download);
          assert.match(firstDownload.suggestedFilename(), /^comic-[a-f0-9-]+\.mp4$/);
          const originalName = firstDownload.suggestedFilename();
          const originalBytes = await readFile(await firstDownload.path());
          assert.equal(originalBytes.toString("ascii", 4, 8), "ftyp");
          const unblock = pauseRender.pause();
          try {
            await page.getByRole("button", { name: "导出 MP4", exact: true }).click();
            await exports.first().getByText("正在合成", { exact: true }).waitFor();
            assert.equal(await exports.first().getByRole("button", { name: "删除导出", exact: true }).count(), 0);
            await page.locator(".comic-track-lane[data-track=subtitles] button").click();
            const caption = page.locator(".comic-track-inspector");
            await caption.getByLabel("字幕文字", { exact: true }).fill("W10 新版字幕");
            await caption.getByRole("button", { name: "应用轨道设置", exact: true }).click();
            await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
            page.once("dialog", (dialog: { accept(): Promise<void> }) => { void dialog.accept(); });
            await exports.first().getByRole("button", { name: "取消导出", exact: true }).click();
            await exports.first().getByText("已取消", { exact: true }).waitFor();
          } finally { unblock(); }
          // Recovery stays on the cancelled row's saved revision.
          const pendingBody = await exports.first().innerText();
          const listing = await app.request(COMIC_DRAMA_API_ROOT + "/renders?editId=" + new URL(w9EditLink!).pathname.split("/").at(-1),
            { headers: { Authorization: "Bearer fixture-one" } });
          const recoveringId = (await listing.json() as { entries: { id: string }[] }).entries[0].id;
          for (let i = 0; i < 100 && !await pauseRender.queue.canResumePersisted(recoveringId); i++) await new Promise(resolve => setTimeout(resolve, 25));
          await exports.first().getByRole("button", { name: "用原修订恢复", exact: true }).click();
          await exports.first().getByText("导出完成", { exact: true }).waitFor({ timeout: 75_000 });
          assert.match(await exports.first().innerText(), new RegExp(pendingBody.match(/导出修订 \d+/)?.[0] ?? "missing revision"));
          await page.getByRole("button", { name: "导出 MP4", exact: true }).click();
          await exports.nth(2).waitFor();
          await exports.first().getByText("导出完成", { exact: true }).waitFor({ timeout: 75_000 });
          assert.equal(await exports.count(), 3);
          const downloadCopy = await Promise.all([
            page.waitForEvent("download"), exports.last().getByRole("button", { name: "下载 MP4", exact: true }).click(),
          ]).then(([download]) => download);
          assert.equal(downloadCopy.suggestedFilename(), originalName);
          assert.deepEqual(await readFile(await downloadCopy.path()), originalBytes);
          await exports.first().getByRole("button", { name: "播放导出成片", exact: true }).click();
          const exportPlayer = page.locator(".comic-render-panel video");
          await exportPlayer.waitFor();
          page.once("dialog", (dialog: { dismiss(): Promise<void> }) => { void dialog.dismiss(); });
          await exports.first().getByRole("button", { name: "删除导出", exact: true }).click();
          assert.equal(await exports.count(), 3);
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => {
            document.documentElement.setAttribute("data-theme", "dark");
            localStorage.setItem("lot:language", "en");
          });
          await page.reload();
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          const deleteExport = exports.first().getByRole("button", { name: "Delete export", exact: true });
          await exportPlayer.waitFor({ state: "detached" });
          await exports.first().getByRole("button", { name: "Play exported video", exact: true }).click();
          await exportPlayer.waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          page.once("dialog", (dialog: { accept(): Promise<void> }) => { void dialog.accept(); });
          await deleteExport.click();
          await exportPlayer.waitFor({ state: "detached" });
          await exports.nth(2).waitFor({ state: "detached" });
          assert.equal(await exports.count(), 2);
          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.reload();
          await exports.nth(1).waitFor();
          assert.equal(await exports.count(), 2);
          await page.getByRole("navigation", { name: "漫剧工厂" }).getByRole("button", { name: "导出历史", exact: true }).click();
          await page.getByRole("heading", { name: "导出历史", exact: true }).waitFor();
          await page.locator(".comic-export-history li").filter({ hasText: "W9 导出验收" }).first().waitFor();
          await page.goto(deepLink);
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
          const directorPanel = page.locator(".comic-director");
          await directorPanel.getByRole("tab", { name: /剧本与拆分镜提案/ }).click();
          await directorPanel.getByLabel("剧本输入方式", { exact: true }).selectOption("file");
          await directorPanel.getByLabel("上传剧本文件", { exact: true }).setInputFiles({
            name: "fixture-script.txt", mimeType: "text/plain", buffer: Buffer.from("雨夜，便利店还开着。"),
          });
          await directorPanel.getByText("文件正文已载入", { exact: true }).waitFor();
          await directorPanel.getByRole("button", { name: "生成剧本提案", exact: true }).click();
          await directorPanel.getByRole("heading", { name: "建议剧本", exact: true }).waitFor();
          await directorPanel.getByText("有多个同名或别名候选", { exact: true }).waitFor();
          assert.equal(await page.getByLabel("剧本正文", { exact: true }).inputValue(), "雨夜的便利店仍在营业。");
          await page.setViewportSize({ width: 390, height: 844 });
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (process.env.COMIC_DIRECTOR_SCREENSHOT) await directorPanel.screenshot({ path: process.env.COMIC_DIRECTOR_SCREENSHOT });
          await page.setViewportSize({ width: 1440, height: 900 });
          page.once("dialog", (dialog: { accept(): Promise<void> }) => { void dialog.accept(); });
          await directorPanel.getByRole("button", { name: "采用剧本", exact: true }).click();
          await directorPanel.getByText("已采用剧本", { exact: true }).waitFor();
          assert.equal(await page.getByLabel("剧本正文", { exact: true }).inputValue(), directorDraft);
          await page.reload();
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
          await directorPanel.getByRole("tab", { name: /剧本与拆分镜提案/ }).click();
          await directorPanel.getByText("已采用剧本", { exact: true }).waitFor();
          await page.evaluate(() => localStorage.setItem("lot:language", "en"));
          await page.reload();
          await page.getByRole("navigation", { name: "Production steps" }).getByRole("button", { name: /Episode script/ }).click();
          await directorPanel.getByRole("tab", { name: /Script & breakdown proposals/ }).click();
          await directorPanel.getByText("Script adopted", { exact: true }).waitFor();
          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.goto(deepLink);
          console.log("PASS W10 Web: revision downloads after edits, cancellation and recovery, global history, director import, ambiguity and persisted approval");
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
          await directorPanel.getByRole("tab", { name: /剧本与拆分镜提案/ }).click();
          await directorPanel.getByLabel("导演任务", { exact: true }).selectOption("breakdown");
          await directorPanel.getByRole("button", { name: "生成拆分镜提案", exact: true }).click();
          await directorPanel.getByRole("heading", { name: "建议分镜", exact: true }).waitFor();
          page.once("dialog", (dialog: { accept(): Promise<void> }) => { void dialog.accept(); });
          await directorPanel.getByRole("button", { name: "只追加分镜", exact: true }).click();
          await directorPanel.getByText("已应用分镜", { exact: true }).waitFor();
          const casting = directorPanel.getByLabel("选择角色候选", { exact: true }).filter({ has: page.locator("option").filter({ hasText: "圆框眼镜" }) });
          assert.equal(await casting.locator("option").filter({ hasText: /^老板 · (圆框眼镜|左脸有疤) · [\da-f]{8}$/ }).count(), 2);
          const sends = generation!.counts.submits;
          await directorPanel.getByText("导演生成确认", { exact: true }).click();
          await directorPanel.getByRole("checkbox", { name: /W11 雨夜相逢/ }).check();
          await directorPanel.getByRole("button", { name: "预览生成费用（1）", exact: true }).click();
          await page.getByRole("dialog", { name: "生成费用预览" }).getByRole("button", { name: "取消", exact: true }).click();
          await page.reload();
          await page.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
          await directorPanel.getByText("导演生成确认", { exact: true }).click();
          await directorPanel.getByRole("button", { name: "查看费用确认", exact: true }).click();
          await page.getByRole("dialog", { name: "生成费用预览" }).getByRole("button", { name: "取消", exact: true }).click();
          assert.equal(generation!.counts.submits, sends);
          await page.evaluate(() => localStorage.setItem("lot:language", "id"));
          await page.reload();
          await page.getByRole("navigation", { name: "Tahap produksi" }).getByRole("button", { name: /Naskah/ }).click();
          await directorPanel.getByRole("tab", { name: /Proposal naskah & storyboard/ }).click();
          await directorPanel.getByRole("heading", { name: "Usulan pembagian adegan", exact: true }).waitFor();
          await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
          await page.goto(deepLink);
          console.log("PASS W11 Web: breakdown append, quote restored after reload, zero submissions, Indonesian director card");
        }

        const desktopBinary = process.env.COMIC_DRAMA_ELECTRON_PATH;
        if (desktopBinary) {
          const profile = await mkdtemp(join(tmpdir(), "comic-drama-desktop-"));
          try {
            const desktop = await _electron.launch({
              executablePath: desktopBinary,
              args: [fileURLToPath(new URL("../../desktop", import.meta.url)), `--user-data-dir=${profile}`, `--server-url=${base}`],
              env: { ...process.env, LOT_DESKTOP_DEV: "0" },
            });
            try {
              const desktopPage = await desktop.firstWindow();
              await desktop.context().route("**/api/comic-drama/**", (route: {
                continue(params: { headers: Record<string, string> }): Promise<void>;
                request(): { headers(): Record<string, string> };
              }) => route.continue({ headers: { ...route.request().headers(), authorization: "Bearer fixture-one" } }));
              await desktopPage.waitForURL(/http:\/\/127\.0\.0\.1:\d+/);
              await desktop.context().addInitScript(() => localStorage.setItem("lot:language", "zh"));
              await desktopPage.goto(new URL(new URL(deepLink).pathname, desktopPage.url()).href);
              await desktopPage.getByRole("heading", { name: "W2 浏览器剧集" }).waitFor();
              assert.ok(await desktopPage.evaluate(() => Boolean((window as unknown as { lotDesktop?: unknown }).lotDesktop)));
              assert.equal(await desktopPage.getByLabel("场景", { exact: true }).inputValue(), "本地冲突版本");
              await desktopPage.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /选角/ }).click();
              const desktopCast = desktopPage.locator(".comic-cast-card").filter({ hasText: "W3 角色" });
              await desktopCast.getByText(/版本 1/).waitFor();
              await desktopCast.getByText("角色库有更新", { exact: true }).waitFor();
              if (generation) {
                await desktopPage.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /生成/ }).click();
                await desktopPage.getByText("已确认首帧", { exact: true }).waitFor();
                await desktopPage.waitForFunction(() => Array.from(document.images).some(img => img.alt === "首帧图片" && img.naturalWidth === 480));
                console.log("PASS W5 Electron: signed generated first frame and persisted approval");
              }
              if (videoEpisode) {
                await desktopPage.getByRole("button", { name: "历史成片", exact: true }).click();
                const card = desktopPage.locator(".comic-video-card").filter({ hasText: "W6 video fixture" }).filter({ hasText: "版本 2 · 已采用" });
                await card.getByRole("button", { name: "预览视频", exact: true }).click();
                await card.locator("video").evaluate((player: HTMLVideoElement) => player.play());
                await desktopPage.waitForFunction(() => {
                  const player = document.querySelector<HTMLVideoElement>(".comic-video-card video");
                  return player?.videoWidth === 320 && player.currentTime > 0;
                });
                await card.getByRole("button", { name: "关闭预览", exact: true }).click();
                assert.equal(await card.locator("video").count(), 0);
                await card.getByRole("button", { name: "选作剪辑片源", exact: true }).click();
                await desktopPage.waitForURL(/\/editor\/sources\/[a-f0-9-]+$/);
                await desktopPage.reload();
                await desktopPage.getByRole("heading", { name: "剪辑片源预览", exact: true }).waitFor();
                await desktopPage.waitForFunction(() => document.querySelector<HTMLVideoElement>(".comic-editor-source video")?.videoWidth === 320)
                  .catch(async (error: unknown) => {
                    console.error("W7 desktop source preview did not load", { body: (await desktopPage.locator("body").innerText()).slice(-850) });
                    throw error;
                  });
                console.log("PASS W6 Electron: history and signed video playback");
                console.log("PASS W7 Electron: exact editing source deep link and video playback after reload");
              }
              await desktopPage.goto(new URL(new URL(editLink).pathname, desktopPage.url()).href);
              await desktopPage.getByRole("heading", { name: "W8 预告", exact: true }).waitFor();
              await desktopPage.getByText("总时长 17.8 秒", { exact: true }).waitFor();
              await desktopPage.waitForFunction(() => document.querySelector<HTMLVideoElement>(".comic-timeline-player video")?.videoWidth === 320);
              console.log("PASS W8 Electron: persisted edit deep link, cross-episode timeline and signed video preview");
              if (w9EditLink) {
                await desktopPage.goto(new URL(new URL(w9EditLink).pathname, desktopPage.url()).href);
                await desktopPage.getByRole("heading", { name: "工程时间线", exact: true }).waitFor();
                assert.equal(await desktopPage.locator(".comic-track-row").count(), 5);
                await desktopPage.locator(".comic-track-lane[data-track=music] button").waitFor();
                await desktopPage.locator(".comic-preview-caption").getByText("W10 新版字幕", { exact: true }).waitFor();
                await desktopPage.getByRole("button", { name: "导出 MP4", exact: true }).waitFor();
                console.log("PASS W9 Electron: saved five-track timeline, caption overlay and export action");
                await desktopPage.getByRole("navigation", { name: "漫剧工厂" }).getByRole("button", { name: "导出历史", exact: true }).click();
                await desktopPage.getByRole("heading", { name: "导出历史", exact: true }).waitFor();
                await desktopPage.locator(".comic-export-history li").first().getByRole("button", { name: "下载 MP4", exact: true }).waitFor();
                await desktopPage.goto(new URL(new URL(deepLink).pathname, desktopPage.url()).href);
                await desktopPage.getByRole("navigation", { name: "制作步骤" }).getByRole("button", { name: /剧本/ }).click();
                await desktopPage.locator(".comic-director").getByRole("tab", { name: /剧本与拆分镜提案/ }).click();
                await desktopPage.locator(".comic-director").getByText("已应用分镜", { exact: true }).waitFor();
                console.log("PASS W10 Electron: export history with download, saved director proposal and applied script");
              }
              await desktopPage.getByRole("button", { name: "素材库", exact: true }).click();
              await desktopPage.waitForFunction(() => Array.from(document.images).some(img => img.alt === "W3 夜景" && img.naturalWidth === 480));
              const desktopCard = desktopPage.locator(".comic-library-card").filter({ hasText: "W3 夜景" });
              await desktopCard.getByRole("button", { name: "版本历史" }).click();
              const desktopVersions = desktopPage.getByRole("dialog", { name: "版本历史" });
              await desktopVersions.getByRole("button", { name: "查看原件" }).first().click();
              const desktopOriginal = desktopPage.getByRole("dialog", { name: "查看原件" });
              await desktopPage.waitForFunction(() => {
                const img = document.querySelector<HTMLImageElement>(".comic-media-viewer img");
                return Boolean(img && img.complete && img.naturalWidth > 0);
              });
              await desktopOriginal.getByRole("button", { name: "关闭", exact: true }).click();
              await desktopVersions.getByRole("button", { name: "关闭", exact: true }).click();
              console.log("PASS W2–W4 Electron: preload, deep link, locked cast snapshot, in-app original viewer and signed media preview through loopback");
            } finally { await desktop.close(); }
          } finally { await rm(profile, { recursive: true, force: true }); }
        }
        for (const [locale, label, casting, generate, firstFrame] of [
          ["en", "Scene", "Add a character to the clip", "Generate", "Generate first frames"],
          ["id", "Adegan", "Tambahkan karakter ke klip", "Buat", "Buat bingkai awal"],
        ]) {
          await page.evaluate((next: string) => localStorage.setItem("lot:language", next), locale);
          await page.reload();
          await page.getByLabel(label, { exact: true }).waitFor();
          await page.getByLabel(casting, { exact: true }).waitFor();
          if (generation) {
            await page.locator(".comic-steps").getByRole("button", { name: new RegExp(generate) }).click();
            await page.getByRole("heading", { name: firstFrame, exact: true }).waitFor();
          }
        }
        await page.evaluate(() => localStorage.setItem("lot:language", "zh"));
        enabled = false;
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(deepLink);
        await page.waitForURL("**/assistant");
        await page.getByRole("tab", { name: "漫剧工厂", exact: true }).click();
        await page.getByText("即将开放", { exact: true }).waitFor();
        assert.deepEqual(errors, []);
        console.log("PASS W2 Web: entry, create, two clips, reorder, save, switch, reload, two-window conflict recovery, mobile and flag-off");
      } finally { await browser.close(); }
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }
} finally {
  await generation?.close();
  await pool.end();
  await rm(fixtureMediaDir, { recursive: true, force: true });
}
