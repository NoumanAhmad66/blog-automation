import type { AiProvider } from "@/features/settings/modelService";

export interface AiConfiguration {
  writerProvider: AiProvider | null;
  writerModel: string | null;
  reviewerProvider: AiProvider | null;
  reviewerModel: string | null;
  updatedAt: string;
}

export interface AiConfigurationInput {
  writerProvider: AiProvider | null;
  writerModel: string | null;
  reviewerProvider: AiProvider | null;
  reviewerModel: string | null;
}
