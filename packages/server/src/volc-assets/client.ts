import { createHash, createHmac } from "node:crypto";

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function readId(result: Record<string, unknown> | undefined): string {
  const id = result?.Id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error("火山素材接口未返回有效 ID");
  return id;
}

export type VolcAssetType = "Image" | "Video" | "Audio";
export function assetType(mime: string): VolcAssetType | undefined {
  if (mime.startsWith("image/")) return "Image";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Audio";
}

export class VolcAssetRequestError extends Error {
  constructor(readonly status: number, readonly rejected: boolean, readonly missing = false) {
    super(`火山素材接口请求失败（HTTP ${status}）`);
  }
}

export interface VolcAssetSigningInput {
  host: string;
  action: string;
  body: string;
  accessKey: string;
  secretKey: string;
  region?: string;
  service?: string;
  version?: string;
  xDate?: string;
}

export interface SignedVolcAssetHeaders {
  url: string;
  headers: Record<string, string>;
  signature: string;
}

export function deriveVolcRegionFromHost(host: string): string {
  const match = /^[^.]+\.([a-z]{2}-[a-z0-9-]+)\.(?:volcengineapi|byteplusapi)\.com$/i.exec(host.trim());
  return match?.[1]?.toLowerCase() ?? "cn-beijing";
}

