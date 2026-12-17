import { randomUUID } from "node:crypto";
import { isTimeoutReason, ToolExecutor, type AgentContext, type AgentEvent, type ToolCall } from "@lot-agent/core";

export function chatMediaPolicy(tools: readonly string[]): string[] {
  const rules: string[] = [];
  if (tools.includes("generate_video")) {
    rules.push("When the user asks you to make a standalone video, call generate_video to submit it. " +
      "For example, ‘生成一段猫咪跳舞的视频’ is a generation request. Use the tool even though you cannot render a video yourself. " +
      "Give prompts, scripts or storyboards as text only when the user requests those deliverables.");
  }
  if (tools.includes("generate_image")) {
    rules.push("When the user asks you to make an image, call generate_image to submit it. " +
      "Writing a description or a prompt does not fulfill an image generation request.");
  }
  if (rules.length) {
    rules.push("Use tool defaults for omitted settings. Report what the tool actually did. If submission failed, explain the returned reason. " +
      "If submitted, point the user to the card. Never submit an accepted or uncertain request again.");
  }
  return rules;
}

interface DirectVideoRequest {
  language: "zh" | "en";
  args: { prompt: string; durationSec?: number; resolution?: string; ratio?: string };
}

type MediaType = "image" | "video";
interface MediaHold {
  sourceMessageId: string;
  image: boolean;
  video: boolean;
  imageCount: number;
  videoCount: number;
  acceptedCount?: number;
}
interface MediaPermission {
  blocked: string[];
  update?: MediaHold | null;
  grant?: { sourceMessageId: string; image: number; video: number };
}

function normalized(source: string): string {
  return source.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").trim();
}

// Only a count attached to the requested output, immediately following the command, may authorize extra jobs.
const zhCommand = /^(?:请|麻烦你?|帮我|给我|为我|再|现在|直接|\s)*(?:生成|制作|创建|做|画出?|绘制|设计)\s*/;
const enCommand = /^(?:please\s+)?(?:generate|create|make|draw|render|produce)\s+(?:me\s+)?/;
const numbers: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, 两: 2 };
const zhQuantity = /^(\d+|[一两二三四五六七八九十])\s*([张幅个段条部支])\s*/;
const enQuantity = /^(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?!seconds?\b|secs?\b|s\b)/;
const imageNoun = /图片|图像|海报|插画|照片|配图|壁纸|出图|\b(?:image|picture|photo|poster|illustration)s?\b/;
const videoNoun = /视频|短片|影片|\b(?:video|clip)s?\b/;
const textOnly = /提示词|脚本|文案|分镜|教程|策划|方案|示例|文档|报告|幻灯片|流程|分析|建议|描述|思路|报价|多少钱/;
const textOnlyEn = /\b(?:prompts?|scripts?|storyboards?|tutorials?|plans?|documents?|reports?|examples?|ideas?|instructions?|costs?|descriptions?)\b/;
const relatedDeliverable = /\b(?:image|video|clip) (?:captions?|titles?|transcripts?|subtitles?|thumbnails?|game|editors?|players?)\b/;
const setting = /^(?:\d{3,4}\s*p|\d+\s*k|\d+\s*:\s*\d+|\d+\s*(?:秒|seconds?|secs?|s))$/;
const detail = /^(?:画面|背景|场景|镜头|主体|风格|内容|色调|图中|视频里|视频中|包含|展示|(?:另|第)?[一两二三四五六七八九十\d]+[张幅个段条只])/;
const detailEn = /^(?:with|showing|featuring|depicting|in the background)\b/;

function countOf(value: string | undefined): number {
  if (!value) return 1;
  return numbers[value] ?? (/^\d+$/.test(value) ? Number(value) : "零一二三四五六七八九十".indexOf(value));
}

