import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Cloud,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  TriangleAlert,
  UploadCloud,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { exportCompletedBlogToGoogleDrive } from "@/features/google-drive/exportCompletedBlogToGoogleDrive";
import { getSafeGoogleDriveUrl, openGoogleDriveLink } from "@/features/google-drive/googleDriveUrlSafety";
import { checkBlogQuality } from "@/features/qa-review/blogQualityChecks";
import { QualityChecklistPanel } from "@/features/qa-review/QualityChecklistPanel";
import {
  approveBlogQueueItem,
  getBlogQueueItemWithWebsiteById,
  returnBlogQueueItemToQueue,
  saveQaEditedContent,
} from "@/services/blog-queue-service";
import { getWebsiteProfileById } from "@/services/website-profile-service";
import type { BlogQueueItemWithWebsite } from "@/types/blog-queue";
import type { WebsiteProfileRecord } from "@/types/website";

type LoadState = "loading" | "error" | "ready";
type LeaveDialogSource = "back" | "sidebar" | null;

function formatDateTime(value?: string): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value.includes("T") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function providerLabel(provider?: string): string {
  if (provider === "openai") {
    return "OpenAI";
  }
  if (provider === "anthropic") {
    return "Anthropic";
  }
  return "—";
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function shortenDriveFileId(fileId: string): string {
  if (fileId.length <= 14) {
    return fileId;
  }
  return `${fileId.slice(0, 6)}…${fileId.slice(-4)}`;
}

function MetaField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

interface QAReviewDetailPageProps {
  itemId: number;
  onBack: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  hasPendingNavigation?: boolean;
  onResolvePendingNavigation?: (confirmed: boolean) => void;
  onGoToGoogleDrive?: () => void;
}

type ExportMessageType = "success" | "warning" | "error";

interface ExportMessage {
  type: ExportMessageType;
  text: string;
}

const exportMessageStyles: Record<ExportMessageType, string> = {
  success:
    "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
};

const exportMessageIcons: Record<ExportMessageType, typeof CheckCircle2> = {
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
};

export function QAReviewDetailPage({
  itemId,
  onBack,
  onDirtyChange,
  hasPendingNavigation = false,
  onResolvePendingNavigation,
  onGoToGoogleDrive,
}: QAReviewDetailPageProps) {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [item, setItem] = useState<BlogQueueItemWithWebsite | null>(null);
  const [websiteProfile, setWebsiteProfile] =
    useState<WebsiteProfileRecord | null>(null);

  const [editedContent, setEditedContent] = useState("");
  const [activeTab, setActiveTab] = useState<"edit" | "preview">("edit");
  const [acknowledgedWarnings, setAcknowledgedWarnings] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isReturning, setIsReturning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [showReturnConfirm, setShowReturnConfirm] = useState(false);
  const [showApproveConfirm, setShowApproveConfirm] = useState(false);
  const [leaveDialogSource, setLeaveDialogSource] =
    useState<LeaveDialogSource>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<ExportMessage | null>(
    null
  );
  const [driveConnectionBlocked, setDriveConnectionBlocked] = useState(false);
  const [showUpdateConfirm, setShowUpdateConfirm] = useState(false);
  const [unsavedWebViewLink, setUnsavedWebViewLink] = useState<string | null>(
    null
  );
  const exportingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    try {
      const loaded = await getBlogQueueItemWithWebsiteById(itemId);
      if (!loaded) {
        setLoadError(
          "This blog could not be found. It may have been removed."
        );
        setLoadState("error");
        return;
      }
      const profile = await getWebsiteProfileById(loaded.websiteProfileId);
      setItem(loaded);
      setWebsiteProfile(profile);
      setEditedContent(loaded.finalContent ?? "");
      setLoadState("ready");
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading this blog."
      );
      setLoadState("error");
    }
  }, [itemId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const isBusy = isSaving || isApproving || isReturning;
  const isDirty =
    item?.status === "qa_review" &&
    editedContent.trim() !== (item.finalContent ?? "").trim();

  useEffect(() => {
    onDirtyChange?.(!!isDirty);
  }, [isDirty, onDirtyChange]);

  const contentForQualityCheck =
    item?.status === "completed" ? (item.finalContent ?? "") : editedContent;
  const wordCountTarget =
    item?.wordCountOverride ?? websiteProfile?.defaultWordCount ?? 0;

  const qualityReport = useMemo(() => {
    if (!item || !websiteProfile) {
      return null;
    }
    return checkBlogQuality({
      content: contentForQualityCheck,
      blogTitle: item.title,
      primaryKeyword: item.primaryKeyword,
      requiredBlogStructure: websiteProfile.requiredBlogStructure,
      defaultWordCount: wordCountTarget,
    });
  }, [
    item,
    websiteProfile,
    contentForQualityCheck,
    wordCountTarget,
  ]);

  const hasBlockingErrors = (qualityReport?.errorCount ?? 0) > 0;
  const hasWarnings = (qualityReport?.warningCount ?? 0) > 0;
  const canApprove =
    !hasBlockingErrors && (!hasWarnings || acknowledgedWarnings);

  // The warnings acknowledgement only applies to the content as it stood
  // when it was checked; any further edit requires re-acknowledging.
  useEffect(() => {
    setAcknowledgedWarnings(false);
  }, [editedContent]);

  useEffect(() => {
    if (hasPendingNavigation) {
      setLeaveDialogSource("sidebar");
    }
  }, [hasPendingNavigation]);

  function requestLeave() {
    if (isDirty) {
      setLeaveDialogSource("back");
    } else {
      onBack();
    }
  }

  function handleConfirmLeave() {
    const source = leaveDialogSource;
    setLeaveDialogSource(null);
    if (source === "sidebar") {
      onResolvePendingNavigation?.(true);
    } else {
      onBack();
    }
  }

  function handleCancelLeave() {
    const source = leaveDialogSource;
    setLeaveDialogSource(null);
    if (source === "sidebar") {
      onResolvePendingNavigation?.(false);
    }
  }

  async function handleSaveChanges() {
    if (isBusy || !item || !isDirty) {
      return;
    }
    const trimmed = editedContent.trim();
    if (!trimmed) {
      setActionError("Reviewed content cannot be empty.");
      return;
    }
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const saved = await saveQaEditedContent(item.id, trimmed);
      if (!saved) {
        setActionError(
          "This blog is no longer in QA review. It may have been changed elsewhere."
        );
        await reload();
        return;
      }
      setActionSuccess("Changes saved.");
      await reload();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while saving changes."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmApprove() {
    if (isBusy || !item) {
      return;
    }
    setIsApproving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      if (isDirty) {
        const trimmed = editedContent.trim();
        if (!trimmed) {
          setActionError("Reviewed content cannot be empty.");
          setShowApproveConfirm(false);
          return;
        }
        const saved = await saveQaEditedContent(item.id, trimmed);
        if (!saved) {
          setActionError(
            "This blog is no longer in QA review. It may have been changed elsewhere."
          );
          setShowApproveConfirm(false);
          await reload();
          return;
        }
      }

      const approved = await approveBlogQueueItem(item.id);
      setShowApproveConfirm(false);
      if (!approved) {
        setActionError(
          "This blog is no longer in QA review. It may have been changed elsewhere."
        );
        await reload();
        return;
      }
      setActionSuccess("Blog approved.");
      await reload();
    } catch (error) {
      setShowApproveConfirm(false);
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while approving this blog."
      );
    } finally {
      setIsApproving(false);
    }
  }

  async function handleConfirmReturn() {
    if (isBusy || !item) {
      return;
    }
    setIsReturning(true);
    setActionError(null);
    try {
      const changed = await returnBlogQueueItemToQueue(item.id);
      setShowReturnConfirm(false);
      if (!changed) {
        setActionError(
          "This blog is no longer in QA review. It may have been changed elsewhere."
        );
        await reload();
        return;
      }
      onBack();
    } catch (error) {
      setShowReturnConfirm(false);
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while returning this blog to the queue."
      );
    } finally {
      setIsReturning(false);
    }
  }

  async function handleCopyMarkdown() {
    if (!item) {
      return;
    }
    try {
      await navigator.clipboard.writeText(item.finalContent ?? "");
      setActionSuccess("Copied to clipboard.");
      setActionError(null);
    } catch {
      setActionError("Could not copy to clipboard.");
    }
  }

  async function runExport() {
    if (exportingRef.current || !item) {
      return;
    }
    exportingRef.current = true;
    setIsExporting(true);
    setExportMessage(null);
    setDriveConnectionBlocked(false);
    setUnsavedWebViewLink(null);
    try {
      const result = await exportCompletedBlogToGoogleDrive(item.id);
      if (!isMountedRef.current) {
        return;
      }
      if (result.status === "success") {
        setExportMessage({ type: "success", text: result.message });
        if (result.item) {
          setItem(result.item);
        }
      } else if (result.status === "not_connected") {
        setDriveConnectionBlocked(true);
        setExportMessage({ type: "warning", text: result.message });
      } else if (result.status === "tracking_failed") {
        setExportMessage({ type: "warning", text: result.message });
        setUnsavedWebViewLink(result.webViewLink);
        if (result.item) {
          setItem(result.item);
        }
      } else {
        setExportMessage({ type: "error", text: result.message });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setExportMessage({
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Something went wrong while exporting to Google Drive.",
        });
      }
    } finally {
      exportingRef.current = false;
      if (isMountedRef.current) {
        setIsExporting(false);
      }
    }
  }

  function handleExportClick() {
    if (isExporting) {
      return;
    }
    if (item?.googleDriveFileId) {
      setShowUpdateConfirm(true);
    } else {
      void runExport();
    }
  }

  function handleConfirmUpdateExport() {
    setShowUpdateConfirm(false);
    void runExport();
  }

  async function handleOpenGoogleDoc(link: string) {
    try {
      await openGoogleDriveLink(link);
    } catch (error) {
      setExportMessage({
        type: "error",
        text:
          error instanceof Error ? error.message : "Could not open the link.",
      });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Back to QA Review"
          onClick={requestLeave}
        >
          <ArrowLeft />
        </Button>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">
            {item ? item.title : "Review Blog"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {item
              ? `${item.websiteName} · ${item.primaryKeyword}`
              : "Loading blog details."}
          </p>
        </div>
        {item?.status === "completed" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={handleCopyMarkdown}
          >
            <Copy />
            Copy Markdown
          </Button>
        )}
      </div>

      {loadState === "loading" && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {loadState === "error" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm font-medium">Couldn't load this blog</p>
            <p className="text-sm text-muted-foreground">{loadError}</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={onBack}>
                Back to QA Review
              </Button>
              <Button size="sm" onClick={reload}>
                <RefreshCw />
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {loadState === "ready" && item && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">
                Generation Details
              </CardTitle>
              <CardDescription>
                Provider, model, and timing information for this blog.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-4">
              <MetaField
                label="Writer"
                value={
                  item.writerProvider && item.writerModel
                    ? `${providerLabel(item.writerProvider)} · ${item.writerModel}`
                    : "—"
                }
              />
              <MetaField
                label="Reviewer"
                value={
                  item.reviewerProvider && item.reviewerModel
                    ? `${providerLabel(item.reviewerProvider)} · ${item.reviewerModel}`
                    : "—"
                }
              />
              <MetaField
                label="Tokens (in / out)"
                value={
                  item.inputTokens != null || item.outputTokens != null
                    ? `${item.inputTokens ?? "—"} / ${item.outputTokens ?? "—"}`
                    : "—"
                }
              />
              <MetaField
                label="Generated"
                value={formatDateTime(item.generationCompletedAt)}
              />
              <MetaField label="Updated" value={formatDateTime(item.updatedAt)} />
              {item.status === "completed" && (
                <MetaField
                  label="Approved"
                  value={formatDateTime(item.approvedAt)}
                />
              )}
            </CardContent>
          </Card>

          {item.status === "completed" && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-3 py-2 text-sm text-green-700 dark:text-green-400"
            >
              <CheckCircle2 className="size-4 shrink-0" />
              <p>Approved on {formatDateTime(item.approvedAt)}.</p>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{actionError}</p>
            </div>
          )}
          {actionSuccess && !actionError && (
            <p className="text-xs text-muted-foreground">{actionSuccess}</p>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">
                Original Writer Draft
              </CardTitle>
              <CardDescription>
                The first draft, before the reviewer's changes.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="max-h-96 overflow-y-auto rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-wrap">
                {item.draftContent || "No writer draft was saved."}
              </div>
            </CardContent>
          </Card>

          {item.status === "qa_review" && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  Reviewed Final Blog
                </CardTitle>
                <CardDescription>
                  Edit the reviewed content below before approving it.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Tabs
                  value={activeTab}
                  onValueChange={(value) =>
                    setActiveTab(value as "edit" | "preview")
                  }
                >
                  <TabsList>
                    <TabsTrigger value="edit">Edit</TabsTrigger>
                    <TabsTrigger value="preview">Preview</TabsTrigger>
                  </TabsList>
                  <TabsContent value="edit">
                    <Textarea
                      aria-label="Reviewed final blog content"
                      value={editedContent}
                      disabled={isBusy}
                      onChange={(event) =>
                        setEditedContent(event.target.value)
                      }
                      className="min-h-[420px] font-mono text-sm"
                    />
                  </TabsContent>
                  <TabsContent value="preview">
                    <div className="min-h-[420px] rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-wrap">
                      {editedContent || "Nothing to preview yet."}
                    </div>
                  </TabsContent>
                </Tabs>
                <p className="text-xs text-muted-foreground">
                  {countWords(editedContent)} words
                </p>
              </CardContent>
            </Card>
          )}

          {item.status === "completed" && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  Reviewed Final Blog
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-wrap">
                  {item.finalContent || "No final content was saved."}
                </div>
              </CardContent>
            </Card>
          )}

          {item.status === "completed" && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  Google Drive
                </CardTitle>
                <CardDescription>
                  Export this approved blog to a Google Doc.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {item.googleDriveFileId ? (
                  <p className="text-sm text-muted-foreground">
                    Exported {formatDateTime(item.googleDriveExportedAt)} ·
                    File {shortenDriveFileId(item.googleDriveFileId)}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Not exported yet.
                  </p>
                )}

                {exportMessage &&
                  (() => {
                    const ExportIcon = exportMessageIcons[exportMessage.type];
                    return (
                      <div
                        role="status"
                        className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${exportMessageStyles[exportMessage.type]}`}
                      >
                        <ExportIcon className="mt-0.5 size-4 shrink-0" />
                        <p>{exportMessage.text}</p>
                      </div>
                    );
                  })()}

                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const safeLink =
                      getSafeGoogleDriveUrl(item.googleDriveWebViewLink) ??
                      unsavedWebViewLink;
                    return (
                      safeLink && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenGoogleDoc(safeLink)}
                        >
                          <ExternalLink />
                          Open Google Doc
                        </Button>
                      )
                    );
                  })()}

                  {driveConnectionBlocked ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onGoToGoogleDrive}
                    >
                      <Cloud />
                      Go to Google Drive
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      disabled={isExporting}
                      onClick={handleExportClick}
                    >
                      {isExporting ? (
                        <>
                          <Loader2 className="animate-spin" />
                          Exporting...
                        </>
                      ) : item.googleDriveFileId ? (
                        <>
                          <RefreshCw />
                          Update Google Doc
                        </>
                      ) : (
                        <>
                          <UploadCloud />
                          Export to Google Docs
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {qualityReport &&
            (item.status === "qa_review" || item.status === "completed") && (
              <QualityChecklistPanel
                report={qualityReport}
                wordCountTarget={wordCountTarget}
              />
            )}

          {item.status !== "qa_review" && item.status !== "completed" && (
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
                <TriangleAlert className="size-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  This blog is no longer ready for review
                </p>
                <p className="text-sm text-muted-foreground">
                  Its status changed elsewhere and is now "{item.status}".
                </p>
                <Button size="sm" variant="outline" onClick={onBack}>
                  Back to QA Review
                </Button>
              </CardContent>
            </Card>
          )}

          {item.status === "qa_review" && (
            <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-3 border-t bg-background px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {hasBlockingErrors && (
                <p className="text-xs text-destructive">
                  Fix the quality check errors above before approving this
                  blog.
                </p>
              )}
              {!hasBlockingErrors && hasWarnings && (
                <Label htmlFor="acknowledge-warnings" className="text-xs font-normal">
                  <Checkbox
                    id="acknowledge-warnings"
                    checked={acknowledgedWarnings}
                    onCheckedChange={(checked) =>
                      setAcknowledgedWarnings(checked === true)
                    }
                  />
                  I reviewed the remaining warnings.
                </Label>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => setShowReturnConfirm(true)}
                >
                  <RotateCcw />
                  Return to Queue
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy || !isDirty}
                  onClick={handleSaveChanges}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save />
                      Save Changes
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  disabled={isBusy || !canApprove}
                  onClick={() => setShowApproveConfirm(true)}
                >
                  {isApproving ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Approving...
                    </>
                  ) : (
                    <>
                      <ShieldCheck />
                      Approve Blog
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={showReturnConfirm}
        onOpenChange={(open) => {
          if (!open && !isReturning) {
            setShowReturnConfirm(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Return this blog to the queue?</DialogTitle>
            <DialogDescription>
              This will send the blog back to "Queued" for regeneration. The
              current writer draft and reviewed content are kept as history
              until a new generation succeeds.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isReturning}
              onClick={() => setShowReturnConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isReturning}
              onClick={handleConfirmReturn}
            >
              {isReturning ? (
                <>
                  <Loader2 className="animate-spin" />
                  Returning...
                </>
              ) : (
                <>
                  <RotateCcw />
                  Return to Queue
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showApproveConfirm}
        onOpenChange={(open) => {
          if (!open && !isApproving) {
            setShowApproveConfirm(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve this blog?</DialogTitle>
            <DialogDescription>
              {isDirty
                ? "Your unsaved edits will be saved first, then this blog will be marked completed."
                : "This blog will be marked completed."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isApproving}
              onClick={() => setShowApproveConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={isApproving || !canApprove}
              onClick={handleConfirmApprove}
            >
              {isApproving ? (
                <>
                  <Loader2 className="animate-spin" />
                  Approving...
                </>
              ) : (
                <>
                  <ShieldCheck />
                  Approve Blog
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showUpdateConfirm}
        onOpenChange={(open) => {
          if (!open) {
            setShowUpdateConfirm(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update the existing Google Doc?</DialogTitle>
            <DialogDescription>
              This replaces the Google Doc's current contents with the
              approved blog stored in this app.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowUpdateConfirm(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleConfirmUpdateExport}>
              <RefreshCw />
              Update Google Doc
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={leaveDialogSource !== null}
        onOpenChange={(open) => {
          if (!open) {
            handleCancelLeave();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits to this blog's reviewed content. Leaving
              now will discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelLeave}>
              Keep Editing
            </Button>
            <Button variant="destructive" onClick={handleConfirmLeave}>
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
