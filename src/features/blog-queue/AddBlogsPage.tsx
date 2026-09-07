import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CircleAlert,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  TriangleAlert,
  X,
} from "lucide-react";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { createBlogQueueItems } from "@/services/blog-queue-service";
import { getWebsiteProfiles } from "@/services/website-profile-service";
import type { WebsiteProfileRecord } from "@/types/website";

const MAX_ROWS = 50;

interface BlogRow {
  localId: string;
  title: string;
  primaryKeyword: string;
}

type RowErrors = Record<string, { title?: string; primaryKeyword?: string }>;
type LoadState = "loading" | "error" | "ready";

interface AddBlogsPageProps {
  onCancel: () => void;
  onSaved: () => void;
  onCreateWebsiteProfile: () => void;
}

export function AddBlogsPage({
  onCancel,
  onSaved,
  onCreateWebsiteProfile,
}: AddBlogsPageProps) {
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeProfiles, setActiveProfiles] = useState<WebsiteProfileRecord[]>(
    []
  );

  const [selectedWebsiteId, setSelectedWebsiteId] = useState<number | null>(
    null
  );
  const [rows, setRows] = useState<BlogRow[]>([]);
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const [pendingWebsiteId, setPendingWebsiteId] = useState<number | null>(
    null
  );
  const [showWebsiteChangeConfirm, setShowWebsiteChangeConfirm] =
    useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  const rowIdCounter = useRef(0);

  function nextRowId() {
    rowIdCounter.current += 1;
    return `row-${rowIdCounter.current}`;
  }

  function makeBlankRow(): BlogRow {
    return { localId: nextRowId(), title: "", primaryKeyword: "" };
  }

  const loadActiveProfiles = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const profiles = await getWebsiteProfiles("active");
      setActiveProfiles(profiles);
      setState("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading website profiles."
      );
      setState("error");
    }
  }, []);

  useEffect(() => {
    void loadActiveProfiles();
  }, [loadActiveProfiles]);

  const selectedProfile =
    activeProfiles.find((profile) => profile.id === selectedWebsiteId) ??
    null;

  const isDirty =
    selectedWebsiteId !== null ||
    rows.some((row) => row.title.trim() !== "" || row.primaryKeyword.trim() !== "");

  function requestLeave() {
    if (isDirty) {
      setShowLeaveConfirm(true);
    } else {
      onCancel();
    }
  }

  function hasEnteredRowData() {
    return rows.some(
      (row) => row.title.trim() !== "" || row.primaryKeyword.trim() !== ""
    );
  }

  function toFiniteInt(value: unknown, fallback: number): number {
    const num = typeof value === "number" ? value : Number(value);
    return Number.isFinite(num) ? Math.trunc(num) : fallback;
  }

  function parseWebsiteId(value: string): number | null {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /**
   * Applies a website selection exactly once: looks the profile up safely,
   * derives a finite row count clamped to [1, MAX_ROWS], and replaces the
   * selected website and rows. Never recurses back into
   * `handleSelectWebsite`.
   */
  function applyWebsiteSelection(websiteId: number) {
    const profile = activeProfiles.find((item) => item.id === websiteId);
    if (!profile) {
      setSelectionError(
        "That website could not be found. Please choose another one."
      );
      return;
    }

    setSelectionError(null);
    setSelectedWebsiteId(profile.id);
    setRowErrors({});
    setFormError(null);

    const monthlyTarget = toFiniteInt(profile.monthlyBlogTarget, 1);
    const rowCount = Math.min(Math.max(monthlyTarget, 1), MAX_ROWS);
    setRows(Array.from({ length: rowCount }, () => makeBlankRow()));
  }

  function handleSelectWebsite(id: number) {
    if (id === selectedWebsiteId) {
      return;
    }
    if (selectedWebsiteId !== null && hasEnteredRowData()) {
      setPendingWebsiteId(id);
      setShowWebsiteChangeConfirm(true);
      return;
    }
    applyWebsiteSelection(id);
  }

  function handleConfirmWebsiteChange() {
    if (pendingWebsiteId !== null) {
      applyWebsiteSelection(pendingWebsiteId);
    }
    setPendingWebsiteId(null);
    setShowWebsiteChangeConfirm(false);
  }

  function handleCancelWebsiteChange() {
    setPendingWebsiteId(null);
    setShowWebsiteChangeConfirm(false);
  }

  function handleAddRow() {
    if (rows.length >= MAX_ROWS) {
      return;
    }
    setRows((current) => [...current, makeBlankRow()]);
  }

  function handleRemoveRow(localId: string) {
    if (rows.length <= 1) {
      return;
    }
    setRows((current) => current.filter((row) => row.localId !== localId));
    setRowErrors((current) => {
      if (!(localId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[localId];
      return next;
    });
  }

  function handleRowChange(
    localId: string,
    field: "title" | "primaryKeyword",
    value: string
  ) {
    setRows((current) =>
      current.map((row) =>
        row.localId === localId ? { ...row, [field]: value } : row
      )
    );
  }

  function validate(): { rowErrors: RowErrors; formError: string | null } {
    if (!selectedWebsiteId) {
      return { rowErrors: {}, formError: "Select a website to add blogs for." };
    }
    if (rows.length === 0) {
      return { rowErrors: {}, formError: "Add at least one blog row." };
    }

    const titleCounts = new Map<string, number>();
    for (const row of rows) {
      const key = row.title.trim().toLowerCase();
      if (key) {
        titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
      }
    }

    const nextRowErrors: RowErrors = {};
    for (const row of rows) {
      const errors: { title?: string; primaryKeyword?: string } = {};
      const trimmedTitle = row.title.trim();
      if (!trimmedTitle) {
        errors.title = "Title is required.";
      } else if ((titleCounts.get(trimmedTitle.toLowerCase()) ?? 0) > 1) {
        errors.title = "Duplicate title in this batch.";
      }
      if (!row.primaryKeyword.trim()) {
        errors.primaryKeyword = "Primary keyword is required.";
      }
      if (errors.title || errors.primaryKeyword) {
        nextRowErrors[row.localId] = errors;
      }
    }

    return {
      rowErrors: nextRowErrors,
      formError:
        Object.keys(nextRowErrors).length > 0
          ? "Fix the highlighted rows before adding these blogs to the queue."
          : null,
    };
  }

  async function handleAddToQueue() {
    if (isSaving) {
      return;
    }

    const result = validate();
    setRowErrors(result.rowErrors);
    setFormError(result.formError);
    if (result.formError || Object.keys(result.rowErrors).length > 0) {
      return;
    }
    if (!selectedWebsiteId) {
      return;
    }

    setIsSaving(true);
    setSubmitError(null);
    try {
      await createBlogQueueItems(
        rows.map((row) => ({
          websiteProfileId: selectedWebsiteId,
          title: row.title.trim(),
          primaryKeyword: row.primaryKeyword.trim(),
        }))
      );
      onSaved();
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Something went wrong while adding these blogs to the queue."
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <TooltipProvider>
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Back to Blog Queue"
          onClick={requestLeave}
        >
          <ArrowLeft />
        </Button>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Add Blogs</h2>
          <p className="text-sm text-muted-foreground">
            Queue a batch of blogs for one of your active websites.
          </p>
        </div>
      </div>

      {state === "loading" && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      )}

      {state === "error" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <TriangleAlert className="size-8 text-destructive" />
            <p className="text-sm font-medium">
              Couldn't load website profiles
            </p>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
            <Button size="sm" onClick={loadActiveProfiles}>
              <RefreshCw />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && activeProfiles.length === 0 && (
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

      {state === "ready" && activeProfiles.length > 0 && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">Website</CardTitle>
              <CardDescription>
                Blank blog rows are created automatically based on the
                website's monthly blog target.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="website-select">
                  Website
                  <span aria-hidden="true" className="text-destructive">
                    *
                  </span>
                </Label>
                <Select
                  value={
                    selectedWebsiteId !== null
                      ? String(selectedWebsiteId)
                      : undefined
                  }
                  onValueChange={(value) => {
                    const parsedId = parseWebsiteId(value);
                    if (parsedId === null) {
                      setSelectionError(
                        "Something went wrong selecting that website. Please try again."
                      );
                      return;
                    }
                    handleSelectWebsite(parsedId);
                  }}
                  disabled={isSaving}
                >
                  <SelectTrigger id="website-select" className="w-full sm:w-80">
                    <SelectValue placeholder="Select a website" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeProfiles.map((profile) => (
                      <SelectItem key={profile.id} value={String(profile.id)}>
                        {profile.websiteName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectionError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  <p>{selectionError}</p>
                </div>
              )}

              {selectedProfile && (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {selectedProfile.websiteName}
                  </span>{" "}
                  · Monthly target: {selectedProfile.monthlyBlogTarget} blogs
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">
                Blogs for this batch
              </CardTitle>
              <CardDescription>
                {rows.length} blog{rows.length === 1 ? "" : "s"} in this
                batch.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {rows.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  {selectedWebsiteId
                    ? "No blog rows yet. Add one below."
                    : "Select a website to generate blog rows automatically."}
                </p>
              )}

              {rows.map((row, index) => {
                const errors = rowErrors[row.localId];
                return (
                  <div
                    key={row.localId}
                    className="grid grid-cols-1 gap-3 rounded-lg border p-3 md:grid-cols-[1fr_1fr_auto] md:items-start"
                  >
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`title-${row.localId}`}>
                        Blog Title {index + 1}
                        <span aria-hidden="true" className="text-destructive">
                          *
                        </span>
                      </Label>
                      <Input
                        id={`title-${row.localId}`}
                        placeholder="e.g. 5 Signs You Need a Water Heater Repair"
                        value={row.title}
                        disabled={isSaving}
                        aria-invalid={!!errors?.title}
                        onChange={(event) =>
                          handleRowChange(
                            row.localId,
                            "title",
                            event.target.value
                          )
                        }
                      />
                      {errors?.title && (
                        <p role="alert" className="text-xs text-destructive">
                          {errors.title}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`keyword-${row.localId}`}>
                        Primary Keyword
                        <span aria-hidden="true" className="text-destructive">
                          *
                        </span>
                      </Label>
                      <Input
                        id={`keyword-${row.localId}`}
                        placeholder="e.g. water heater repair"
                        value={row.primaryKeyword}
                        disabled={isSaving}
                        aria-invalid={!!errors?.primaryKeyword}
                        onChange={(event) =>
                          handleRowChange(
                            row.localId,
                            "primaryKeyword",
                            event.target.value
                          )
                        }
                      />
                      {errors?.primaryKeyword && (
                        <p role="alert" className="text-xs text-destructive">
                          {errors.primaryKeyword}
                        </p>
                      )}
                    </div>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={isSaving || rows.length <= 1}
                          aria-label={`Remove row ${index + 1}`}
                          className="md:mt-6"
                          onClick={() => handleRemoveRow(row.localId)}
                        >
                          <X />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Remove row</TooltipContent>
                    </Tooltip>
                  </div>
                );
              })}

              <div className="flex items-center justify-between gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSaving || rows.length >= MAX_ROWS}
                  onClick={handleAddRow}
                >
                  <Plus />
                  Add Another Blog
                </Button>
                <p className="text-xs text-muted-foreground">
                  {rows.length} row{rows.length === 1 ? "" : "s"}
                  {rows.length >= MAX_ROWS ? " · Maximum reached" : ""}
                </p>
              </div>
            </CardContent>
          </Card>

          <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-3 border-t bg-background px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <p>{formError}</p>
              </div>
            )}
            {submitError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <p>{submitError}</p>
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={requestLeave}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleAddToQueue}
                disabled={isSaving || !selectedWebsiteId || rows.length === 0}
              >
                {isSaving ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Adding...
                  </>
                ) : (
                  <>
                    <Save />
                    Add to Queue
                  </>
                )}
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog
        open={showWebsiteChangeConfirm}
        onOpenChange={(open) => {
          if (!open) {
            handleCancelWebsiteChange();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace blog rows?</DialogTitle>
            <DialogDescription>
              Changing the website will replace your current blog rows with
              blank rows for the new website. Entered titles and keywords
              will be lost.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelWebsiteChange}>
              Keep Current Website
            </Button>
            <Button variant="destructive" onClick={handleConfirmWebsiteChange}>
              Replace Rows
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showLeaveConfirm} onOpenChange={setShowLeaveConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unsaved entries?</DialogTitle>
            <DialogDescription>
              You have unsaved blog entries in this batch. Leaving now will
              discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowLeaveConfirm(false)}
            >
              Keep Editing
            </Button>
            <Button variant="destructive" onClick={onCancel}>
              Discard Entries
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </TooltipProvider>
  );
}
