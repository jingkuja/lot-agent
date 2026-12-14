import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import type { ContentPart, ObjectStorage } from "@lot-agent/core";
import { EXCEL_MIMES, PPTX_MIME, excelToText, pptxToText } from "../util/office-text.js";

export const MAX_DOC_CHARS = 30000;

export interface AttachmentRef {
  assetId: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
  kind: "image" | "doc";
  /** Attachment角色：PPT 模版 / PPT 背景图（只传引用，不进正文）/ 撰写素材 / 合同对比的旧版与新版正文。 */
  slot?: "ppt_template" | "ppt_background" | "content" | "contract_old" | "contract_new";
}

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export function attachmentKind(mime: string): "image" | "doc" {
  return IMAGE_MIMES.has(mime) ? "image" : "doc";
}

/**
 * Upload storage keys are flat `uuid.ext` names. Reject anything with a path
 * separator or `..` so a crafted `url` can't escape the uploads root via
 * `storage.get(resolve(root, key))` (path traversal).
 */
export function isSafeUploadKey(key: string): boolean {
  return key.length > 0 && !key.includes("/") && !key.includes("\\") && !key.includes("..");
}

/** 把Attachment转成发给模型的 ContentPart；图片→base64 data URL，文档→解析文本，失败降级。 */
export async function extractAttachment(
  att: AttachmentRef,
  storage: ObjectStorage
): Promise<ContentPart> {
  // PPT 模版是渲染素材而非阅读材料：只给模型一个引用标记，
  // 字节由 generate_ppt 工具凭 templateAssetId 自行读取。
  if (att.slot === "ppt_template") {
    return {
      type: "text",
      text: `[PPT template uploaded: ${att.filename} (templateAssetId: ${att.assetId})]`,
    };
  }

  // PPT 背景图同理：体积大且由 PPT 生成流水线单独消费，不进模型正文/上下文。
  if (att.slot === "ppt_background") {
    return {
      type: "text",
      text: `[PPT background uploaded: ${att.filename} (backgroundAssetId: ${att.assetId})]`,
    };
  }

  // storage key = url 去掉静态前缀（/static/uploads/）。
  // url 可能是站内相对路径（/static/uploads/<id>.<ext>），也可能是绝对地址
  // （设置 PUBLIC_BASE_URL 后：http://<box-ip>:3000/static/uploads/<id>.<ext>），
  // 取最后一个前缀之后的部分，两种形式都能拿到扁平的 key。
  const marker = "/static/uploads/";
  const idx = att.url.lastIndexOf(marker);
  const key = idx >= 0 ? att.url.slice(idx + marker.length) : att.url;
  if (!isSafeUploadKey(key)) {
    return { type: "text", text: `[Attachment ${att.filename} inaccessible; content omitted]` };
  }
  // A missing/unreadable file (e.g. deleted upload) must degrade gracefully —
  // never reject, or it would abort the whole conversation turn.
  let bytes: Buffer;
  try {
    bytes = await storage.get(key);
  } catch {
    return { type: "text", text: `[Attachment ${att.filename} unreadable; content omitted]` };
  }

  if (attachmentKind(att.mime) === "image") {
    const b64 = bytes.toString("base64");
    return { type: "image", image: { url: `data:${att.mime};base64,${b64}`, mediaType: att.mime } };
  }

  let text: string | null = null;
  try {
    if (att.mime === "application/pdf") {
      const parser = new PDFParse({ data: new Uint8Array(bytes) });
      try {
        text = (await parser.getText()).text;
      } finally {
        await parser.destroy();
      }
    } else if (
      att.mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      text = (await mammoth.extractRawText({ buffer: bytes })).value;
    } else if (EXCEL_MIMES.has(att.mime)) {
      text = excelToText(bytes);
    } else if (att.mime === PPTX_MIME) {
      text = await pptxToText(bytes);
    } else if (att.mime.startsWith("text/") || att.mime === "application/json") {
      text = bytes.toString("utf8");
    }
  } catch {
    text = null;
  }

  if (text == null) {
    return { type: "text", text: `[Attachment ${att.filename} could not be parsed; content omitted]` };
  }

  let body = text;
  if (body.length > MAX_DOC_CHARS) {
    body = body.slice(0, MAX_DOC_CHARS) + "\n…[Content truncated]";
  }
  // 合同对比 slot：用角色化标记包裹正文，让 LLM 分清哪份是旧版/新版。
  // 普通 .pptx 附件附带 templateAssetId，便于通用助手将其作为 PPT 模版或参考内容。
  const label =
    att.slot === "contract_old" ? "Old contract" : att.slot === "contract_new" ? "New contract" : "Attachment";
  const templateHint = att.mime === PPTX_MIME ? ` (templateAssetId: ${att.assetId})` : "";
  return { type: "text", text: `[${label}: ${att.filename}${templateHint}]\n${body}\n[/${label}: ${att.filename}]` };
}
