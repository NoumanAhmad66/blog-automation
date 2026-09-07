import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  Inbox,
  Loader2,
  Pencil,
  Plug,
  RefreshCw,
  Square,
  Trash2,
  TriangleAlert,
  UploadCloud,
  Unplug,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { exportCompletedBlogToGoogleDrive } from "@/features/google-drive/exportCompletedBlogToGoogleDrive";
import { GoogleOAuthClientForm } from "@/features/google-drive/GoogleOAuthClientForm";
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  deleteGoogleOAuthClient,
  getGoogleDriveStatus,
  type GoogleDriveConnectionResult,
} from "@/features/google-drive/googleDriveService";
import {
  getSafeGoogleDriveUrl,
  openGoogleDriveLink,
} from "@/features/google-drive/googleDriveUrlSafety";
import {
  listBlogQueueItemsByStatus,
  listExportedBlogQueueItems,
} from "@/services/blog-queue-service";
import type { BlogQueueItemWithWebsite } from "@/types/blog-queue";

type LoadState = "loading" | "error" | "ready";
type MessageType = "success" | "warning" | "error";

interface ActionMessage {
  type: MessageType;
  text: string;
}

const messageStyles: Record<MessageType, string> = {
  success:
    "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
};

const messageIcons: Record<MessageType, typeof CheckCircle2> = {
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
};

const REMOVE_CONFIRMATION_TEXT = "REMOVE";

interface BatchExportProgress {
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  currentTitle: string | null;
  stopRequested: boolean;
}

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

const DISCONNECTED_STATUS: GoogleDriveConnectionResult = {
  status: "disconnected",
  message: "",
  account: null,
};

const NOT_CONFIGURED_STATUS: GoogleDriveConnectionResult = {
  status: "not_configured",
  message: "",
  account: null,
};

function MessageBanner({ message }: { message: ActionMessage }) {
  const Icon = messageIcons[message.type];
  return (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${messageStyles[message.type]}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <p>{message.text}</p>
    </div>
  );
}

