import { describe, expect, it } from "vitest";
import { directVideoRequest, mediaPermission } from "./chat-media-routing.js";

describe("paid media permission", () => {
  const request = (text: string, hold?: unknown) => mediaPermission(text, hold, "source");
  const blocked = ["generate_image", "generate_video"];

  it.each([
    "生成一个小猫跳舞视频，先别做，等我说开始",
    "生成一个小猫跳舞视频，等我确认后再生成",
    "做个等我说开始再生成的猫咪视频",
    "生成一段猫咪视频，拿到绿灯方可开拍",
    "Make a video of a cat once I give the green light.",
    "Make a video of a cat tomorrow.",
    "Make a video of a cat in 2 hours.",
    "生成一段定时执行的猫咪视频",
    "Make a video of a cat only if I say yes.",
    "Make a video of a cat on my signal.",
    "Make a video of a cat only with my consent.",
    "Make a video of a cat at my cue.",
    "制作一个得到我授权后才开拍的猫咪视频",
    "Make a video of a cat, wait for my approval before submitting.",
    "Create a video of a cat but don't submit yet.",
    "Generate an image of a cat, subject to my approval.",
    "生成一张猫咪海报，届时我来通知你",
    "生成一段若预算足够才开拍的猫咪视频",
    "制作一段未经我核准不可开拍的小猫视频",
    "生成一段目前还不能交付的小猫视频",
    "制作一段切莫立即开拍的小猫视频",
    "Make a video of a cat should the budget allow it.",
    "Make a video of a cat in case I agree.",
    "Make a video of a cat and don't start yet.",
    "Make a video of a cat though you mustn’t start yet.",
    "Make a video of a cat without submitting it.",
  ])("keeps conditional requests out of both submission paths — %s", text => {
    expect(directVideoRequest(text)).toBeUndefined();
    expect(request(text)).toMatchObject({ blocked, update: { sourceMessageId: "source" } });
    expect(request(text).grant).toBeUndefined();
  });

  it.each([
    "普通聊天", "确认生成", "确认生成图片", "可以", "确认", "submit now", "I confirm generation",
    "生成视频需要多少钱？", "请帮我写视频的脚本", "制作一份关于视频的方案",
    "Create a video prompt about a cat", "How do I make a video?", "帮我生成一个视频的分镜",
    "Generate 101 pictures of cats",
    "Generate video captions for my cat vlog", "Make a video player for my site",
  ])("never authorizes a media mention, unbound approval or unrelated deliverable — %s", text => {
    expect(request(text)).toEqual({ blocked });
    expect(directVideoRequest(text)).toBeUndefined();
  });

  it.each([
    ["生成一张海报，画面里放两张照片", 1],
    ["生成一张小猫海报", 1],
    ["生成２张不同的海报，背景是三张照片", 2],
    ["Create an image of two photos", 1],
    ["Generate two identical images of five pictures", 2],
    ["生成两张相同的猫咪图片", 2],
    ["制作三幅海报", 3],
    ["生成两张猫咪海报", 2],
  ] as const)("limits image authorization to the explicit output count — %s", (text, count) => {
    expect(request(text)).toEqual({ blocked: ["generate_video"], grant: { sourceMessageId: "source", image: count, video: 0 } });
  });

  it.each([
    ["请生成一个8秒的小胖跳舞视频，1080P，9:16", 1, true],
    ["生成一个视频，两个小朋友在视频里跳舞", 1, false],
    ["生成两段猫咪视频", 2, false],
    ["生成两段小胖跳舞视频", 2, false],
    ["制作三条短视频", 3, false],
    ["制作两部影片", 2, false],
    ["生成三支不同的短片", 3, false],
    ["生成两个相同的视频", 2, false],
    ["Make a video of a cat.", 1, true],
    ["Generate a 5-second clip of a cat", 1, true],
    ["Generate two identical videos of a cat", 2, false],
  ] as const)("grants only the requested video slots and routes only single clips directly — %s", (text, count, direct) => {
    expect(request(text)).toEqual({ blocked: ["generate_image"], grant: { sourceMessageId: "source", image: 0, video: count } });
    expect(Boolean(directVideoRequest(text))).toBe(direct);
  });

  it.each([
    "生成两个小朋友在海边跳舞的视频", "生成两个小胖跳舞视频", "生成两张照片拼成一张海报", "Generate two kids in a video",
    "生成两条狗的视频", "生成两张桌子的海报", "做两部手机对比的视频", "生成两支笔的视频", "生成两张相同的桌子的海报",
    "生成两段录音转换的视频", "生成三条金鱼游泳的视频", "生成两张扑克牌叠在一起的图片", "Generate two photo albums in an image",
  ])(
    "does not authorize multiple paid outputs from an ambiguous quantity — %s", text => {
      const result = request(text);
      expect(result.blocked).toEqual(blocked);
      expect(result.grant).toBeUndefined();
      expect((result.update?.imageCount ?? 0) + (result.update?.videoCount ?? 0)).toBe(1);
      expect(directVideoRequest(text)).toBeUndefined();
      const grant = request("确认生成", result.update).grant;
      expect(grant!.video + grant!.image).toBe(1);
    },
  );

  it("binds explicit approval to the original media type, count and source, preserving the hold on edits", () => {
    const hold = request("生成两张相同的猫咪图片，等我确认后再生成").update;
    expect(hold).toEqual({ sourceMessageId: "source", image: true, video: false, imageCount: 2, videoCount: 0 });
    for (const edit of ["把猫改成黑色", "确认生成视频", "确认前不要提交", "好吗", "可以", "好", "yes", "go ahead", "I approve", "make", "create", "submit", "generate"]) {
      expect(mediaPermission(edit, hold, "edit")).toEqual({ blocked });
    }
    for (const approval of ["确认生成", "确认生成图片。", "请确认提交", "Generate now!", "Confirm image generation"]) {
      expect(mediaPermission(approval, hold, "approval")).toEqual({
        blocked: ["generate_video"], update: null, grant: { sourceMessageId: "source", image: 2, video: 0 },
      });
      expect(mediaPermission(approval, null, "again").grant).toBeUndefined();
    }
    expect(request("取消", hold)).toEqual({ blocked, update: null });
  });

  it.each([
    ["改成一张，只做一张", 1], ["调整为三张海报", 3], ["只生成２张", 2], ["减少到5张", 5],
    ["Change it to three images", 3], ["Just one poster", 1],
  ] as const)("narrows a pending grant without approving it or changing its source — %s", (text, count) => {
    const hold = request("生成十张猫咪海报，等我确认后再生成").update;
    const edit = mediaPermission(text, hold, "edit");
    expect(edit).toEqual({ blocked, update: { ...hold, imageCount: count } });
    expect(mediaPermission("确认生成", edit.update, "approve").grant).toEqual({ sourceMessageId: "source", image: count, video: 0 });
  });

  it("narrows a video hold and preserves its source through edits", () => {
    const hold = request("生成三段猫咪视频，等我确认").update;
    for (const text of ["改成8秒", "Change it to 8 seconds", "Change it to blue", "Just make the cat black"]) {
      expect(mediaPermission(text, hold, "edit")).toEqual({ blocked });
    }
    const edit = mediaPermission("只做一段视频", hold, "edit");
    expect(edit).toEqual({ blocked, update: { ...hold, videoCount: 1 } });
    expect(mediaPermission("确认生成", edit.update, "approve").grant).toEqual({ sourceMessageId: "source", image: 0, video: 1 });
  });

  it.each([
    "改成四张", "增加一张", "只做一张还是两张", "改成一段视频", "先不做海报了，改成视频", "生成一段小猫视频",
    "Switch to a video", "Make four posters", "reduce the number of images", "数量减半", "改成一张，只做两张",
  ])("cancels a hold on an increase, replacement, or ambiguous change — %s", text => {
    const hold = request("生成两张猫咪海报，等我确认后再生成").update;
    const change = mediaPermission(text, hold, "edit");
    expect(change).toEqual({ blocked, update: null });
    expect(mediaPermission("确认生成", change.update, "approve")).toEqual({ blocked });
  });

  it("revokes a partially submitted hold before changing its output count", () => {
    const hold = { ...request("生成十张猫咪海报，等我确认").update, acceptedCount: 1 };
    expect(request("改成一张", hold)).toEqual({ blocked, update: null });
    expect(request("改成五张", hold)).toEqual({ blocked, update: null });
    expect(request("把猫改成黑色", hold)).toEqual({ blocked });
  });

  it("accepts legacy single-output holds but rejects malformed or ambiguous ones", () => {
    const legacy = { sourceMessageId: "prior", video: true, image: false };
    expect(request("确认生成", legacy).grant).toEqual({ sourceMessageId: "prior", video: 1, image: 0 });
    for (const hold of [{ video: true }, { ...legacy, image: true }, { ...legacy, videoCount: -1 }, { ...legacy, videoCount: 2.5 }]) {
      expect(request("确认生成", hold)).toEqual({ blocked });
    }
  });
});
