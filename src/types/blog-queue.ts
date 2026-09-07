export type BlogStatus =
  | "queued"
  | "generating"
  | "qa_review"
  | "completed"
  | "failed";

export interface BlogQueueItem {
  id: number;
  websiteProfileId: number;
  title: string;
  primaryKeyword: string;
  targetLocationOverride?: string;
  wordCountOverride?: number;
  specialInstructions?: string;
  status: BlogStatus;
  draftContent?: string;
  finalContent?: string;
  qaReport?: string;
  errorMessage?: string;
  writerProvider?: string;
  writerModel?: string;
  reviewerProvider?: string;
  reviewerModel?: string;
  inputTokens?: number;
  outputTokens?: number;
  generationStartedAt?: string;
  generationCompletedAt?: string;
  qaEditedAt?: string;
  approvedAt?: string;
  googleDriveFileId?: string;
  googleDriveWebViewLink?: string;
  googleDriveExportedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BlogQueueItemWithWebsite extends BlogQueueItem {
  websiteName: string;
}

export interface CreateBlogQueueInput {
  websiteProfileId: number;
  title: string;
  primaryKeyword: string;
  targetLocationOverride?: string;
  wordCountOverride?: number;
  specialInstructions?: string;
}