interface GoogleDrivePageProps {
  hasPendingNavigation?: boolean;
  onResolvePendingNavigation?: (confirmed: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function GoogleDrivePage({
  hasPendingNavigation = false,
  onResolvePendingNavigation,
  onDirtyChange,
}: GoogleDrivePageProps) {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<GoogleDriveConnectionResult | null>(
    null
  );

  const [actionMessage, setActionMessage] = useState<ActionMessage | null>(
    null
  );

  const [isReplacing, setIsReplacing] = useState(false);
  const [replaceDirty, setReplaceDirty] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const [isConnecting, setIsConnecting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [removeConfirmText, setRemoveConfirmText] = useState("");
  const [isRemoving, setIsRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [exportedItems, setExportedItems] = useState<
    BlogQueueItemWithWebsite[]
  >([]);
  const [exportedLoadState, setExportedLoadState] =
    useState<LoadState>("loading");
  const [exportedLoadError, setExportedLoadError] = useState<string | null>(
    null
  );
  const [exportedLinkError, setExportedLinkError] = useState<string | null>(
    null
  );

  const [isBatchExporting, setIsBatchExporting] = useState(false);
  const [batchExportProgress, setBatchExportProgress] =
    useState<BatchExportProgress | null>(null);
  const [batchExportError, setBatchExportError] = useState<string | null>(
    null
  );

  const isMountedRef = useRef(true);
  const connectingRef = useRef(false);
  const refreshingRef = useRef(false);
  const disconnectingRef = useRef(false);
  const removingRef = useRef(false);
  const batchExportingRef = useRef(false);
  const stopExportRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // This local history reads only from SQLite, so it loads and stays
  // visible independently of the live Drive connection status above.
  const loadExportedItems = useCallback(async () => {
    setExportedLoadState("loading");
    setExportedLoadError(null);
    try {
      const items = await listExportedBlogQueueItems();
      if (!isMountedRef.current) {
        return;
      }
      setExportedItems(items);
      setExportedLoadState("ready");
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      setExportedLoadError(
        error instanceof Error
          ? error.message
          : "Could not load exported blogs."
      );
      setExportedLoadState("error");
    }
  }, []);

  useEffect(() => {
    void loadExportedItems();
  }, [loadExportedItems]);

  async function handleOpenExportedDoc(link: string) {
    setExportedLinkError(null);
    try {
      await openGoogleDriveLink(link);
    } catch (error) {
      setExportedLinkError(
        error instanceof Error ? error.message : "Could not open the link."
      );
    }
  }

  // Exports every approved blog that does not already have a tracked
  // Google Drive file, one at a time (concurrency 1), reusing the same
  // single-item orchestration the QA review page uses. A single item's
  // failure never stops the rest; Stop only prevents the *next* item
  // from starting — an export already in flight is always let finish.
  async function handleExportAllApproved() {
    if (batchExportingRef.current) {
      return;
    }
    batchExportingRef.current = true;
    setIsBatchExporting(true);
    setBatchExportError(null);
    setActionMessage(null);
    stopExportRef.current = false;

    try {
      const connectionStatus = await getGoogleDriveStatus();
      if (!isMountedRef.current) {
        return;
      }
      if (connectionStatus.status !== "connected") {
        setBatchExportError(
          connectionStatus.message ||
            "Connect Google Drive before exporting."
        );
        return;
      }

      const completedItems = await listBlogQueueItemsByStatus("completed");
      if (!isMountedRef.current) {
        return;
      }
      // A stable snapshot taken once up front, per item id/title — later
      // changes elsewhere never add to or reorder this run.
      const eligible = completedItems
        .filter((item) => !item.googleDriveFileId)
        .map((item) => ({ id: item.id, title: item.title }));

      if (eligible.length === 0) {
        setActionMessage({
          type: "success",
          text: "No approved blogs are waiting to be exported.",
        });
        return;
      }

      let succeeded = 0;
      let failed = 0;
      setBatchExportProgress({
        total: eligible.length,
        completed: 0,
        succeeded: 0,
        failed: 0,
        currentTitle: eligible[0].title,
        stopRequested: false,
      });

      for (const current of eligible) {
        if (stopExportRef.current) {
          break;
        }
        if (isMountedRef.current) {
          setBatchExportProgress((prev) =>
            prev ? { ...prev, currentTitle: current.title } : prev
          );
        }

        const result = await exportCompletedBlogToGoogleDrive(current.id);
        if (result.status === "success") {
          succeeded += 1;
        } else {
          failed += 1;
        }

        if (isMountedRef.current) {
          setBatchExportProgress((prev) =>
            prev
              ? { ...prev, completed: prev.completed + 1, succeeded, failed }
              : prev
          );
        }
      }

      if (isMountedRef.current) {
        const stopped = stopExportRef.current;
        setActionMessage({
          type: failed > 0 ? "warning" : "success",
          text: `Exported ${succeeded} of ${eligible.length} approved blog${eligible.length === 1 ? "" : "s"}${failed > 0 ? `, ${failed} failed` : ""}${stopped ? " (stopped early)" : ""}.`,
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setBatchExportError(
          error instanceof Error
            ? error.message
            : "Something went wrong while exporting approved blogs."
        );
      }
    } finally {
      batchExportingRef.current = false;
      if (isMountedRef.current) {
        setIsBatchExporting(false);
        setBatchExportProgress(null);
      }
      // Safe even if this page has since unmounted: it checks
      // `isMountedRef` internally before touching state.
      void loadExportedItems();
    }
  }

  function handleStopExportAll() {
    stopExportRef.current = true;
    setBatchExportProgress((prev) =>
      prev ? { ...prev, stopRequested: true } : prev
    );
  }

  const loadStatus = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    try {
      const result = await getGoogleDriveStatus();
      if (!isMountedRef.current) {
        return;
      }
      setStatus(result);
      setLoadState("ready");
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not check Google Drive status."
      );
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    onDirtyChange?.(replaceDirty || isBatchExporting);
  }, [replaceDirty, isBatchExporting, onDirtyChange]);

  useEffect(() => {
    if (hasPendingNavigation) {
      setShowLeaveConfirm(true);
    }
  }, [hasPendingNavigation]);

  function handleConfirmLeave() {
    setShowLeaveConfirm(false);
    setIsReplacing(false);
    setReplaceDirty(false);
    if (isBatchExporting) {
      stopExportRef.current = true;
      setBatchExportProgress((prev) =>
        prev ? { ...prev, stopRequested: true } : prev
      );
    }
    onResolvePendingNavigation?.(true);
  }

  function handleCancelLeave() {
    setShowLeaveConfirm(false);
    onResolvePendingNavigation?.(false);
  }

  function handleStartReplace() {
    setActionMessage(null);
    setIsReplacing(true);
  }

  function handleCancelReplace() {
    setIsReplacing(false);
    setReplaceDirty(false);
  }

  async function handleClientSaved() {
    setIsReplacing(false);
    setReplaceDirty(false);
    setActionMessage({ type: "success", text: "OAuth configuration saved." });
    // The saved client may not match a refresh token saved under a
    // previous client, so the real connection state must be re-checked
    // rather than assumed.
    try {
      const result = await getGoogleDriveStatus();
      if (isMountedRef.current) {
        setStatus(result);
      }
    } catch {
      // Saving already succeeded; a transient status-check failure here
      // does not need its own error banner. Refresh Status can retry.
    }
  }

  async function handleConnect() {
    if (connectingRef.current) {
      return;
    }
    connectingRef.current = true;
    setIsConnecting(true);
    setActionMessage(null);
    try {
      const result = await connectGoogleDrive();
      if (!isMountedRef.current) {
        return;
      }
      setStatus(result);
      if (result.status === "connected") {
        setActionMessage({ type: "success", text: result.message });
      } else if (result.status === "authorization_cancelled") {
        setActionMessage({ type: "warning", text: result.message });
      } else {
        setActionMessage({ type: "error", text: result.message });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setActionMessage({
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Something went wrong while connecting to Google Drive.",
        });
      }
    } finally {
      connectingRef.current = false;
      if (isMountedRef.current) {
        setIsConnecting(false);
      }
    }
  }

  async function handleRefreshStatus() {
    if (refreshingRef.current) {
      return;
    }
    refreshingRef.current = true;
    setIsRefreshing(true);
    setActionMessage(null);
    try {
      const result = await getGoogleDriveStatus();
      if (isMountedRef.current) {
        setStatus(result);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setActionMessage({
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Could not check Google Drive status.",
        });
      }
    } finally {
      refreshingRef.current = false;
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }

  function requestDisconnect() {
    setActionMessage(null);
    setDisconnectError(null);
    setShowDisconnectConfirm(true);
  }

  function handleDisconnectDialogOpenChange(open: boolean) {
    if (!open && !isDisconnecting) {
      setShowDisconnectConfirm(false);
      setDisconnectError(null);
    }
  }

  async function handleConfirmDisconnect() {
    if (disconnectingRef.current) {
      return;
    }
    disconnectingRef.current = true;
    setIsDisconnecting(true);
    setDisconnectError(null);
    try {
      await disconnectGoogleDrive();
      if (isMountedRef.current) {
        setStatus(DISCONNECTED_STATUS);
        setShowDisconnectConfirm(false);
        setActionMessage({
          type: "success",
          text: "Google Drive disconnected.",
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setDisconnectError(
          error instanceof Error
            ? error.message
            : "Something went wrong while disconnecting Google Drive."
        );
      }
    } finally {
      disconnectingRef.current = false;
      if (isMountedRef.current) {
        setIsDisconnecting(false);
      }
    }
  }

  function requestRemove() {
    setActionMessage(null);
    setRemoveError(null);
    setRemoveConfirmText("");
    setShowRemoveConfirm(true);
  }

  function handleRemoveDialogOpenChange(open: boolean) {
    if (!open && !isRemoving) {
      setShowRemoveConfirm(false);
      setRemoveConfirmText("");
      setRemoveError(null);
    }
  }

  async function handleConfirmRemove() {
    if (removingRef.current || removeConfirmText !== REMOVE_CONFIRMATION_TEXT) {
      return;
    }
    removingRef.current = true;
    setIsRemoving(true);
    setRemoveError(null);
    try {
      await deleteGoogleOAuthClient();
      if (isMountedRef.current) {
        setStatus(NOT_CONFIGURED_STATUS);
        setShowRemoveConfirm(false);
        setRemoveConfirmText("");
        setActionMessage({
          type: "success",
          text: "OAuth configuration removed.",
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setRemoveError(
          error instanceof Error
            ? error.message
            : "Something went wrong while removing the OAuth configuration."
        );
      }
    } finally {
      removingRef.current = false;
      if (isMountedRef.current) {
        setIsRemoving(false);
      }
    }
  }

  const isBusy =
    isConnecting ||
    isRefreshing ||
    isDisconnecting ||
    isRemoving ||
    isReplacing ||
    isBatchExporting;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Google Drive</h2>
        <p className="text-sm text-muted-foreground">
          Connect a Google account so approved blogs can be sent to Google
          Drive.
        </p>
      </div>

      {actionMessage && <MessageBanner message={actionMessage} />}

      {loadState === "loading" && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {loadState === "error" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm font-medium">
              Couldn't check Google Drive status
            </p>
            <p className="text-sm text-muted-foreground">{loadError}</p>
            <Button size="sm" variant="outline" onClick={loadStatus}>
              <RefreshCw />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {loadState === "ready" && status && (
        <>
          {status.status === "not_configured" && (
            <GoogleOAuthClientForm mode="setup" onSaved={handleClientSaved} />
          )}

          {status.status !== "not_configured" && (
            <>
              {isConnecting ? (
                <Card>
                  <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
                    <Loader2 className="size-8 animate-spin text-muted-foreground" />
                    <p role="status" className="text-sm font-medium">
                      Waiting for Google authorization...
                    </p>
                    <p className="max-w-sm text-sm text-muted-foreground">
                      Finish signing in and approving access in your browser.
                      This can take up to three minutes. Closing the browser
                      tab or denying access will be reported here
                      automatically.
                    </p>
                  </CardContent>
                </Card>
              ) : status.status === "connected" ? (
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-sm font-medium">
                        Google Drive
                      </CardTitle>
                      <Badge>Connected</Badge>
                    </div>
                    <CardDescription>
                      {status.account?.display_name && (
                        <span className="block">
                          {status.account.display_name}
                        </span>
                      )}
                      {status.account?.email_address && (
                        <span className="block">
                          {status.account.email_address}
                        </span>
                      )}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                      Blog Automation can only access files it creates in
                      Google Drive through the limited Drive file scope. It
                      cannot see or change your other files.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={handleRefreshStatus}
                      >
                        {isRefreshing ? (
                          <>
                            <Loader2 className="animate-spin" />
                            Checking...
                          </>
                        ) : (
                          <>
                            <RefreshCw />
                            Refresh Status
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={requestDisconnect}
                      >
                        <Unplug />
                        Disconnect
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : status.status === "disconnected" ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm font-medium">
                      OAuth configuration saved
                    </CardTitle>
                    <CardDescription>
                      Google Drive is not connected yet.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                      Connect opens your default browser to sign in with
                      Google. This can take up to three minutes.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" disabled={isBusy} onClick={handleConnect}>
                        <Plug />
                        Connect Google Drive
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" />
                      <CardTitle className="text-sm font-medium">
                        Google Drive needs attention
                      </CardTitle>
                    </div>
                    <CardDescription>{status.message}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={isBusy} onClick={handleConnect}>
                      <Plug />
                      Reconnect Google Drive
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={handleRefreshStatus}
                    >
                      {isRefreshing ? (
                        <>
                          <Loader2 className="animate-spin" />
                          Checking...
                        </>
                      ) : (
                        <>
                          <RefreshCw />
                          Refresh Status
                        </>
                      )}
                    </Button>
                  </CardContent>
                </Card>
              )}

              {isReplacing ? (
                <GoogleOAuthClientForm
                  mode="replace"
                  onSaved={handleClientSaved}
                  onCancel={handleCancelReplace}
                  onDirtyChange={setReplaceDirty}
                />
              ) : (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm font-medium">
                      OAuth Configuration
                    </CardTitle>
                    <CardDescription>
                      Manage the Google OAuth client used to connect Google
                      Drive.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={handleStartReplace}
                    >
                      <Pencil />
                      Replace OAuth Configuration
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={requestRemove}
                    >
                      <Trash2 />
                      Remove OAuth Configuration
                    </Button>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">
            Exported Blogs
          </CardTitle>
          <CardDescription>
            Approved blogs that have been exported to Google Docs. This
            list reads from this app's local data and is available even
            while Google Drive is disconnected.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {isBatchExporting ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={batchExportProgress?.stopRequested ?? false}
                onClick={handleStopExportAll}
              >
                <Square />
                Stop Export
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={handleExportAllApproved}
              >
                <UploadCloud />
                Export All Approved
              </Button>
            )}
          </div>

          {batchExportError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{batchExportError}</p>
            </div>
          )}

          {batchExportProgress && (
            <div className="flex flex-col gap-3 rounded-lg border px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">
                  {batchExportProgress.completed} / {batchExportProgress.total}{" "}
                  exported
                </span>
                {batchExportProgress.currentTitle && (
                  <span className="truncate text-muted-foreground">
                    Exporting: {batchExportProgress.currentTitle}
                  </span>
                )}
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{
                    width:
                      batchExportProgress.total > 0
                        ? `${Math.round((batchExportProgress.completed / batchExportProgress.total) * 100)}%`
                        : "0%",
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                <span>Succeeded: {batchExportProgress.succeeded}</span>
                <span>Failed: {batchExportProgress.failed}</span>
              </div>
              {batchExportProgress.stopRequested && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Stopping after the current export finishes...
                </p>
              )}
            </div>
          )}

          {exportedLinkError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{exportedLinkError}</p>
            </div>
          )}

          {exportedLoadState === "loading" && (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          )}

          {exportedLoadState === "error" && (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <TriangleAlert className="size-8 text-destructive" />
              <p className="text-sm font-medium">
                Couldn't load exported blogs
              </p>
              <p className="text-sm text-muted-foreground">
                {exportedLoadError}
              </p>
              <Button size="sm" variant="outline" onClick={loadExportedItems}>
                <RefreshCw />
                Retry
              </Button>
            </div>
          )}

          {exportedLoadState === "ready" && exportedItems.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <Inbox className="size-8 text-muted-foreground" />
              <p className="text-sm font-medium">No blogs exported yet</p>
              <p className="text-sm text-muted-foreground">
                Blogs exported to Google Docs from QA Review will show up
                here.
              </p>
            </div>
          )}

          {exportedLoadState === "ready" && exportedItems.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Website</TableHead>
                    <TableHead>Blog Title</TableHead>
                    <TableHead>Exported</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {exportedItems.map((item) => {
                    const safeLink = getSafeGoogleDriveUrl(
                      item.googleDriveWebViewLink
                    );
                    return (
                      <TableRow key={item.id}>
                        <TableCell>{item.websiteName}</TableCell>
                        <TableCell>{item.title}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDateTime(item.googleDriveExportedAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          {safeLink && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenExportedDoc(safeLink)}
                            >
                              <ExternalLink />
                              Open Google Doc
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={showDisconnectConfirm}
        onOpenChange={handleDisconnectDialogOpenChange}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect Google Drive?</DialogTitle>
            <DialogDescription>
              The saved connection (refresh token) will be removed. Your
              OAuth client configuration will remain, so you can reconnect
              later without re-entering it.
            </DialogDescription>
          </DialogHeader>

          {disconnectError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{disconnectError}</p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={isDisconnecting}
              onClick={() => setShowDisconnectConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isDisconnecting}
              onClick={handleConfirmDisconnect}
            >
              {isDisconnecting ? (
                <>
                  <Loader2 className="animate-spin" />
                  Disconnecting...
                </>
              ) : (
                <>
                  <Unplug />
                  Disconnect
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showRemoveConfirm} onOpenChange={handleRemoveDialogOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove OAuth configuration?</DialogTitle>
            <DialogDescription>
              The OAuth client configuration and saved connection will both
              be removed. This does not delete any files already created in
              Google Drive.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="remove-confirm-input">
              Type {REMOVE_CONFIRMATION_TEXT} to confirm
            </Label>
            <Input
              id="remove-confirm-input"
              autoComplete="off"
              spellCheck={false}
              value={removeConfirmText}
              disabled={isRemoving}
              onChange={(event) => setRemoveConfirmText(event.target.value)}
            />
          </div>

          {removeError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{removeError}</p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={isRemoving}
              onClick={() => setShowRemoveConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isRemoving || removeConfirmText !== REMOVE_CONFIRMATION_TEXT}
              onClick={handleConfirmRemove}
            >
              {isRemoving ? (
                <>
                  <Loader2 className="animate-spin" />
                  Removing...
                </>
              ) : (
                <>
                  <Trash2 />
                  Remove OAuth Configuration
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
            <DialogTitle>
              {isBatchExporting
                ? "Leave while exporting?"
                : "Discard unsaved OAuth client changes?"}
            </DialogTitle>
            <DialogDescription>
              {isBatchExporting
                ? "Leaving stops scheduling further exports. Any export already in progress may still finish in the background."
                : "You have unsaved changes to the OAuth client replacement form. Leaving now will discard them."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelLeave}>
              {isBatchExporting ? "Stay Here" : "Keep Editing"}
            </Button>
            <Button variant="destructive" onClick={handleConfirmLeave}>
              {isBatchExporting ? "Leave and Stop Exporting" : "Discard Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