function sha256Hex(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

export function formatVolcXDate(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function signVolcAssetRequest(input: VolcAssetSigningInput): SignedVolcAssetHeaders {
  const host = input.host.trim();
  const region = input.region?.trim() || deriveVolcRegionFromHost(host);
  const service = input.service?.trim() || "ark";
  const version = input.version?.trim() || "2024-01-01";
  const xDate = input.xDate?.trim() || formatVolcXDate();
  const shortDate = xDate.slice(0, 8);
  const bodyHash = sha256Hex(input.body);
  const signedHeaders = "content-type;host;x-content-sha256;x-date";
  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-content-sha256:${bodyHash}\nx-date:${xDate}\n`;
  const canonicalQuery = `Action=${encodeURIComponent(input.action)}&Version=${encodeURIComponent(version)}`;
  const canonicalRequest = ["POST", "/", canonicalQuery, canonicalHeaders, signedHeaders, bodyHash].join("\n");
  const credentialScope = `${shortDate}/${region}/${service}/request`;
  const stringToSign = ["HMAC-SHA256", xDate, credentialScope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmacSha256(input.secretKey, shortDate);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");
  const authorization = `HMAC-SHA256 Credential=${input.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: `https://${host}/?${canonicalQuery}`,
    signature,
    headers: {
      "Content-Type": "application/json",
      Host: host,
      "X-Content-Sha256": bodyHash,
      "X-Date": xDate,
      Authorization: authorization,
    },
  };
}

export interface VolcAssetsClientOptions {
  baseUrl?: string;
  apiKey?: string;
  accessKey?: string;
  secretKey?: string;
  assetHost?: string;
  region?: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}

export class VolcAssetsClient {
  private readonly endpoint: string;
  private readonly iamHost?: string;
  private readonly accessKey?: string;
  private readonly secretKey?: string;
  private readonly region?: string;
  private readonly apiKey: string;
  private readonly signal: AbortSignal;
  private readonly fetchImpl: typeof fetch;

  constructor(
    baseUrlOrOpts: string | VolcAssetsClientOptions,
    apiKey = "",
    signal?: AbortSignal,
    fetchImpl = fetch,
  ) {
    if (typeof baseUrlOrOpts === "string") {
      const base = new URL(baseUrlOrOpts);
      if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error("火山素材网关地址配置无效");
      }
      this.endpoint = base.href.replace(/\/+$/, "").replace(/\/v1$/, "") + "/api/v3/assets";
      this.apiKey = apiKey;
      this.signal = signal ?? new AbortController().signal;
      this.fetchImpl = fetchImpl;
      return;
    }

    this.apiKey = baseUrlOrOpts.apiKey ?? "";
    this.accessKey = baseUrlOrOpts.accessKey?.trim() || undefined;
    this.secretKey = baseUrlOrOpts.secretKey?.trim() || undefined;
    this.region = baseUrlOrOpts.region?.trim() || undefined;
    this.signal = baseUrlOrOpts.signal;
    this.fetchImpl = baseUrlOrOpts.fetchImpl ?? fetch;

    if (this.accessKey && this.secretKey) {
      const rawHost = baseUrlOrOpts.assetHost?.trim() || "ark.cn-beijing.volcengineapi.com";
      const normalized = /^https?:\/\//i.test(rawHost) ? new URL(rawHost).host : rawHost.replace(/\/+$/, "");
      this.iamHost = normalized;
      this.endpoint = `https://${normalized}/`;
    } else {
      const base = new URL(baseUrlOrOpts.baseUrl ?? "");
      if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error("火山素材网关地址配置无效");
      }
      this.endpoint = base.href.replace(/\/+$/, "").replace(/\/v1$/, "") + "/api/v3/assets";
    }
  }

  private async request(action: string, payload: Record<string, unknown>) {
    const bodyJson = JSON.stringify(payload);
    let url = `${this.endpoint}?Action=${action}&Version=2024-01-01`;
    let headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` };
    if (this.iamHost && this.accessKey && this.secretKey) {
      const signed = signVolcAssetRequest({
        host: this.iamHost,
        action,
        body: bodyJson,
        accessKey: this.accessKey,
        secretKey: this.secretKey,
        region: this.region,
      });
      url = signed.url;
      headers = signed.headers;
    }
    const response = await this.fetchImpl(url, {
      method: "POST", redirect: "error",
      headers,
      body: bodyJson,
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(30_000)]),
    });
    const body = object(await response.json().catch(() => undefined));
    const metadata = object(body?.ResponseMetadata);
    const error = object(metadata?.Error);
    if (!response.ok || error || body?.success === false) {
      const rejected = Boolean(error && response.status < 500) || [400, 401, 403, 429].includes(response.status);
      const code = error?.Code;
      const missing = (response.status === 404 || response.status === 400) && typeof code === "string" && /(?:asset.*notfound|asset.*notexist)/i.test(code);
      throw new VolcAssetRequestError(response.status, rejected, missing);
    }
    if (!metadata && !object(body?.Result)) throw new Error("火山素材接口返回无效响应");
    return object(body?.Result);
  }

  private async find(action: "ListAssetGroups" | "ListAssets", name: string, groupId?: string) {
    const filter = { GroupType: "AIGC", ...(name.length <= 64 ? { Name: name } : {}), ...(groupId ? { GroupIds: [groupId] } : {}) };
    let nextToken: string | undefined;
    do {
      const page = await this.request(action, { Filter: filter, MaxResults: 100, ...(nextToken ? { NextToken: nextToken } : {}) });
      if (!Array.isArray(page?.Items)) throw new Error("火山素材接口未返回有效列表");
      const match = page.Items.map(object).find(entry => entry?.Name === name && (!groupId || entry.GroupId === groupId));
      if (match) return readId(match);
      const next = page.NextToken;
      if (next && next === nextToken) throw new Error("火山素材接口返回了重复的分页凭证");
      nextToken = typeof next === "string" ? next : undefined;
    } while (nextToken);
    return null;
  }

  findGroup(name: string) { return this.find("ListAssetGroups", name); }
  findAsset(name: string, groupId: string) { return this.find("ListAssets", name, groupId); }

  async createGroup(name: string) {
    return readId(await this.request("CreateAssetGroup", { Name: name, GroupType: "AIGC" }));
  }

  async createAsset(groupId: string, name: string, type: VolcAssetType, url: string) {
    return readId(await this.request("CreateAsset", { GroupId: groupId, Name: name, AssetType: type, URL: url }));
  }

  async status(remoteId: string) {
    const status = (await this.request("GetAsset", { Id: remoteId }))?.Status;
    if (status === "Active" || status === "Processing" || status === "Failed") return status;
    throw new Error("火山素材接口未返回有效状态");
  }

  async deleteAsset(remoteId: string) {
    try {
      if (!await this.request("DeleteAsset", { Id: remoteId })) throw new Error("火山素材接口未确认删除");
    }
    catch (error) {
      if (!(error instanceof VolcAssetRequestError && error.missing)) throw error;
    }
  }
}
