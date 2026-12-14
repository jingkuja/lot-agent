import {
  MockGenerationClient,
  type CreateResult,
  type GenerationCallOptions,
  type PollResult,
  type ReferenceMedia,
} from "./generation-common.js";

/** Image generation request. Independent from video — no duration/ratio. */
export interface ImageGenerationRequest {
  prompt: string;
  model?: string;
  size?: string;
  n?: number;
  quality?: string;
  media?: ReferenceMedia[];
}

export interface ImageGenerationProvider {
  create(req: ImageGenerationRequest, options?: GenerationCallOptions): Promise<CreateResult>;
  poll(taskId: string, options?: GenerationCallOptions): Promise<PollResult>;
}

/** Infrastructure is supplied by the server; receipts never contain model credentials. */
export interface ImageCallReceipt {
  state: "submitting" | "submitted" | "completed" | "failed" | "unknown";
  fingerprint: string;
  vendorId?: string;
  gatewayRequestId?: string;
  result?: PollResult;
  error?: string;
}

export interface ImageCallStore {
  claim(slot: number, fingerprint: string): Promise<boolean>;
  get(slot: number): Promise<ImageCallReceipt | null>;
  save(slot: number, receipt: ImageCallReceipt): Promise<void>;
}

export class MockImageGenerationProvider
  extends MockGenerationClient<ImageGenerationRequest>
  implements ImageGenerationProvider
{
  constructor(durationMs?: number, now?: () => number) {
    super("image", durationMs, now);
  }
}
