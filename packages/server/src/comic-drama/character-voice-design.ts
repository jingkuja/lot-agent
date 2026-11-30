import {
  comicLibraryVoiceCreateSchema, type ComicCharacterVoiceDesignInput,
} from "@lot-agent/core/comic-drama";
import { assertComicDramaCompliance } from "./compliance.js";

export function designComicCharacterVoice({ id, character, language }: ComicCharacterVoiceDesignInput) {
  assertComicDramaCompliance([
    { field: "name", text: character.name }, { field: "age", text: character.age },
    { field: "personality", text: character.personality }, { field: "appearance", text: character.appearance },
    { field: "tags", text: character.tags.join(" ") },
  ]);
  const zh = language === "zh";
  const gender = character.gender === "female" ? (zh ? "女声" : "Female voice")
    : character.gender === "male" ? (zh ? "男声" : "Male voice") : "";
  const traits = [
    [zh ? "年龄" : "Age", character.age, 40],
    [zh ? "性格" : "Personality", character.personality, 140],
    [zh ? "外貌" : "Appearance", character.appearance, 100],
    [zh ? "特征" : "Traits", character.tags.join(zh ? "、" : ", "), 100],
  ] as const;
  const description = traits.flatMap(([label, value, limit]) => {
    const detail = value.slice(0, limit).replace(/[^\p{Script=Han}A-Za-z\p{N}\p{P}\p{Zs}\s]/gu, " ").replace(/\s+/g, " ").trim();
    return detail ? [`${label}${zh ? "：" : ": "}${detail}`] : [];
  });
  const voicePrompt = [
    zh ? "为虚构角色设计自然、清晰的人声" : "Design a natural, clear speaking voice for a fictional character",
    gender, ...description,
  ].filter(Boolean).join(zh ? "，" : ", ");
  const previewText = zh ? "雨停之前，我们把剩下的故事说完吧。" : "Let's finish the rest of the story before the rain stops.";
  return comicLibraryVoiceCreateSchema.parse({ id, name: character.name, kind: "design", voicePrompt, previewText, language });
}
