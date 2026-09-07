import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Trash2,
  TriangleAlert,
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
  deleteProviderApiKey,
  hasProviderApiKey,
  saveProviderApiKey,
  testProviderConnection,
  type ApiKeyProvider,
  type ConnectionStatus,
  type ConnectionTestResult,
} from "@/features/settings/credentialService";

type LoadState = "loading" | "error" | "ready";

function connectionTreatment(status: ConnectionStatus) {
  if (status === "connected") {
    return {
      icon: CheckCircle2,
      className:
        "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400",
    };
  }
  if (status === "rate_limited") {
    return {
      icon: TriangleAlert,
      className:
        "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    };
  }
  return {
    icon: CircleAlert,
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  };
}

interface ProviderKeyCardProps {
  provider: ApiKeyProvider;
  name: string;
  description: string;
  onKeyStatusChange?: (hasKey: boolean) => void;
}

export function ProviderKeyCard({
  provider,
  name,
  description,
  onKeyStatusChange,
}: ProviderKeyCardProps) {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState(false);

  const [inputValue, setInputValue] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);

  const [isTesting, setIsTesting] = useState(false);
  const [connectionResult, setConnectionResult] =
    useState<ConnectionTestResult | null>(null);

  const refreshStatus = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    try {
      const exists = await hasProviderApiKey(provider);
      setHasKey(exists);
      setLoadState("ready");
      onKeyStatusChange?.(exists);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not check this provider's key status."
      );
      setLoadState("error");
    }
  }, [provider, onKeyStatusChange]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  async function handleSave() {
    if (isSaving || isRemoving) {
      return;
    }
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setActionSuccess(null);
      setActionError("Enter an API key first.");
      return;
    }

    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await saveProviderApiKey(provider, trimmed);
      setInputValue("");
      setShowKey(false);
      setActionSuccess("Key saved.");
      setConnectionResult(null);
      await refreshStatus();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while saving this key."
      );
    } finally {
      setIsSaving(false);
    }
  }

  function requestRemove() {
    setActionError(null);
    setActionSuccess(null);
    setShowRemoveConfirm(true);
  }

  function handleRemoveDialogOpenChange(open: boolean) {
    if (!open && !isRemoving) {
      setShowRemoveConfirm(false);
    }
  }

  async function handleConfirmRemove() {
    if (isRemoving) {
      return;
    }
    setIsRemoving(true);
    setActionError(null);
    try {
      await deleteProviderApiKey(provider);
      setInputValue("");
      setShowKey(false);
      setActionSuccess("Key removed.");
      setConnectionResult(null);
      setShowRemoveConfirm(false);
      await refreshStatus();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while removing this key."
      );
    } finally {
      setIsRemoving(false);
    }
  }

  async function handleTestConnection() {
    if (isBusy) {
      return;
    }
    setIsTesting(true);
    setConnectionResult(null);
    try {
      const result = await testProviderConnection(provider);
      setConnectionResult(result);
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Something went wrong while testing this connection.";
      setConnectionResult({ provider, status: "network_error", message });
    } finally {
      setIsTesting(false);
    }
  }

  const inputId = `${provider}-api-key`;
  const isBusy = isSaving || isRemoving || isTesting;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle className="text-sm font-medium">{name}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          {loadState === "ready" && (
            <Badge variant={hasKey ? "default" : "outline"}>
              {hasKey ? "Key saved" : "Not configured"}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {loadState === "loading" && <Skeleton className="h-16 w-full" />}

        {loadState === "error" && (
          <div className="flex flex-col items-start gap-2">
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{loadError}</p>
            </div>
            <Button size="sm" variant="outline" onClick={refreshStatus}>
              <RefreshCw />
              Retry
            </Button>
          </div>
        )}

        {loadState === "ready" && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={inputId}>API Key</Label>
              <div className="relative">
                <Input
                  id={inputId}
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    hasKey
                      ? "Enter a new key to replace the saved key"
                      : "Enter your API key"
                  }
                  value={inputValue}
                  disabled={isBusy}
                  onChange={(event) => setInputValue(event.target.value)}
                  className="pr-9"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={isBusy}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  onClick={() => setShowKey((value) => !value)}
                  className="absolute top-1/2 right-0.5 -translate-y-1/2"
                >
                  {showKey ? <EyeOff /> : <Eye />}
                </Button>
              </div>
            </div>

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

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={handleSave} disabled={isBusy}>
                {isSaving ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <KeyRound />
                    {hasKey ? "Replace Key" : "Save Key"}
                  </>
                )}
              </Button>
              {hasKey && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={requestRemove}
                  disabled={isBusy}
                >
                  <Trash2 />
                  Remove Key
                </Button>
              )}
              {hasKey && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleTestConnection}
                  disabled={isBusy}
                >
                  {isTesting ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Testing...
                    </>
                  ) : (
                    <>
                      <Plug />
                      Test Connection
                    </>
                  )}
                </Button>
              )}
            </div>

            {connectionResult &&
              (() => {
                const treatment = connectionTreatment(connectionResult.status);
                const ResultIcon = treatment.icon;
                return (
                  <div
                    role="status"
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${treatment.className}`}
                  >
                    <ResultIcon className="mt-0.5 size-4 shrink-0" />
                    <p>{connectionResult.message}</p>
                  </div>
                );
              })()}
          </>
        )}
      </CardContent>

      <Dialog
        open={showRemoveConfirm}
        onOpenChange={handleRemoveDialogOpenChange}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {name} API key?</DialogTitle>
            <DialogDescription>
              This will permanently remove the saved {name} API key from
              Windows Credential Manager. You can add a new key at any time.
            </DialogDescription>
          </DialogHeader>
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
              disabled={isRemoving}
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
                  Remove Key
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
