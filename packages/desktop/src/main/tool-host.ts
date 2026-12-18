import { ToolApprovals } from "./tool-approvals.js";
import { setTimeout as delay } from "node:timers/promises";
import { realpath } from "node:fs/promises";
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from "electron";
import { executeLocalTool } from "./local-tools.js";
import { findLocalShell } from "./local-shell.js";
import type { LocalToolRequest } from "../../../core/src/desktop/protocol.js";

interface Run {
  capability: string;
  controller: AbortController;
  operation?: { id: string; controller: AbortController };
  baseUrl: string;
  token: string;
  localToken?: string;
  attached: boolean;
}
export interface ToolHostContext {
  getWindow(): BrowserWindow | null;
  getServerUrl(): string | null;
  getToken?: () => string | null;
  getLocalToken?: () => string | undefined;
  getRendererOrigin(): string;
}

export class DesktopToolHost {
  readonly approvals = new ToolApprovals();
  private root: string | null = null;
  private runs = new Map<string, Run>();
  private generation = 0;
  private preparing = new Set<string>();
  private installingUpdate = false;
  lockForUpdate() {
    if (this.runs.size || this.preparing.size || this.installingUpdate) return false;
    this.installingUpdate = true;
    return true;
  }
  unlockUpdate() { this.installingUpdate = false; }
  constructor(private ctx: ToolHostContext) {}
  assertSender(event: IpcMainInvokeEvent) {
    const win = this.ctx.getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || new URL(event.senderFrame.url).origin !== this.ctx.getRendererOrigin()) throw new Error("Untrusted desktop sender");
  }
  async state(id: string | null = null) {
    const shell = await findLocalShell();
    return { permissionMode: this.approvals.mode(id), approvals: this.approvals.list(id), directory: this.root, shell: shell?.kind ?? null, activeRuns: this.runs.size };
  }
  async choose() {
    const win = this.ctx.getWindow();
    if (!win || this.runs.size || this.preparing.size) throw new Error("Stop local tasks before changing the directory");
    const generation = this.generation;
    const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"], title: "选择本地工作目录 / Choose local working directory" });
    if (!result.canceled && result.filePaths[0]) {
      const root = await realpath(result.filePaths[0]);
      if (generation !== this.generation || this.runs.size || this.preparing.size) throw new Error("Desktop state changed; select the directory again");
      if (this.root !== null) this.approvals.reset();
      this.root = root;
    }
    return this.state();
  }
  reset() {
    this.generation++;
    this.approvals.reset();
    this.root = null;
    for (const id of this.runs.keys()) this.finish(id);
  }
  /** Only the trusted webContents message POST receives a one-use capability.
   * Remove forged headers even for the trusted renderer. Never expose secrets
   * through preload, localStorage, SSE or persistent chat metadata. */
  attachHeader(url: string, webContentsId: number, method: string, headers: Record<string, string>): Record<string, string> {
    for (const key of Object.keys(headers)) if (key.toLowerCase() === "x-lot-desktop-capability") delete headers[key];
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
    if (parsed.origin !== this.ctx.getRendererOrigin() || webContentsId !== this.ctx.getWindow()?.webContents.id || method !== "POST" || !match) return headers;
    const run = this.runs.get(decodeURIComponent(match[1]));
    if (run && !run.attached) {
      headers["X-Lot-Desktop-Capability"] = run.capability;
      run.attached = true;
    }
    return headers;
  }
  private async request(run: Run, id: string, suffix: string, method = "GET", body?: unknown) {
    return fetch(`${run.baseUrl}/api/conversations/${encodeURIComponent(id)}/desktop-tools/${suffix}`, {
      method,
      redirect: "error",
      headers: {
        ...(run.localToken ? { "X-Lot-Local-Token": run.localToken } : {}),
        ...(run.token ? { Authorization: `Bearer ${run.token}` } : {}),
        "Content-Type": "application/json",
        "X-Lot-Desktop-Capability": run.capability,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([run.controller.signal, AbortSignal.timeout(10000)]),
    });
  }
  async prepare(id: string) {
    if (this.installingUpdate) throw new Error("An application update is being installed");
    if (!this.root) return false;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("Invalid conversation");
    if (this.runs.has(id) || this.preparing.has(id)) throw new Error("Local turn already active");
    const root = this.root;
    const generation = this.generation;
    const token = this.ctx.getToken?.() ?? "";
    const baseUrl = this.ctx.getServerUrl();
    if (!baseUrl) throw new Error("Configure the desktop server first");
    const run: Run = {
      capability: "", controller: new AbortController(), token, baseUrl, attached: false, localToken: this.ctx.getLocalToken?.(),
    };
    this.preparing.add(id);
    try {
      const shell = await findLocalShell();
      if (generation !== this.generation) throw new Error("Desktop authorization changed");
      const response = await this.request(run, id, "session", "POST", { version: 2, shell: shell?.kind ?? null });
      // Other specialized agents retain their established tool allowlists.
      if (response.status === 403) return false;
      if (!response.ok) throw new Error("Local tools connection failed. Check the server connection and version.");
      const data = await response.json() as { capability?: string; version?: number };
      if (!data.capability || !/^[a-f0-9]{64}$/.test(data.capability)) throw new Error("Invalid desktop capability");
      run.capability = data.capability;
      this.runs.set(id, run);
      if (data.version !== 2) { this.finish(id); throw new Error("Update the desktop server to support native local tools"); }
      if (generation !== this.generation) { this.finish(id); throw new Error("Desktop authorization changed"); }
      void this.poll(id, root, run);
      return true;
    } finally { this.preparing.delete(id); }
  }
  finish(id: string) {
    const run = this.runs.get(id);
    if (!run) return;
    this.runs.delete(id);
    run.operation?.controller.abort();
    run.controller.abort();
    // Best effort revocation; no retry and no credentials follow redirects.
    void fetch(`${run.baseUrl}/api/conversations/${encodeURIComponent(id)}/desktop-tools/session`, {
      method: "DELETE", redirect: "error",
      headers: {
        ...(run.localToken ? { "X-Lot-Local-Token": run.localToken } : {}),
        ...(run.token ? { Authorization: `Bearer ${run.token}` } : {}),
        "X-Lot-Desktop-Capability": run.capability,
      },
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  private async poll(id: string, root: string, run: Run) {
    try {
      while (!run.controller.signal.aborted) {
        const response = await this.request(run, id, "session");
        if (!response.ok) break;
        const data = await response.json() as { request: LocalToolRequest | null; activeRequestId: string | null };
        if (run.operation && data.activeRequestId !== run.operation.id) run.operation.controller.abort();
        if (data.request) {
          if (run.operation) throw new Error("Concurrent local request rejected");
          const operation = { id: data.request.id, controller: new AbortController() };
          run.operation = operation;
          // Poll independently while executing so server cancellation also kills
          // a command while it is waiting for approval or producing output.
          void this.execute(id, root, run, data.request, operation);
        }
        await delay(500, undefined, { signal: run.controller.signal });
      }
    } catch { /* Fail closed on disconnect; a write is never redelivered. */ }
    finally { if (this.runs.get(id) === run) this.finish(id); }
  }
  private async execute(id: string, root: string, run: Run, request: LocalToolRequest, operation: NonNullable<Run["operation"]>) {
    try {
      const signal = AbortSignal.any([run.controller.signal, operation.controller.signal]);
      const result = await executeLocalTool(root, request, signal, (detail, approvalSignal) =>
        this.approvals.request(id, request.name, detail, approvalSignal));
      if (!signal.aborted) {
        const response = await this.request(run, id, "result", "POST", { id: request.id, result });
        if (!response.ok) throw new Error("Local result was not accepted");
      }
    } catch { if (this.runs.get(id) === run) this.finish(id); }
    finally { if (run.operation === operation) run.operation = undefined; }
  }
}
