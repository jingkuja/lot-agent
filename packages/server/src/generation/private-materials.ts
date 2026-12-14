import type { Context } from "hono";
import { SecretBox } from "../auth/secret-box.js";
import { GenerationError } from "./errors.js";

export interface PrivateMaterialAsset {
  id: string;
  user_id: string;
  storage_key: string;
  url: string;
  type: string;
  is_private?: boolean;
}

export interface PrivateMaterialOptions {
  masterKey?: string;
  now?: () => number;
  publicBaseUrl?: string;
  materialPath?: string;
  materialTtlMs?: number;
  localUserId?: string;
}

interface UploadLookup {
  getUploadByStorageKey(key: string): Promise<PrivateMaterialAsset | null | undefined>;
}
interface GeneratedLookup {
  /** A generated file (not an upload) stored under `key`. */
  getGeneratedByStorageKey(key: string): Promise<Pick<PrivateMaterialAsset, "user_id" | "storage_key" | "is_private"> | null | undefined>;
}

interface ImageReferenceLookup {
  getUploadByStorageKey(key: string): Promise<(PrivateMaterialAsset & { mime: string }) | null | undefined>;
  getGeneratedByStorageKey(key: string): Promise<{ user_id: string; mime: string; is_private?: boolean } | null | undefined>;
}

const TOKEN_PARAMETER = "material_token";
const TOKEN_TTL_MS = 10 * 60_000;
const UPLOAD_PATH = "/static/uploads/";
const PURPOSE = "marketing-material:v1";
const OUTPUT_PATH = "/static/assets/";
const OUTPUT_PURPOSE = "private-output:v1";
/** A made video is watched and scrubbed for a while; each Range request checks the same link. */
const OUTPUT_TTL_MS = 6 * 60 * 60_000;