/** A user-imposed hold applies to both the direct path and model-planned calls. */
export function mediaSubmissionDeferred(source: string): boolean {
  const text = normalized(source);
  const conditional = /[?？]|等|待|再说|再做|再提交|之后|以后|方可|才|若|如果|假如|要是|除非|只要|取决于|先|[后时]再|(?<!^)再生成/;
  const permission = /同意|确认|审核|批准|核准|许可|过目|审阅|决定|指示|口令|信号|授权|点头|发话|通知|指令|绿灯|答应|允许|开口/;
  const negative = /别|不(?!同|一样)|没|未(?!来)|无[需须权]|莫|勿|禁止|暂停|暂缓|停止|推迟|延迟/;
  const conditionEn = /\b(?:if|once|when|until|unless|before|after|upon|provided|pending|should|subject to|in case|first|only|later|go[- ]ahead|green light)\b/;
  const permissionEn = /\b(?:consent|signal|cue|say[- ]so|assuming|contingent|in the event|as long as|as soon as|on my|at my|i say|i give|i tell|i decide)\b/;
  const negativeEn = /n't\b|\b(?:no|not|never|cannot|dont|cant|wont|but|without|whether|depending)\b/;
  const holdEn = /\b(?:hold|wait|pause|stop|delay|defer|ask|confirm\w*|approv\w*|review|permission|authori[zs]ation)\b/;
  const scheduled = /定时|明[早晚天日]|下周|稍后|到时|届时|\b(?:tomorrow|tonight|next (?:week|month)|in \d+ (?:minutes?|hours?|days?)|at \d|scheduled?)\b/;
  return [conditional, permission, negative, conditionEn, permissionEn, negativeEn, holdEn, scheduled].some(pattern => pattern.test(text));
}

interface Request { type: MediaType; count: number; hold: boolean }

/** Only let the number scope over a media noun, not a subject such as “两条狗的” or “两张桌子的”. */
function outputQuantity(type: MediaType, unit: string | undefined, modifier: string, noun: string): boolean {
  if (!unit) return noun.endsWith("s") && /^(?:(?:identical|different|matching|short|separate|distinct)\s*)*$/.test(modifier);
  if (!(type === "image" ? /[张幅个]/ : /[段条部支个]/).test(unit)) return false;
  const topic = modifier.replace(/^(?:同样|相同|一样|不同|不一样)的\s*/, "");
  if (!topic || (type === "video" && topic === "短")) return true;
  return /[张幅段]/.test(unit) && /^[\p{Script=Han}\w\s]+$/u.test(topic) && !topic.includes("的");
}

/** Recognize a leading production command and its object. A media mention alone grants nothing. */
function mediaRequest(source: string): Request | undefined {
  const input = normalized(source);
  if (!input || input.length > 4000 || textOnly.test(input) || textOnlyEn.test(input) || relatedDeliverable.test(input)) return;
  const clauses = input.split(/[,。;!\n]|[.](?!\d)/).map(s => s.trim()).filter(Boolean);
  const head = clauses.shift() ?? "";
  const zh = zhCommand.test(head);
  if (!zh && !enCommand.test(head)) return;
  const object = head.replace(zh ? zhCommand : enCommand, "");
  const amount = (zh ? zhQuantity : enQuantity).exec(object);
  const count = countOf(amount?.[1]);
  if (count < 1 || count > 100) return;
  const body = object.slice(amount?.[0].length ?? 0);
  const unit = amount?.[2];
  const noun = zh ? /(?:图片|图像|海报|插画|照片|配图|壁纸|图|画|视频|短片|影片)$/.exec(body)
    : /\b(?:image|picture|photo|poster|illustration|video clip|video|clip)s?\b/.exec(body);
  if (!noun) return;
  const type = videoNoun.test(noun[0]) ? "video" : "image";
  const modifier = body.slice(0, noun.index).trim();
  const subject = zh ? modifier : body.slice(noun.index + noun[0].length).trim();
  const more = clauses.filter(s => !setting.test(s));
  const vague = count === 1 && !more.length && (!subject || /^(?:这|那|上|刚才的|参考|附件中?的|同样的)(?:个|段|条|张)?$/.test(subject));
  const unknownClause = more.some(s => !detail.test(s) && !detailEn.test(s));
  const mixed = imageNoun.test(modifier) || videoNoun.test(modifier) || /[一两二三四五六七八九十\d]\s*[张幅段条部支]/.test(modifier);
  const ambiguousCount = count > 1 && !outputQuantity(type, unit, modifier, noun[0]);
  const hold = vague || unknownClause || mixed || ambiguousCount || mediaSubmissionDeferred(input);
  return { type, count: ambiguousCount || mixed ? 1 : count, hold };
}

