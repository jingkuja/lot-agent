import { DesktopToolHost } from "./tool-host.js";
import { DesktopUpdater } from "./updater.js";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { startBackend } from "./backend.js";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  Menu,
  MenuItemConstructorOptions,
  nativeImage,
  safeStorage,
  Tray,
  shell,
  dialog,
} from "electron";
import { normalizeServerUrl, readConfig, writeConfig, resolveServerUrl, tokenMatchesServer } from "./config-store.js";
import { setupDownloadManager } from "./download-manager.js";
import { registerIpc } from "./ipc.js";
import { probeServer, startLocalServer } from "./local-server.js";
import { SecureTokenStore, type TokenCipher } from "./secure-token.js";
import { classifyWindowOpen } from "./window-open.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(moduleDir, "../../../..");
app.setName("Lot Agent");

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Distinguishes "user closed the window" (hide to tray) from a real quit. */
let isQuitting = false;

// ── Single instance ───────────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  void app.whenReady().then(main).catch(error => {
    dialog.showErrorBox("Lot Agent", error instanceof Error ? error.message : "启动失败");
    app.quit();
  });
}

function tokenCipher(): TokenCipher {
  if (safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")) {
    return {
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (encrypted) => safeStorage.decryptString(encrypted),
    };
  }
  throw new Error("无法访问系统安全存储，请先解锁钥匙串或启用系统密钥服务");
}

function buildMenu(): void {
  const template: MenuItemConstructorOptions[] = [];
  if (process.platform === "darwin") {
    template.push({
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }
  template.push(
    { role: "editMenu" },
    {
      label: "视图",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" }
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupTray(): void {
  const iconFile = process.platform === "darwin" ? "tray-iconTemplate.png" : "tray-icon.png";
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, "icons", iconFile)
    : path.resolve(moduleDir, "../../build", iconFile);
  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    console.warn("[lot-agent] tray icon missing:", iconPath);
    return;
  }
  if (process.platform === "darwin") icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip("Lot Agent");

  const showWindow = () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  };
  tray.on("click", showWindow);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示窗口", click: showWindow },
      { type: "separator" },
      { label: "退出", click: () => app.quit() },
    ])
  );
}