const FILE_PURPOSE = "private-file:v1";
const FILE_URL = /^(.*\/static\/(documents|uploads)\/)([^/?#]+)(?:[?#].*)?$/;
/** Long enough for a page left open; each link is checked again on every read. */
export const FILE_LINK_TTL_MS = 6 * 60 * 60_000;
/** A message in another app cannot ask for a fresh link, so it has to last. */
export const SENT_FILE_LINK_TTL_MS = 7 * 24 * 60 * 60_000;
const SLIDE_PREVIEW = /^(.+)-slide-\d+\.png$/;

function safeKey(key: string): boolean {
  return !!key && key.length <= 500 && !/[\\/\u0000-\u001f\u007f]/.test(key) && !key.includes("..");
}

function publicBase(options: PrivateMaterialOptions): string {
  const value = options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? "";
  if (!value) return "";
  const base = new URL(value);
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new GenerationError("CONFIG_MISSING", "素材公网地址配置无效。");
  }
  return base.href.replace(/\/+$/, "");
}

function secretBox(options: PrivateMaterialOptions): SecretBox {
  const key = options.masterKey ?? process.env.SECRET_MASTER_KEY ?? "";
  if (!key) throw new GenerationError("CONFIG_MISSING", "私有素材访问服务未配置。");
  return new SecretBox(key);
}

/** The stored URL remains a stable identity. Only response/submission URLs expire. */
export function signPrivateMaterial(asset: PrivateMaterialAsset, options: PrivateMaterialOptions = {}): string {
  if (!asset.is_private || asset.type !== "upload") return asset.url;
  if (!asset.id || !asset.user_id || !safeKey(asset.storage_key)) throw new Error("素材不存在。");
  const now = (options.now ?? Date.now)();
  const path = options.materialPath ?? UPLOAD_PATH;
  const claim = {
    purpose: PURPOSE, id: asset.id, owner: asset.user_id, key: asset.storage_key,
    expires: now + (options.materialTtlMs ?? TOKEN_TTL_MS), ...(options.materialPath ? { path } : {}),
  };
  const token = Buffer.from(secretBox(options).seal(JSON.stringify(claim))).toString("base64url");
  return `${publicBase(options)}${path}${encodeURIComponent(asset.storage_key)}?${TOKEN_PARAMETER}=${token}`;
}

/** A short-lived link to the owner's private generated file (`/static/assets/<key>`), such as a marketing clip or
 * made video, for the browser to play and download. Any other URL, and every URL when links cannot be signed
 * here, is returned as it is. */
export function signPrivateOutput(owner: string, url: string, options: PrivateMaterialOptions = {}): string {
  if (typeof url !== "string") return url;
  try {
    // Workers store links under PUBLIC_BASE_URL when it is set; the signed link keeps that form.
    const base = url.startsWith(OUTPUT_PATH) ? "" : publicBase(options);
    if (!url.startsWith(`${base}${OUTPUT_PATH}`)) return url;
    const key = decodeURIComponent(url.slice(base.length + OUTPUT_PATH.length).split(/[?#]/)[0]);
    if (!owner || !safeKey(key)) return url;
    const claim = { purpose: OUTPUT_PURPOSE, owner, key, expires: (options.now ?? Date.now)() + OUTPUT_TTL_MS };
    const token = Buffer.from(secretBox(options).seal(JSON.stringify(claim))).toString("base64url");
    return `${base}${OUTPUT_PATH}${encodeURIComponent(key)}?${TOKEN_PARAMETER}=${token}`;
  } catch { return url; }
}

/**
 * Files written from now on are private when links can be signed. Rows from before stay public,
 * so links people already hold keep working, and a deployment without the key behaves as it did.
 */
export function privateFilesEnabled(options: PrivateMaterialOptions = {}): boolean {
  return !!(options.masterKey ?? process.env.SECRET_MASTER_KEY);
}

/** A slide preview belongs to its deck, which is the row that says who owns it. */
export function documentAssetKey(filename: string): string {
  const preview = SLIDE_PREVIEW.exec(filename);
  return preview ? `${preview[1]}.pptx` : filename;
}

export function parseFileUrl(url: unknown): { folder: "documents" | "uploads"; key: string; prefix: string } | null {
  const match = typeof url === "string" && url.length <= 2048 ? FILE_URL.exec(url) : null;
  if (!match) return null;
  try {
    const key = decodeURIComponent(match[3]);
    return safeKey(key) ? { folder: match[2] as "documents" | "uploads", key, prefix: match[1] } : null;
  } catch { return null; }
}

/** A link the owner's browser, or a message to the owner, can open without a session. Any other URL is returned as it is. */
export function signPrivateFile(owner: string, url: string, options: PrivateMaterialOptions & { ttlMs?: number } = {}): string {
  const file = parseFileUrl(url);
  if (!file || !owner) return url;
  try {
    const expires = (options.now ?? Date.now)() + (options.ttlMs ?? FILE_LINK_TTL_MS);
    const claim = { purpose: FILE_PURPOSE, owner, folder: file.folder, key: file.key, expires };
    const token = Buffer.from(secretBox(options).seal(JSON.stringify(claim))).toString("base64url");
    return `${file.prefix}${encodeURIComponent(file.key)}?${TOKEN_PARAMETER}=${token}`;
  } catch { return url; }
}

/** The decrypted claim of a well-formed token, or null. */
function openCapability(token: string | undefined, options: PrivateMaterialOptions): Record<string, unknown> | null {
  if (!token || token.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const envelope = Buffer.from(token, "base64url").toString("utf8");
    if (Buffer.from(envelope).toString("base64url") !== token || !envelope.startsWith("enc:v1:")) return null;
    const parts = envelope.slice(7).split(":");
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9+/]+={0,2}$/.test(part) || Buffer.from(part, "base64").toString("base64") !== part)) return null;
    const claim = JSON.parse(secretBox(options).open(envelope));
    return claim && typeof claim === "object" ? claim : null;
  } catch { return null; }
}

function validCapability(token: string | undefined, asset: PrivateMaterialAsset, options: PrivateMaterialOptions): boolean {
  const claim = openCapability(token, options);
  const now = (options.now ?? Date.now)();
  const ttl = claim?.path ? options.materialTtlMs ?? TOKEN_TTL_MS : TOKEN_TTL_MS;
  return claim?.purpose === PURPOSE && claim.id === asset.id && claim.owner === asset.user_id && claim.key === asset.storage_key
    && (claim.path === undefined || claim.path === options.materialPath)
    && Number.isSafeInteger(claim.expires) && (claim.expires as number) > now && (claim.expires as number) <= now + ttl;
}

function validFileCapability(
  token: string | undefined, owner: string, folder: "documents" | "uploads", key: string, options: PrivateMaterialOptions,
): boolean {
  const claim = openCapability(token, options);
  const now = (options.now ?? Date.now)();
  return claim?.purpose === FILE_PURPOSE && claim.owner === owner && claim.folder === folder && claim.key === key
    && Number.isSafeInteger(claim.expires) && (claim.expires as number) > now && (claim.expires as number) <= now + SENT_FILE_LINK_TTL_MS;
}

/** Called before reading a generated document or slide preview. Lookup failures fail closed; a row that is not private stays public. */
export function createDocumentAccessGuard(
  db: GeneratedLookup,
  sessions?: { resolve(token: string): Promise<{ userId: string } | null | undefined> },
  options: PrivateMaterialOptions = {}
) {
  return async (c: Context, filename: string): Promise<boolean | "public"> => {
    if (!safeKey(filename)) return false;
    try {
      const asset = await db.getGeneratedByStorageKey(documentAssetKey(filename));
      if (!asset?.is_private) return "public";
      if (validFileCapability(c.req.query(TOKEN_PARAMETER), asset.user_id, "documents", filename, options)) return true;
      if (options.localUserId && asset.user_id === options.localUserId) return true;
      const header = c.req.header("Authorization");
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (!token) return false;
      return (await sessions?.resolve(token))?.userId === asset.user_id;
    } catch { return false; }
  };
}

/** Called before reading a generated file. A private one (marketing clips and made videos) needs its owner's
 * session or a link from signPrivateOutput; a file without a private row stays public and cacheable as before.
 * Lookup failures fail closed. */
export function createOutputAccessGuard(
  db: GeneratedLookup,
  sessions?: { resolve(token: string): Promise<{ userId: string } | null | undefined> },
  options: PrivateMaterialOptions = {}
) {
  return async (c: Context, filename: string): Promise<boolean | "public"> => {
    if (!safeKey(filename)) return false;
    try {
      const asset = await db.getGeneratedByStorageKey(filename);
      if (!asset?.is_private) return "public";
      const claim = openCapability(c.req.query(TOKEN_PARAMETER), options);
      const now = (options.now ?? Date.now)();
      if (claim?.purpose === OUTPUT_PURPOSE && claim.owner === asset.user_id && claim.key === filename
        && Number.isSafeInteger(claim.expires) && (claim.expires as number) > now && (claim.expires as number) <= now + OUTPUT_TTL_MS) return true;
      if (options.localUserId && asset.user_id === options.localUserId) return true;
      const header = c.req.header("Authorization");
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (!token) return false;
      return (await sessions?.resolve(token))?.userId === asset.user_id;
    } catch { return false; }
  };
}

/** Called before reading any bytes. Missing rows and unavailable auth fail closed. */
export function createUploadAccessGuard(
  db: UploadLookup,
  sessions?: { resolve(token: string): Promise<{ userId: string } | null | undefined> },
  options: PrivateMaterialOptions = {}
) {
  return async (c: Context, filename: string): Promise<boolean> => {
    if (!safeKey(filename)) return false;
    try {
      const asset = await db.getUploadByStorageKey(filename);
      if (!asset || asset.type !== "upload" || asset.storage_key !== filename) return false;
      if (!asset.is_private) return true;
      const capability = c.req.query(TOKEN_PARAMETER);
      if (validCapability(capability, asset, options) || validFileCapability(capability, asset.user_id, "uploads", filename, options)) return true;
      if (options.localUserId && asset.user_id === options.localUserId) return true;
      const header = c.req.header("Authorization");
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (!token) return false;
      return (await sessions?.resolve(token))?.userId === asset.user_id;
    } catch { return false; }
  };
}

/** Only this app's upload origin is a local lookup. External URLs retain the
 * generation runner's existing provider and SSRF validation. */
export async function resolveMaterialReference(
  db: UploadLookup,
  userId: string,
  url: string,
  options: PrivateMaterialOptions = {}
): Promise<string> {
  let rawKey: string | undefined;
  if (url.startsWith(UPLOAD_PATH)) {
    rawKey = url.slice(UPLOAD_PATH.length);
  } else {
    const base = publicBase(options);
    if (!base) return url;
    let parsed: URL;
    try { parsed = new URL(url); } catch { return url; }
    const prefix = new URL(`${base}${UPLOAD_PATH}`);
    if (parsed.origin !== prefix.origin || !parsed.pathname.startsWith(prefix.pathname)) return url;
    if (parsed.username || parsed.password) throw new Error("素材地址无效。");
    // Preserve encoded traversal components until they have been checked below.
    rawKey = parsed.pathname.slice(prefix.pathname.length) + parsed.search + parsed.hash;
  }
  if (rawKey.includes("#")) throw new Error("素材地址无效。");
  let key: string;
  try { key = decodeURIComponent(rawKey.split("?")[0]); } catch { throw new Error("素材地址无效。"); }
  if (!safeKey(key)) throw new Error("素材地址无效。");
  const asset = await db.getUploadByStorageKey(key);
  if (!asset || asset.type !== "upload" || asset.storage_key !== key || asset.user_id !== userId) throw new Error("素材不存在。");
  const resolved = signPrivateMaterial(asset, options);
  // Preserve the worker's externally reachable form even when legacy rows
  // were stored with a host-relative URL before PUBLIC_BASE_URL was configured.
  return resolved.startsWith("/static/") ? `${publicBase(options)}${resolved}` : resolved;
}

/** Authorize only the owner's Agent images. URL-only models require an absolute URL. */
export async function resolveImageReferenceUrl(
  db: ImageReferenceLookup,
  userId: string,
  url: string,
  options: PrivateMaterialOptions & { allowRelative?: boolean; unsigned?: boolean } = {},
): Promise<string> {
  const base = publicBase(options);
  if (!base && !options.allowRelative) {
    throw new GenerationError("CONFIG_MISSING", "图片参考图需要配置模型可访问的 PUBLIC_BASE_URL。");
  }
  const local = base && url.startsWith(`${base}/`) ? url.slice(base.length) : url;
  const match = /^(\/static\/(?:uploads|assets)\/)([^/?#]+)(?:\?[^#]*)?$/.exec(local);
  if (!match) throw new Error("参考图必须使用 Agent 生成的图片链接。");
  let key: string;
  try { key = decodeURIComponent(match[2]); } catch { throw new Error("素材地址无效。"); }
  if (!safeKey(key)) throw new Error("素材地址无效。");
  const canonical = `${base}${match[1]}${encodeURIComponent(key)}`;
  if (match[1] === UPLOAD_PATH) {
    const asset = await db.getUploadByStorageKey(key);
    if (asset?.type !== "upload" || asset.storage_key !== key || asset.user_id !== userId || !asset.mime.startsWith("image/")) {
      throw new Error("素材不存在。");
    }
    return options.unsigned ? canonical : signPrivateMaterial({ ...asset, url: canonical }, options);
  }
  const asset = await db.getGeneratedByStorageKey(key);
  if (!asset || asset.user_id !== userId || !asset.mime.startsWith("image/")) throw new Error("素材不存在。");
  if (options.unsigned || !asset.is_private) return canonical;
  const signed = signPrivateOutput(userId, canonical, options);
  if (signed === canonical) throw new Error("私有素材访问服务未配置。");
  return signed;
}