function isApproval(input: string): boolean {
  const zh = /^(?:好的?,?\s*)?(?:我已?|现在|请)?(?:确认|同意|批准|可以|开始|立即)(?:现在|可以|开始|直接)?(?:生成|提交|执行|出图)(?:视频|图片|海报)?(?:吧|了)?$/;
  const command = input.replace(/^(?:yes,? )?(?:(?:i )?(?:approve|confirm|go ahead and),? )?(?:please )?/, "");
  const en = /^(?:submit|generate|create|make) (?:now|(?:it|the (?:image|video)s?)(?: now)?)$/;
  const confirm = /^(?:i )?(?:approve|confirm) (?:the )?(?:(?:image|video) )?(?:generation|submission)$/;
  return zh.test(input) || en.test(command) || confirm.test(input);
}

function readHold(pending: unknown): MediaHold | undefined {
  if (!pending || typeof pending !== "object") return;
  const hold = pending as Partial<MediaHold>;
  if (typeof hold.sourceMessageId !== "string" || !hold.sourceMessageId) return;
  const image = hold.image === true;
  const video = hold.video === true;
  if (image === video) return;
  const count = (image ? hold.imageCount : hold.videoCount) ?? 1; // Legacy holds predate counts.
  if (!Number.isInteger(count) || count < 1 || count > 100) return;
  return {
    sourceMessageId: hold.sourceMessageId, image, video, imageCount: image ? count : 0, videoCount: video ? count : 0,
    ...(hold.acceptedCount != null && { acceptedCount: hold.acceptedCount }),
  };
}

