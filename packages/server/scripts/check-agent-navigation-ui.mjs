/** Real Workspace UI with in-memory API fixtures; no user data or model calls.
 * PLAYWRIGHT_MODULE=/path/to/playwright node packages/server/scripts/check-agent-navigation-ui.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, writeFile, rm, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { createServer } = createRequire(resolve(root, "packages/web/package.json"))("vite");
const temp = await realpath(await mkdtemp(join(tmpdir(), "lot-agent-navigation-")));
let vite, browser, page;
const errors = [], writes = [], unexpectedRequests = [];
const screenshotDir = process.env.AGENT_SCREENSHOTS_DIR;

try {
  await writeFile(join(temp, "index.html"), '<div id="root"></div><script type="module" src="/main.tsx"></script>');
  await writeFile(
    join(temp, "main.tsx"),
    `import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { Workspace } from ${JSON.stringify(resolve(root, "packages/web/src/pages/Workspace.tsx"))};
    import { LanguageProvider } from ${JSON.stringify(resolve(root, "packages/web/src/i18n/index.tsx"))};
    import appIcon from ${JSON.stringify(resolve(root, "packages/web/src/assets/lot/app-icon.svg"))};
    import ${JSON.stringify(resolve(root, "packages/web/src/App.css"))};
    window.expectedAppIcon = appIcon;
    const modelCatalog = {
      llm: [{ id: 'test-llm', type: 'llm', provider: 'test' }],
      image: [{ id: 'gpt-image-1.5', type: 'image', provider: 'test' }],
      video: [{ id: 'doubao-seedance-2.0', type: 'video', provider: 'test' }],
    };
    createRoot(document.getElementById('root')!).render(
      <LanguageProvider><Workspace modelCatalog={modelCatalog} /></LanguageProvider>
    );`
  );
  vite = await createServer({
    configFile: false,
    root: temp,
    esbuild: { jsx: "automatic" },
    optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom", "react-markdown", "remark-gfm"] },
    resolve: {
      alias: {
        react: resolve(root, "packages/web/node_modules/react"),
        "react-dom": resolve(root, "packages/web/node_modules/react-dom"),
        "react-markdown": resolve(root, "packages/web/node_modules/react-markdown"),
        "remark-gfm": resolve(root, "packages/web/node_modules/remark-gfm"),
      },
    },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [root, temp] } },
  });
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => localStorage.setItem("lot:language", "zh"));
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));

  const agents = [
    ["general", "通用助手", "通用个人 AI 助手"],
    ["image", "图片生成", "文字描述生成配图与视觉画面"],
    ["video", "视频生成", "脚本/描述生成短视频"],
  ].map(([id, name, description], sortOrder) => ({ id, name, description, type: id, installed: true, sortOrder }));

  const conversations = [
    { id: "history-general", title: "general 历史记录", agent_id: "general", created_at: "2026-10-10T00:00:00Z", updated_at: "2026-10-10T00:00:00Z" },
    { id: "history-image", title: "image 历史记录", agent_id: "image", created_at: "2026-10-10T00:00:00Z", updated_at: "2026-10-10T00:00:00Z" },
    { id: "history-video", title: "video 历史记录", agent_id: "video", created_at: "2026-10-10T00:00:00Z", updated_at: "2026-10-10T00:00:00Z" },
  ];

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (!path.startsWith("/api/")) return route.continue();
    const json = (data) => route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
    if (request.method() !== "GET") writes.push({ path, body: request.postDataJSON() });
    if (path === "/api/public/product") return json({ globle: 1 });
    if (path === "/api/agents") return json(agents);
    if (path === "/api/tasks/fixture-task") return json({ id: "fixture-task", status: "running", progress: 25 });
    if (path === "/api/conversations/projects") return json([]);
    if (path === "/api/conversations") {
      if (request.method() === "POST") {
        const conv = { id: "new-chat", title: "新对话", agent_id: request.postDataJSON().agentId, created_at: "", updated_at: "" };
        conversations.unshift(conv);
        return json(conv);
      }
      return json({ items: conversations, nextCursor: null });
    }
    if (path.startsWith("/api/conversations/")) {
      const id = path.split("/")[3];
      if (path.endsWith("/generations")) {
        return json({ taskId: "fixture-task", userMessage: { id: "new-user" }, assistantMessage: { id: "new-generation", metadata: {} } });
      }
      const conv = conversations.find((c) => c.id === id);
      if (conv) {
        return json({
          ...conv,
          messages: [
            { id: `${id}-user`, role: "user", content: `${conv.agent_id} 之前的问题` },
            { id: `${id}-answer`, role: "assistant", content: `${conv.agent_id} 之前的回答` },
          ],
        });
      }
    }
    if (path === "/api/model-settings") {
      return json({ categories: [], providers: [], defaults: {} });
    }
    unexpectedRequests.push(path);
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });

  await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}`);
  const snap = async (name) => {
    if (!screenshotDir) return;
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, name), animations: "disabled" });
  };

  assert.match(await page.locator(".chat-empty-title").textContent(), /^(早上好|下午好|晚上好)，我是乐乐！$/);
  await page.locator(".chat-mascot").evaluate((image) => image.decode());
  const logo = page.locator(".sidebar-wordmark img");
  await logo.evaluate((image) => image.decode());
  assert.ok(await logo.evaluate((image) => image.getAttribute("src") === window.expectedAppIcon));
  const logoBox = await logo.boundingBox();
  assert.equal(logoBox.width, logoBox.height);
  assert.equal(await page.locator(".sidebar-new-chat-btn").isVisible(), true);
  assert.equal(await page.getByText("general 历史记录", { exact: true }).isVisible(), true);
  assert.equal(await page.getByText("image 历史记录", { exact: true }).isVisible(), true);
  assert.equal(await page.getByText("video 历史记录", { exact: true }).isVisible(), true);
  await snap("personal-home-light.png");

  await page.locator(".sidebar-nav-item", { hasText: "创建图片" }).click();
  assert.equal(await page.locator(".chat-empty-title").textContent(), "描述您想创作的画面");
  const input = page.locator("textarea");
  await input.fill("测试图片任务");
  const submitted = page.waitForResponse((response) => response.url().endsWith("/new-chat/generations"));
  await page.getByTitle("生成图片", { exact: true }).click();
  await submitted;
  assert.equal(writes.find((request) => request.path === "/api/conversations").body.agentId, "image");
  assert.equal(writes.find((request) => request.path.endsWith("/generations")).body.mediaType, "image");

  await page.locator(".sidebar-nav-item", { hasText: "创建视频" }).click();
  assert.equal(await page.locator(".chat-empty-title").textContent(), "描述您想生成的视频");
  await snap("video-mode-light.png");

  await page.getByText("general 历史记录", { exact: true }).click();
  await page.getByText("general 之前的回答", { exact: true }).waitFor();

  await page.getByLabel("更多菜单").click();
  const menu = page.getByRole("menu");
  assert.equal(await menu.getByRole("menuitem").count(), 1);
  await menu.getByRole("menuitem", { name: "文件管理", exact: true }).waitFor();
  await snap("account-menu-light.png");
  await page.locator(".account-language-row .language-select").selectOption("en");
  assert.equal(await page.locator(".sidebar-new-chat-btn").textContent(), "New chat");

  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await snap("dark-en.png");

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  assert.equal(await page.locator(".sidebar-expand").isVisible(), true);
  await page.locator(".sidebar-expand").click();
  await page.locator(".sidebar-new-chat-btn").click();
  assert.match(await page.locator(".chat-empty-title").textContent(), /Lele!/);
  await snap("home-en-dark.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".sidebar-expand").waitFor();
  await page.locator(".chat-quick-chip").first().waitFor();
  assert.ok(await page.locator(".chat-panel").evaluate((panel) => panel.scrollWidth <= panel.clientWidth));
  await snap("home-en-compact.png");

  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedRequests, []);
  console.log("PASS Lot Agent welcome, sidebar, mode switching, image submission, account menu and English dark and compact layouts.");
} catch (error) {
  console.error({ errors, unexpectedRequests, body: await page?.locator("body").innerText() });
  throw error;
} finally {
  await browser?.close();
  await vite?.close();
  await rm(temp, { recursive: true, force: true });
}
