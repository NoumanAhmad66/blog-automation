import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  FileText,
  Globe,
  ListChecks,
  Loader2,
  MoreVertical,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { Badge, type badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  runBatchGeneration,
  type BatchGenerationProgress,
  type BatchGenerationSummary,
} from "@/features/blog-queue/batchGenerationService";
import { generateBlogQueueItem } from "@/features/blog-queue/blogGenerationService";
import {
  deleteBlogQueueItem,
  listBlogQueueItems,
  listFailedItemIds,
  listQueuedItemIds,
  recoverInterruptedGenerations,
} from "@/services/blog-queue-service";
import { getWebsiteProfiles } from "@/services/website-profile-service";
import type { BlogQueueItemWithWebsite, BlogStatus } from "@/types/blog-queue";
import type { VariantProps } from "class-variance-authority";

type ActionMessageType = "success" | "warning" | "error";

interface ActionMessage {
  type: ActionMessageType;
  text: string;
}

const actionMessageStyles: Record<ActionMessageType, string> = {
  success:
    "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
};

const actionMessageIcons: Record<ActionMessageType, typeof CheckCircle2> = {
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
};

type LoadState = "loading" | "error" | "ready";
type StatusFilter = "all" | BlogStatus;

const statusFilters: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "queued", label: "Queued" },
  { value: "generating", label: "Generating" },
  { value: "qa_review", label: "In QA" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
];

const statusLabels: Record<BlogStatus, string> = {
  queued: "Queued",
  generating: "Generating",
  qa_review: "In QA",
  completed: "Completed",
  failed: "Failed",
};

const statusBadgeVariants: Record<
  BlogStatus,
  VariantProps<typeof badgeVariants>["variant"]
> = {
  queued: "outline",
  generating: "secondary",
  qa_review: "secondary",
  completed: "default",
  failed: "destructive",
};