/** A revision may narrow an untouched hold. A replacement or unclear quantity must start a fresh request. */
function revisedHold(input: string, hold: MediaHold): MediaHold | null | undefined {
  if ((hold.image ? videoNoun : imageNoun).test(input)) return null;
  const zh = /^(?:请|帮我)?(?:数量)?(?:改[成为]|调整[到为]|减少到|缩减到|只|仅)(?:做|生成|要|留|保留)?\s*(\d+|[一两二三四五六七八九十])\s*([张幅个段条部支])(?:图片|图像|海报|插画|照片|配图|壁纸|视频|短片|影片)?$/;
  const en = /^(?:(?:change|reduce)(?: it)? to|(?:make )?(?:only|just)) (\d+|[a-z]+)(?: (?:image|picture|photo|poster|illustration|video|clip)s?)?$/;
  const edits = input.split(/[,。;!\n]/).map(s => {
    const edit = zh.exec(s.trim()) ?? en.exec(s.trim());
    return edit && countOf(edit[1]) >= 1 ? edit : undefined;
  });
  if (!edits.some(Boolean)) {
    const quantity = /数量|份数|张数|减半|增量|减量|(?:\d|[一两二三四五六七八九十几多])\s*[张幅个段条部支份]|改[成为]\s*[一两二三四五六七八九十]+$/;
    const quantityEn = /\b(?:number|count|fewer|less|more|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b(?![- ]*(?:秒|(?:seconds?|secs?|s)\b))/;
    return quantity.test(input) || quantityEn.test(input) || mediaRequest(input) ? null : undefined;
  }
  const count = countOf(edits[0]?.[1]);
  const unit = hold.image ? /[张幅个]/ : /[段条部支个]/;
  if (edits.some(m => !m || countOf(m[1]) !== count || (m[2] && !unit.test(m[2])))) return null;
  const previous = hold.image ? hold.imageCount : hold.videoCount;
  if (count === previous) return;
  if (hold.acceptedCount || count < 1 || count > previous) return null;
  return { ...hold, [hold.image ? "imageCount" : "videoCount"]: count };
}

export function mediaPermission(text: string, pending: unknown, sourceMessageId: string): MediaPermission {
  const blocked = ["generate_image", "generate_video"];
  const input = normalized(text).replace(/[。.!！\s]+$/u, "");
  if (pending) {
    if (/^(?:取消|不用了|算了|取消生成|cancel|never mind)$/.test(input)) return { blocked, update: null };
    const hold = readHold(pending);
    if (!hold) return { blocked };
    if (!isApproval(input)) {
      const update = revisedHold(input, hold);
      return update === undefined ? { blocked } : { blocked, update };
    }
    if ((hold.image ? videoNoun : imageNoun).test(input)) return { blocked };
    return {
      blocked: [hold.image ? "generate_video" : "generate_image"], update: null,
      grant: { sourceMessageId: hold.sourceMessageId, image: hold.imageCount, video: hold.videoCount },
    };
  }
  const request = mediaRequest(text);
  if (!request) return { blocked };
  const image = request.type === "image";
  const imageCount = image ? request.count : 0;
  const videoCount = image ? 0 : request.count;
  if (request.hold) return { blocked, update: { sourceMessageId, image, video: !image, imageCount, videoCount } };
  return {
    blocked: [image ? "generate_video" : "generate_image"],
    grant: { sourceMessageId, image: imageCount, video: videoCount },
  };
}

/** Only self-contained, single-clip commands qualify for direct submission. Context-dependent requests stay with the agent. */
export function directVideoRequest(source: string): DirectVideoRequest | undefined {
  const prompt = source.trim();
  if (!prompt || prompt.length > 4000 || /[?？\n`]|https?:\/\//i.test(prompt)) return;
  const request = mediaRequest(prompt);
  if (!request || request.hold || request.type !== "video" || request.count !== 1) return;
  const text = prompt.normalize("NFKC");
  const zh = /^(?:(?:请|麻烦你?|帮我|给我)\s*)*(?:生成|制作|做|创建)\s*(.+)$/.exec(text);
  const en = /^(?:please\s+)?(?:generate|create|make)\s+(.+)$/i.exec(text);
  const brief = (zh ?? en)?.[1];
  if (!brief || !/视频|短片|\b(?:video|clip)\b/i.test(brief)) return;
  const differentDeliverable = /提示词|脚本|文案|分镜|封面|教程|方案|示例|文档|报告|幻灯片|图片|海报|流程/;
  const contextualBrief = /营销|广告|产品|活动|客户|品牌|数字人|口播|附件|参考|上传|根据|上一|上面|刚才|这个|这段|先不|暂不|后台|做完告诉/;
  if (differentDeliverable.test(brief) || contextualBrief.test(brief)) return;
  if (/\b(?:prompts?|scripts?|storyboards?|thumbnails?|tutorials?|documents?|reports?|images?|posters?)\b/i.test(brief)) return;
  if (/\b(?:ads?|campaigns?|marketing|product|brand|attachments?|references?)\b/i.test(brief)) return;
  if (/不要\s*(?:生成|制作|提交)|然后|之后|并且|另外|不生成|\b(?:then|don't|do not|this|above|previous)\b/i.test(brief)) return;
  if (en && /\b(?:videos|clips)\b/i.test(brief)) return;
  if (en && !/^(?:me\s+)?(?:(?:an?|one|single|short|\d+\s*[- ]?second)\s+)*(?:video|clip)\b/i.test(brief)) return;

  const durationPattern = /(?<![\d.])(\d+(?:\.\d+)?)\s*-?\s*(?:秒|seconds?\b|secs?\b|s\b)/gi;
  const resolutionPattern = /\b(\d{3,4}\s*[pi]|[1-9]\d?\s*k)\b/gi;
  const ratioPattern = /(?<!\d)(\d+)\s*:\s*(\d+)(?!\d)/g;
  const durations = [...brief.matchAll(durationPattern)];
  const resolutions = [...brief.matchAll(resolutionPattern)];
  const ratios = [...brief.matchAll(ratioPattern)];
  if (durations.length > 1 || resolutions.length > 1 || ratios.length > 1 || /[一二两三四五六七八九十半]+秒/.test(brief)) return;
  const durationSec = durations.length ? Number(durations[0][1]) : undefined;
  const resolution = resolutions[0]?.[1].toLowerCase().replace(/\s/g, "");
  const ratio = ratios.length ? `${ratios[0][1]}:${ratios[0][2]}` : undefined;
  if (durationSec !== undefined && (!Number.isInteger(durationSec) || durationSec < 4 || durationSec > 15)) return;
  if (resolution && !["480p", "720p", "1080p"].includes(resolution)) return;
  if (ratio && !["16:9", "9:16", "1:1"].includes(ratio)) return;

  const description = brief.replace(durationPattern, "").replace(resolutionPattern, "").replace(ratioPattern, "").trim();
  // Extra instructions or conditions require planning. Only stripped settings may follow a clause.
  if (/[,，。;；!！:：].*[\p{L}\p{N}]|\b(?:but|if|when|after|before|and)\b/iu.test(description)) return;
  if (zh) {
    const firstClause = description.split(/[，,、。.!！:：;；]/, 1)[0].trim();
    if (!/(?:视频|短片)$/.test(firstClause) || /^(?:一份|一篇|一本|一张|一套|一组|若干|多[个段条]|几[个段条])/.test(firstClause)) return;
    if (/^(?:[两二三四五六七八九十]+|\d{2,}|[2-9])\s*[个段条部支]/.test(firstClause)) return;
  }
  const subject = description
    .replace(/(?:一|1)[个段条部支]|个|段|条|的|短视频|视频|短片|短|\b(?:an?|me|one|single|short|video|clip|of|about|showing|please)\b/gi, "")
    .replace(/[\s\p{P}\p{S}]/gu, "");
  if (subject.length < 2) return;
  return {
    language: zh ? "zh" : "en",
    args: { prompt, ...(durationSec && { durationSec }), ...(resolution && { resolution }), ...(ratio && { ratio }) },
  };
}

export async function* runDirectVideoTool(
  request: DirectVideoRequest, context: AgentContext, allowedToolNames: string[], signal: AbortSignal,
): AsyncIterable<AgentEvent> {
  const call: ToolCall = { id: `call_${randomUUID().replaceAll("-", "")}`, name: "generate_video", arguments: request.args };
  signal.throwIfAborted();
  yield { type: "tool_call", id: call.id, name: call.name, input: call.arguments };
  const result = await new ToolExecutor(context, allowedToolNames, signal).execute(call, 1);
  yield { type: "tool_result", toolCallId: call.id, name: call.name, output: result.content,
    isError: result.isError === true, errorKind: result.errorKind };
  const uncertain = result.errorKind === "unknown_outcome";
  if (!signal.aborted) {
    const content = request.language === "zh"
      ? uncertain ? "视频提交结果待确认，请查看生成卡片。" : result.isError ? result.content : "已提交视频生成，请查看下方生成卡片。"
      : uncertain ? "Video submission is unconfirmed. Check the generation card." : result.isError
        ? "Video could not be queued. See the tool result for details." : "Video generation was submitted. See the card below.";
    yield { type: "text", content };
  }
  const status = uncertain ? "unknown_outcome" : isTimeoutReason(signal.reason) ? "timed_out"
    : signal.aborted ? "cancelled" : result.isError ? "failed" : "completed";
  yield { type: "done", status,
    iterations: 1, llmAttempts: 0, totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedPromptTokens: 0 };
}
