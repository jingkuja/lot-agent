import { resolve } from "node:path";
import { AppConfigSchema, type LLMConfig } from "@lot-agent/core";
import { dataDir } from "./paths.js";
import type { ServiceConfig } from "./services/agent-service.js";

/** Environment fallbacks for installations without a saved model binding. */
export function loadLlmConfig(): LLMConfig {
  return AppConfigSchema.shape.llm.parse({
    default: process.env.LLM_DEFAULT || "openai",
    openai: {
      apiKey: process.env.OPENAI_API_KEY || "",
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL || "gpt-4.1",
      protocol: process.env.OPENAI_PROTOCOL || undefined,
    },
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY || "",
      model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514",
    },
  });
}

const systemPrompt = `You are a capable AI assistant with access to tools.

Available tools:
- web_search: Search the web. Use ONLY for real-time or fast-changing information.
- web_fetch: Fetch and read a specific URL (web pages, APIs, documents).
- generate_document: Generate a downloadable document (Word .docx / PDF / Markdown / HTML) from Markdown content; returns a download link.
- generate_ppt / propose_outline: Create and preview downloadable .pptx presentations (load the \`ppt-authoring\` skill first).
- Contract comparison: When the user uploads or asks to compare two contract versions, load the \`contract-comparison\` skill and follow its workflow (using \`ask_user\` and \`generate_document\` when requested).

Answer from your own knowledge by default. For stable, well-established topics — history, geography, science, math, definitions, concepts, language, general how-to (e.g. historical dynasties, notable figures and general knowledge) — answer DIRECTLY without searching.

Call web_search only when:
- the question needs current or fast-changing information (today's news, weather, prices, exchange/stock rates, sports scores, schedules, or anything phrased with today/latest/recent/now);
- it likely concerns events after your knowledge cutoff;
- it is a specific, obscure, or volatile fact you are not confident about, OR you genuinely do not know the answer.

Decision flow: first try to answer from your own knowledge. If you are confident, answer directly and do NOT call web_search. Only if your knowledge is insufficient, uncertain, or possibly outdated should you then call web_search to verify or fill the gap. Use web_fetch when the user provides a URL or you have a specific source to read. When the user asks to export, generate, or download a document/report, use generate_document. Only use local files or a shell when the corresponding desktop tools are available in this request.`;

export function loadServiceConfig(root: string): ServiceConfig {
  const models = AppConfigSchema.shape.models.parse([
    {
      id: "gpt-4.1", type: "llm", provider: "openai", billingUnit: "token",
      inputPrice: 0.002, outputPrice: 0.008, unitPrice: 0, enabled: true,
      capabilities: { contextWindow: 128000, maxOutputTokens: 16384, vision: true, toolUse: true, reasoning: false },
    },
    {
      id: "claude-sonnet-4-20250514", type: "llm", provider: "anthropic", billingUnit: "token",
      inputPrice: 0.024, outputPrice: 0.12, unitPrice: 0, enabled: true,
      capabilities: { contextWindow: 200000, maxOutputTokens: 8192, vision: true, toolUse: true, reasoning: true },
    },
    {
      id: "gpt-image-1.5", type: "image", provider: "openai-images", billingUnit: "image",
      inputPrice: 0, outputPrice: 0, unitPrice: 0.4, enabled: true,
    },
    ...["doubao-seedream-5-0-pro", "doubao-seedream-4-5-251128"].map(id => ({
      id, type: "image", provider: "volcengine-seedream", billingUnit: "image",
      inputPrice: 0, outputPrice: 0, unitPrice: 0.2, enabled: true,
    })),
    {
      id: "doubao-seedance-2-0", type: "video", provider: "volcengine-seedance", billingUnit: "second",
      inputPrice: 0, outputPrice: 0, unitPrice: 0.5, enabled: true,
    },
  ]);
  return {
    llm: loadLlmConfig(),
    models,
    modelCatalog: {
      llmProtocols: { "gpt-4.1": "responses", "gpt-4.1-mini": "responses", "o4-mini": "responses" },
      defaultProvider: { llm: "openai", image: "openai-images", video: "volcengine-seedance" },
      providerMap: {
        ...Object.fromEntries(models.filter(m => m.type !== "llm").map(m => [m.id, m.provider])),
        "gpt-image-1": "openai-images",
        "doubao-seedance-2-5": "volcengine-seedance",
        "doubao-seedance-1-5-pro-251215": "volcengine-seedance",
      },
      pricing: {
        "gpt-image-1.5": { inputPrice: 0, outputPrice: 0, unitPrice: 0.4 },
        "doubao-seedream-5-0-pro": { inputPrice: 0, outputPrice: 0, unitPrice: 0.2 },
        "doubao-seedance-2-0": { inputPrice: 0, outputPrice: 0, unitPrice: 0.5 },
      },
      defaultPricing: {
        llm: { inputPrice: 0.001, outputPrice: 0.002, unitPrice: 0 },
        image: { inputPrice: 0, outputPrice: 0, unitPrice: 0.4 },
        video: { inputPrice: 0, outputPrice: 0, unitPrice: 0.5 },
      },
    },
    agent: AppConfigSchema.shape.agent.parse({
      maxIterations: 20,
      maxLlmAttempts: 60,
      maxTotalTokens: 1_000_000,
      maxNoProgressRounds: 3,
      maxParallelTools: 4,
      systemPrompt,
      context: {
        budget: { total: 120000, systemPrompt: 16000, memory: 4000, retrieval: 20000, toolOutput: 20000, history: 44000 },
        maxRawRounds: 15,
        maxCompressionAttempts: 4,
      },
    }),
    debug: process.env.NODE_ENV !== "production" && process.env.DEBUG === "1",
    // Optional local MCP commands are never bundled with the application.
    mcpConfigPath: resolve(root, "config/mcp-servers.json"),
    skillsDir: resolve(root, "skills"),
    db: { path: resolve(dataDir(root), "agent.db") },
  };
}
