import { describe, it, expect } from "vitest";
import {
  pptDefinition, contractDefinition, imageDefinition,
} from "./index.js";

describe("agent definitions", () => {
  it("ppt is hidden as a standalone entry while keeping its toolset for legacy chats", () => {
    expect(pptDefinition.id).toBe("ppt");
    expect(pptDefinition.type).toBe("ppt");
    expect(pptDefinition.hidden).toBe(true);
    expect(pptDefinition.category).toBe("办公");
    expect(pptDefinition.toolNames).toEqual(["ask_user", "propose_outline", "generate_ppt"]);
    expect(pptDefinition.systemPrompt).toContain("templateAssetId");
    expect(pptDefinition.systemPrompt).not.toContain("占位");
  });

  it("contract is hidden as a standalone entry while keeping its toolset for legacy chats", () => {
    expect(contractDefinition.id).toBe("contract");
    expect(contractDefinition.type).toBe("contract");
    expect(contractDefinition.hidden).toBe(true);
    expect(contractDefinition.category).toBe("审核");
    expect(contractDefinition.name).toBe("合同对比");
    expect(contractDefinition.toolNames).toEqual(["ask_user", "generate_document"]);
    expect(contractDefinition.systemPrompt).toContain("[旧版合同:");
    expect(contractDefinition.systemPrompt).toContain("[新版合同:");
    expect(contractDefinition.systemPrompt).toContain("generate_document");
    expect(contractDefinition.systemPrompt).not.toContain("占位");
  });

  it("existing agents carry a category", () => {
    expect(imageDefinition.category).toBe("创作");
  });
});