function formatDateTime(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function summarizeBatch(
  label: string,
  summary: BatchGenerationSummary,
): ActionMessage {
  if (summary.preflightMessage) {
    return { type: "warning", text: summary.preflightMessage };
  }
  const parts = `${summary.succeeded} succeeded, ${summary.failed} failed, ${summary.skipped} skipped`;
  return {
    type: summary.failed > 0 ? "warning" : "success",
    text: `${label} finished${summary.stopped ? " (stopped early)" : ""}: ${parts} of ${summary.total}.`,
  };
}

interface BlogQueuePageProps {
  onAddBlogs: () => void;
  onCreateWebsiteProfile: () => void;
  hasPendingNavigation?: boolean;
  onResolvePendingNavigation?: (confirmed: boolean) => void;
  onBatchActiveChange?: (active: boolean) => void;
}

export function BlogQueuePage({
  onAddBlogs,
  onCreateWebsiteProfile,
  hasPendingNavigation = false,
  onResolvePendingNavigation,
  onBatchActiveChange,
}: BlogQueuePageProps) {
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [items, setItems] = useState<BlogQueueItemWithWebsite[]>([]);
  const [hasActiveWebsites, setHasActiveWebsites] = useState(true);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<BlogQueueItemWithWebsite | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<ActionMessage | null>(
    null
  );

  const [isBatchActive, setIsBatchActive] = useState(false);
  const [batchProgress, setBatchProgress] =
    useState<BatchGenerationProgress | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const isMountedRef = useRef(true);
  const batchActiveRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const refreshingRef = useRef(false);
  const refreshPendingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadQueue = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const [queueItems, activeProfiles] = await Promise.all([
        listBlogQueueItems(),
        getWebsiteProfiles("active"),
      ]);
      if (!isMountedRef.current) {
        return;
      }
      setItems(queueItems);
      setHasActiveWebsites(activeProfiles.length > 0);
      setState("ready");
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading the blog queue."
      );
      setState("error");
    }
  }, []);

  // Runs once, before the first load: recovers any row left stuck in
  // `generating` by a prior crash/close (see `recoverInterruptedGenerations`)
  // and only then loads the queue, so the two never run concurrently.
  // Deliberately excluded from `loadQueue`/`requestQueueRefresh` so it
  // never repeats on a filter change or manual refresh.
  const runStartupSequence = useCallback(async () => {
    let recoveredCount = 0;
    let recoveryFailed = false;
    try {
      recoveredCount = await recoverInterruptedGenerations();
    } catch {
      recoveryFailed = true;
    }

    await loadQueue();

    if (!isMountedRef.current) {
      return;
    }
    if (recoveredCount > 0) {
      setActionMessage({
        type: "warning",
        text: `Recovered ${recoveredCount} interrupted generation${recoveredCount === 1 ? "" : "s"}. You can retry them now.`,
      });
    } else if (recoveryFailed) {
      setActionMessage({
        type: "warning",
        text: "Could not check for interrupted generations. The blog queue was still loaded.",
      });
    }
  }, [loadQueue]);

  useEffect(() => {
    void runStartupSequence();
    // Deliberately runs once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Serialized, coalesced refresh: never runs two loads concurrently, and
  // collapses any refreshes requested while one is already in flight into
  // a single trailing reload.
  const requestQueueRefresh = useCallback(() => {
    if (refreshingRef.current) {
      refreshPendingRef.current = true;
      return;
    }
    refreshingRef.current = true;
    void loadQueue().finally(() => {
      refreshingRef.current = false;
      if (refreshPendingRef.current) {
        refreshPendingRef.current = false;
        requestQueueRefresh();
      }
    });
  }, [loadQueue]);

  useEffect(() => {
    onBatchActiveChange?.(isBatchActive);
  }, [isBatchActive, onBatchActiveChange]);

  useEffect(() => {
    if (hasPendingNavigation) {
      setShowLeaveConfirm(true);
    }
  }, [hasPendingNavigation]);

  // Warn on an actual OS/browser window-close attempt while a batch is
  // running, and always remove the listener on cleanup.
  useEffect(() => {
    if (!isBatchActive) {
      return;
    }
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isBatchActive]);

  function handleConfirmLeave() {
    setShowLeaveConfirm(false);
    if (isBatchActive) {
      stopRequestedRef.current = true;
      setBatchProgress((prev) =>
        prev ? { ...prev, stopRequested: true } : prev
      );
    }
    onResolvePendingNavigation?.(true);
  }

  function handleCancelLeave() {
    setShowLeaveConfirm(false);
    onResolvePendingNavigation?.(false);
  }

  function handleDeleteRequest(item: BlogQueueItemWithWebsite) {
    setDeleteError(null);
    setDeleteTarget(item);
  }

  function handleDeleteDialogOpenChange(open: boolean) {
    if (!open && busyId === null) {
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || busyId !== null) {
      return;
    }
    setBusyId(deleteTarget.id);
    setDeleteError(null);
    try {
      await deleteBlogQueueItem(deleteTarget.id);
      setDeleteTarget(null);
      await loadQueue();
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : "Something went wrong while removing this blog from the queue."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleGenerate(item: BlogQueueItemWithWebsite) {
    if (busyId !== null || isBatchActive) {
      return;
    }
    setBusyId(item.id);
    setActionMessage(null);
    try {
      const outcome = await generateBlogQueueItem(item.id);
      if (outcome.finalStatus === "qa_review") {
        setActionMessage({ type: "success", text: outcome.message });
      } else if (outcome.finalStatus === "skipped") {
        setActionMessage({ type: "warning", text: outcome.message });
      } else {
        setActionMessage({ type: "error", text: outcome.message });
      }
      await loadQueue();
    } catch (error) {
      setActionMessage({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Something went wrong while generating this blog.",
      });
      await loadQueue();
    } finally {
      setBusyId(null);
    }
  }

  async function startBatch(label: string, fetchIds: () => Promise<number[]>) {
    if (batchActiveRef.current) {
      return;
    }
    batchActiveRef.current = true;
    setIsBatchActive(true);
    setActionMessage(null);

    try {
      const ids = await fetchIds();
      if (ids.length === 0) {
        return;
      }

      stopRequestedRef.current = false;
      setBatchProgress({
        total: ids.length,
        started: 0,
        finished: 0,
        succeeded: 0,
        failed: 0,
        skipped: 0,
        currentItemIds: [],
        stopRequested: false,
      });

      const summary = await runBatchGeneration({
        itemIds: ids,
        onProgress: (progress) => {
          if (!isMountedRef.current) {
            return;
          }
          setBatchProgress(progress);
          requestQueueRefresh();
        },
        shouldStop: () => stopRequestedRef.current,
      });

      if (!isMountedRef.current) {
        return;
      }
      setActionMessage(summarizeBatch(label, summary));
    } catch (error) {
      if (isMountedRef.current) {
        setActionMessage({
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Something went wrong while running the batch.",
        });
      }
    } finally {
      batchActiveRef.current = false;
      if (isMountedRef.current) {
        setIsBatchActive(false);
        setBatchProgress(null);
      }
      requestQueueRefresh();
    }
  }

  function handleGenerateAllQueued() {
    void startBatch("Generate All Queued", listQueuedItemIds);
  }

  function handleRetryAllFailed() {
    void startBatch("Retry All Failed", listFailedItemIds);
  }

  function handleStopBatch() {
    stopRequestedRef.current = true;
    setBatchProgress((prev) =>
      prev ? { ...prev, stopRequested: true } : prev
    );
  }

  const isDeleting = busyId !== null && busyId === deleteTarget?.id;

  const counts = statusFilters.reduce<Record<StatusFilter, number>>(
    (acc, filter) => {
      acc[filter.value] =
        filter.value === "all"
          ? items.length
          : items.filter((item) => item.status === filter.value).length;
      return acc;
    },
    { all: 0, queued: 0, generating: 0, qa_review: 0, completed: 0, failed: 0 }
  );

  const filteredItems =
    statusFilter === "all"
      ? items
      : items.filter((item) => item.status === statusFilter);

  const batchProgressPercent =
    batchProgress && batchProgress.total > 0
      ? Math.round((batchProgress.finished / batchProgress.total) * 100)
      : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Blog Queue</h2>
        <p className="text-sm text-muted-foreground">
          Blogs queued here are ready for generation.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {state === "ready" && (
          <Tabs
            value={statusFilter}
            onValueChange={(value) => setStatusFilter(value as StatusFilter)}
          >
            <TabsList>
              {statusFilters.map((filter) => (
                <TabsTrigger key={filter.value} value={filter.value}>
                  {filter.label} ({counts[filter.value]})
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {!isBatchActive ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={counts.queued === 0}
                onClick={handleGenerateAllQueued}
              >
                <Sparkles />
                Generate All Queued
                {counts.queued > 0 ? ` (${counts.queued})` : ""}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={counts.failed === 0}
                onClick={handleRetryAllFailed}
              >
                <RefreshCw />
                Retry All Failed
                {counts.failed > 0 ? ` (${counts.failed})` : ""}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              disabled={batchProgress?.stopRequested ?? false}
              onClick={handleStopBatch}
            >
              <Square />
              Stop Batch
            </Button>
          )}
        </div>
      </div>

      {batchProgress && (
        <Card>
          <CardContent className="flex flex-col gap-3 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">
                {batchProgress.finished} / {batchProgress.total} finished
              </span>
              <span className="text-muted-foreground">
                {batchProgress.currentItemIds.length} processing
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${batchProgressPercent}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              <span>Succeeded: {batchProgress.succeeded}</span>
              <span>Failed: {batchProgress.failed}</span>
              <span>Skipped: {batchProgress.skipped}</span>
            </div>
            {batchProgress.stopRequested && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Stopping after current blogs finish...
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {deleteError && !deleteTarget && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <p>{deleteError}</p>
        </div>
      )}

      {actionMessage &&
        (() => {
          const MessageIcon = actionMessageIcons[actionMessage.type];
          return (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${actionMessageStyles[actionMessage.type]}`}
            >
              <MessageIcon className="mt-0.5 size-4 shrink-0" />
              <p>{actionMessage.text}</p>
            </div>
          );
        })()}

      {state === "loading" && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {state === "error" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm font-medium">Couldn't load the blog queue</p>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
            <Button size="sm" variant="outline" onClick={loadQueue}>
              <RefreshCw />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && items.length === 0 && !hasActiveWebsites && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Globe className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              An active website profile is required
            </p>
            <p className="text-sm text-muted-foreground">
              Create a website profile before you can queue blogs for it.
            </p>
            <Button
              size="sm"
              onClick={onCreateWebsiteProfile}
              className="mt-2"
            >
              <Plus />
              Create Website Profile
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && items.length === 0 && hasActiveWebsites && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <ListChecks className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">No blogs queued yet</p>
            <p className="text-sm text-muted-foreground">
              Add blogs for one of your websites to get started.
            </p>
            <Button size="sm" onClick={onAddBlogs} className="mt-2">
              <Plus />
              Add Blogs
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && items.length > 0 && filteredItems.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <FileText className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              No blogs with this status
            </p>
            <p className="text-sm text-muted-foreground">
              Try a different filter to see other blogs in the queue.
            </p>
          </CardContent>
        </Card>
      )}

      {state === "ready" && filteredItems.length > 0 && (
        <Card>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Website</TableHead>
                  <TableHead>Blog Title</TableHead>
                  <TableHead>Primary Keyword</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => {
                  const isRowBusy = busyId === item.id;
                  const canRemove =
                    item.status === "queued" || item.status === "failed";
                  const canGenerate = item.status === "queued";
                  const canRetry = item.status === "failed";
                  const hasRowActions = canRemove;
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="px-4">
                        {item.websiteName}
                      </TableCell>
                      <TableCell>{item.title}</TableCell>
                      <TableCell>{item.primaryKeyword}</TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <Badge variant={statusBadgeVariants[item.status]}>
                            {statusLabels[item.status]}
                          </Badge>
                          {item.status === "failed" && item.errorMessage && (
                            <p
                              role="alert"
                              className="max-w-xs text-xs text-destructive"
                            >
                              {item.errorMessage}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDateTime(item.createdAt)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        {hasRowActions && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                disabled={isRowBusy || isBatchActive}
                                aria-label={`Actions for ${item.title}`}
                              >
                                {isRowBusy ? (
                                  <Loader2 className="animate-spin" />
                                ) : (
                                  <MoreVertical />
                                )}
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {canGenerate && (
                                <DropdownMenuItem
                                  onClick={() => handleGenerate(item)}
                                >
                                  <Sparkles />
                                  Generate
                                </DropdownMenuItem>
                              )}
                              {canRetry && (
                                <DropdownMenuItem
                                  onClick={() => handleGenerate(item)}
                                >
                                  <RefreshCw />
                                  Retry Generation
                                </DropdownMenuItem>
                              )}
                              {(canGenerate || canRetry) && (
                                <DropdownMenuSeparator />
                              )}
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => handleDeleteRequest(item)}
                              >
                                <Trash2 />
                                Remove from Queue
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!deleteTarget} onOpenChange={handleDeleteDialogOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove blog from queue?</DialogTitle>
            <DialogDescription>
              {deleteTarget && (
                <>
                  This will permanently remove{" "}
                  <strong>{deleteTarget.title}</strong> from the blog queue.
                  This action cannot be undone.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {deleteError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{deleteError}</p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isDeleting}
              onClick={handleConfirmDelete}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="animate-spin" />
                  Removing...
                </>
              ) : (
                <>
                  <Trash2 />
                  Remove from Queue
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showLeaveConfirm}
        onOpenChange={(open) => {
          if (!open) {
            handleCancelLeave();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave while a batch is running?</DialogTitle>
            <DialogDescription>
              Leaving stops scheduling new blogs. Any blogs already being
              generated may still finish in the background.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelLeave}>
              Stay Here
            </Button>
            <Button variant="destructive" onClick={handleConfirmLeave}>
              Leave and Stop Scheduling
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
