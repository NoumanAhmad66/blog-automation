import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CircleAlert,
  Globe,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  archiveWebsiteProfile,
  deleteWebsiteProfilePermanently,
  getWebsiteProfiles,
  restoreWebsiteProfile,
  type WebsiteProfileStatusFilter,
} from "@/services/website-profile-service";
import type { WebsiteProfileRecord } from "@/types/website";

type LoadState = "loading" | "error" | "ready";

interface WebsitesPageProps {
  onNewWebsiteProfile: () => void;
  onEditProfile: (id: number) => void;
}

export function WebsitesPage({
  onNewWebsiteProfile,
  onEditProfile,
}: WebsitesPageProps) {
  const [statusFilter, setStatusFilter] =
    useState<WebsiteProfileStatusFilter>("active");
  const [state, setState] = useState<LoadState>("loading");
  const [profiles, setProfiles] = useState<WebsiteProfileRecord[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [archiveTarget, setArchiveTarget] =
    useState<WebsiteProfileRecord | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] =
    useState<WebsiteProfileRecord | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadProfiles = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const results = await getWebsiteProfiles(statusFilter);
      setProfiles(results);
      setState("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading website profiles."
      );
      setState("error");
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  function handleArchiveRequest(profile: WebsiteProfileRecord) {
    setArchiveError(null);
    setArchiveTarget(profile);
  }

  function handleArchiveDialogOpenChange(open: boolean) {
    if (!open && busyId === null) {
      setArchiveTarget(null);
      setArchiveError(null);
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget || busyId !== null) {
      return;
    }
    setBusyId(archiveTarget.id);
    setArchiveError(null);
    try {
      await archiveWebsiteProfile(archiveTarget.id);
      setArchiveTarget(null);
      await loadProfiles();
    } catch (error) {
      setArchiveError(
        error instanceof Error
          ? error.message
          : "Something went wrong while archiving this website profile."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestore(profile: WebsiteProfileRecord) {
    if (busyId !== null) {
      return;
    }
    setBusyId(profile.id);
    setActionError(null);
    try {
      await restoreWebsiteProfile(profile.id);
      await loadProfiles();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Something went wrong while restoring this website profile."
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleDeleteRequest(profile: WebsiteProfileRecord) {
    setDeleteError(null);
    setDeleteConfirmText("");
    setDeleteTarget(profile);
  }

  function handleDeleteDialogOpenChange(open: boolean) {
    if (!open && busyId === null) {
      setDeleteTarget(null);
      setDeleteError(null);
      setDeleteConfirmText("");
    }
  }

  async function handleConfirmDelete() {
    if (
      !deleteTarget ||
      busyId !== null ||
      deleteConfirmText.trim() !== deleteTarget.websiteName
    ) {
      return;
    }
    setBusyId(deleteTarget.id);
    setDeleteError(null);
    try {
      await deleteWebsiteProfilePermanently(deleteTarget.id);
      setDeleteTarget(null);
      setDeleteConfirmText("");
      await loadProfiles();
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : "Something went wrong while deleting this website profile."
      );
    } finally {
      setBusyId(null);
    }
  }

  const isArchiving = busyId !== null && busyId === archiveTarget?.id;
  const isDeleting = busyId !== null && busyId === deleteTarget?.id;
  const deleteConfirmMatches =
    !!deleteTarget && deleteConfirmText.trim() === deleteTarget.websiteName;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Websites</h2>
        <p className="text-sm text-muted-foreground">
          Every website profile that drives this app's blog automation.
        </p>
      </div>

      <Tabs
        value={statusFilter}
        onValueChange={(value) =>
          setStatusFilter(value as WebsiteProfileStatusFilter)
        }
      >
        <TabsList>
          <TabsTrigger value="active">Active</TabsTrigger>
          <TabsTrigger value="archived">Archived</TabsTrigger>
        </TabsList>
      </Tabs>

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <p>{actionError}</p>
        </div>
      )}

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
            <p className="text-sm font-medium">
              Couldn't load website profiles
            </p>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
            <Button size="sm" variant="outline" onClick={loadProfiles}>
              <RefreshCw />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && profiles.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Globe className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              {statusFilter === "active"
                ? "No website profiles yet"
                : "No archived website profiles"}
            </p>
            <p className="text-sm text-muted-foreground">
              {statusFilter === "active"
                ? "Add your first website profile to start generating blogs for it."
                : "Profiles you archive will appear here."}
            </p>
            {statusFilter === "active" && (
              <Button
                size="sm"
                onClick={onNewWebsiteProfile}
                className="mt-2"
              >
                <Plus />
                New Website Profile
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {state === "ready" && profiles.length > 0 && (
        <Card>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Website</TableHead>
                  <TableHead>Business Type</TableHead>
                  <TableHead>Target Location</TableHead>
                  <TableHead>Monthly Blogs</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {profiles.map((profile) => {
                  const isRowBusy = busyId === profile.id;
                  return (
                    <TableRow key={profile.id}>
                      <TableCell className="px-4">
                        <div className="flex flex-col">
                          <span className="font-medium">
                            {profile.websiteName}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {profile.websiteUrl}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>{profile.businessType}</TableCell>
                      <TableCell>{profile.targetLocation}</TableCell>
                      <TableCell>{profile.monthlyBlogTarget}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            statusFilter === "active" ? "secondary" : "outline"
                          }
                        >
                          {statusFilter === "active" ? "Active" : "Archived"}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={isRowBusy}
                              aria-label={`Actions for ${profile.websiteName}`}
                            >
                              {isRowBusy ? (
                                <Loader2 className="animate-spin" />
                              ) : (
                                <MoreVertical />
                              )}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {statusFilter === "active" ? (
                              <>
                                <DropdownMenuItem
                                  onClick={() => onEditProfile(profile.id)}
                                >
                                  <Pencil />
                                  Edit Profile
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() =>
                                    handleArchiveRequest(profile)
                                  }
                                >
                                  <Archive />
                                  Archive Profile
                                </DropdownMenuItem>
                              </>
                            ) : (
                              <DropdownMenuItem
                                onClick={() => handleRestore(profile)}
                              >
                                <ArchiveRestore />
                                Restore Profile
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => handleDeleteRequest(profile)}
                            >
                              <Trash2 />
                              Delete Permanently
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={!!archiveTarget}
        onOpenChange={handleArchiveDialogOpenChange}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive website profile?</DialogTitle>
            <DialogDescription>
              {archiveTarget && (
                <>
                  Archiving <strong>{archiveTarget.websiteName}</strong> will
                  remove it from the active Websites list. It will not be
                  deleted and its data is kept.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {archiveError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{archiveError}</p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={isArchiving}
              onClick={() => setArchiveTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={isArchiving}
              onClick={handleConfirmArchive}
            >
              {isArchiving ? (
                <>
                  <Loader2 className="animate-spin" />
                  Archiving...
                </>
              ) : (
                <>
                  <Archive />
                  Archive Profile
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={handleDeleteDialogOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete website profile permanently?</DialogTitle>
            <DialogDescription>
              {deleteTarget && (
                <>
                  This will permanently delete{" "}
                  <strong>{deleteTarget.websiteName}</strong> and all of its
                  data. This action cannot be undone.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delete-confirm-name">
              Type <strong>{deleteTarget?.websiteName}</strong> to confirm
            </Label>
            <Input
              id="delete-confirm-name"
              autoComplete="off"
              value={deleteConfirmText}
              disabled={isDeleting}
              onChange={(event) => setDeleteConfirmText(event.target.value)}
            />
          </div>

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
              disabled={isDeleting || !deleteConfirmMatches}
              onClick={handleConfirmDelete}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 />
                  Delete Permanently
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