async function main(): Promise<void> {
  const userData = app.getPath("userData");
  const configFile = path.join(userData, "config.json");
  let config = readConfig(configFile);
  const cipher = tokenCipher();
  const tokenStore = new SecureTokenStore(path.join(userData, "session-token"), cipher);
  const remote = resolveServerUrl({
    argv: process.argv, config,
    bundledDefault: process.env.LOT_DESKTOP_DEFAULT_SERVER_URL,
  });
  const backend = remote ? null : await startBackend({
    root: app.isPackaged ? path.join(process.resourcesPath, "runtime") : projectRoot,
    userData,
    cipher,
    onExit: () => {
      if (!isQuitting) dialog.showErrorBox("Lot Agent", "内置服务意外退出，请重新打开应用");
      app.quit();
    },
  });
  if (backend) {
    let stopped = false;
    app.on("before-quit", (event) => {
      if (stopped) return;
      event.preventDefault();
      void backend.close().then(() => { stopped = true; app.quit(); });
    });
  }
  let serverUrl = remote ?? backend!.url;
  if (!remote || !tokenMatchesServer(config, remote)) tokenStore.set(null);
  // Never persist an ephemeral local port or treat old auto-saved cloud
  // defaults as a request to send the user's data to a remote service.
  config = { ...config, remote: !!remote, serverUrl: remote ?? undefined, tokenServerUrl: remote ?? undefined };
  writeConfig(configFile, config);

  let rendererOrigin = "";
  const toolHost = new DesktopToolHost({
    getWindow: () => mainWindow,
    getServerUrl: () => serverUrl,
    getToken: () => tokenStore.get(),
    getLocalToken: () => serverUrl === backend?.url ? backend.token : undefined,
    getRendererOrigin: () => rendererOrigin,
  });
  app.on("before-quit", () => toolHost.reset());
  const updater = new DesktopUpdater({
    getWindow: () => mainWindow,
    lockForInstall: () => toolHost.lockForUpdate(),
    unlockInstall: () => { toolHost.unlockUpdate(); isQuitting = false; },
    beforeQuit: () => { isQuitting = true; toolHost.reset(); },
    quit: () => { isQuitting = true; app.quit(); },
  });
  await updater.initialize().catch(() => {});
  app.on("before-quit", () => updater.stop());

  const setServerUrl = async (
    raw: string
  ): Promise<{ ok: boolean; error?: string }> => {
    let url: string;
    try {
      url = normalizeServerUrl(raw);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (url === serverUrl) return { ok: true };
    const probe = await probeServer(url);
    if (!probe.ok) return probe;
    toolHost.reset();
    tokenStore.set(null);
    serverUrl = url;
    config = { ...config, remote: true, serverUrl: url, tokenServerUrl: url };
    writeConfig(configFile, config);
    await backend?.close();
    mainWindow?.webContents.reload();
    return { ok: true };
  };

  registerIpc({
    getWindow: () => mainWindow,
    tokenStore,
    toolHost,
    updater,
    getServerUrl: () => serverUrl,
    setServerUrl,
  });

  setupDownloadManager(() => mainWindow);

  buildMenu();

  // The same transport serves unpackaged development and installed builds.
  const session = randomBytes(32).toString("hex");
  const server = await startLocalServer({
    webDistDir: app.isPackaged ? path.join(process.resourcesPath, "web-dist") : path.join(projectRoot, "packages/web/dist"),
    getServerUrl: () => serverUrl,
    onServerUrlChange: setServerUrl,
    session,
    backend,
  });
  app.on("quit", () => void server.close());

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 700,
    title: "Lot Agent",
    show: false,
    // Matches the web light-theme --bg so the pre-paint flash is themed.
    backgroundColor: "#fffaf1",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const }
      : {}),
    ...(process.platform === "win32" ? { frame: false } : {}),
    webPreferences: {
      preload: path.join(moduleDir, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  // Close hides to the tray by default (config.minimizeToTray !== false);
  // the tray menu / Cmd+Q performs the real quit.
  mainWindow.on("close", (event) => {
    if (!isQuitting && config.minimizeToTray !== false) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on("maximize", () =>
    mainWindow?.webContents.send("lot:win:maximized", true)
  );
  mainWindow.on("unmaximize", () =>
    mainWindow?.webContents.send("lot:win:maximized", false)
  );
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  // Refocusing the window clears the attention indicator (badge/flashFrame).
  mainWindow.on("focus", () => {
    if (process.platform === "darwin") app.dock?.setBadge("");
    else mainWindow?.flashFrame(false);
  });

  const loadUrl = `http://127.0.0.1:${server.port}/`;
  console.log(`[lot-agent] loading ${loadUrl} (${remote ? "remote" : "local"})`);
  rendererOrigin = new URL(loadUrl).origin;
  mainWindow.webContents.session.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = toolHost.attachHeader(details.url, details.webContentsId ?? -1, details.method, details.requestHeaders);
    for (const key of Object.keys(headers)) {
      if (["x-lot-desktop-session", "x-lot-local-token"].includes(key.toLowerCase())) delete headers[key];
    }
    if (mainWindow && details.webContentsId === mainWindow.webContents.id && new URL(details.url).origin === rendererOrigin) {
      headers["X-Lot-Desktop-Session"] = session;
    }
    callback({ requestHeaders: headers });
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== rendererOrigin) event.preventDefault();
  });
  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (new URL(url).origin !== rendererOrigin) event.preventDefault();
  });
  mainWindow.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) toolHost.reset();
  });
  mainWindow.webContents.on("render-process-gone", () => toolHost.reset());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const decision = classifyWindowOpen(url, rendererOrigin);
    if (decision === "download") mainWindow?.webContents.downloadURL(url);
    else if (decision === "external") void shell.openExternal(url);
    return { action: "deny" };
  });
  await mainWindow.loadURL(loadUrl);
  await updater.ready().catch(() => {});

  setupTray();
}

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("activate", () => {
  mainWindow?.show(); // dock click after hide-to-tray
});
