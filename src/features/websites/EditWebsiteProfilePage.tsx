import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, RefreshCw, TriangleAlert } from "lucide-react";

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
import { Skeleton } from "@/components/ui/skeleton";
import { WebsiteProfileForm } from "@/features/websites/WebsiteProfileForm";
import type { WebsiteProfileFormValues } from "@/features/websites/website-profile-schema";
import {
  getWebsiteProfileById,
  updateWebsiteProfile,
} from "@/services/website-profile-service";
import type { WebsiteProfileRecord } from "@/types/website";

type LoadState = "loading" | "error" | "ready";
type LeaveDialogSource = "back" | "sidebar" | null;

interface EditWebsiteProfilePageProps {
  profileId: number;
  onCancel: () => void;
  onSaved: (profile: WebsiteProfileRecord) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  hasPendingNavigation?: boolean;
  onResolvePendingNavigation?: (confirmed: boolean) => void;
}

function toFormValues(profile: WebsiteProfileRecord): WebsiteProfileFormValues {
  return {
    websiteName: profile.websiteName,
    websiteUrl: profile.websiteUrl,
    businessType: profile.businessType,
    targetLocation: profile.targetLocation,
    monthlyBlogTarget: profile.monthlyBlogTarget,
    brandContentGuide: profile.brandContentGuide,
    verifiedFacts: profile.verifiedFacts,
    requiredBlogStructure: profile.requiredBlogStructure,
    defaultWordCount: profile.defaultWordCount,
    brandVoice: profile.brandVoice,
    specialInstructions: profile.specialInstructions ?? "",
    offLimits: profile.offLimits ?? "",
  };
}

export function EditWebsiteProfilePage({
  profileId,
  onCancel,
  onSaved,
  onDirtyChange,
  hasPendingNavigation = false,
  onResolvePendingNavigation,
}: EditWebsiteProfilePageProps) {
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [initialValues, setInitialValues] =
    useState<WebsiteProfileFormValues | null>(null);

  const [isDirty, setIsDirty] = useState(false);
  const [leaveDialogSource, setLeaveDialogSource] =
    useState<LeaveDialogSource>(null);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (hasPendingNavigation) {
      setLeaveDialogSource("sidebar");
    }
  }, [hasPendingNavigation]);

  const loadProfile = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const profile = await getWebsiteProfileById(profileId);
      if (!profile) {
        setErrorMessage("This website profile could not be found.");
        setState("error");
        return;
      }
      setInitialValues(toFormValues(profile));
      setState("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading this website profile."
      );
      setState("error");
    }
  }, [profileId]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleUpdate = useCallback(
    (values: WebsiteProfileFormValues) =>
      updateWebsiteProfile(profileId, values),
    [profileId]
  );

  function requestLeave() {
    if (isDirty) {
      setLeaveDialogSource("back");
    } else {
      onCancel();
    }
  }

  function handleConfirmLeave() {
    const source = leaveDialogSource;
    setLeaveDialogSource(null);
    if (source === "sidebar") {
      onResolvePendingNavigation?.(true);
    } else {
      onCancel();
    }
  }

  function handleCancelLeave() {
    const source = leaveDialogSource;
    setLeaveDialogSource(null);
    if (source === "sidebar") {
      onResolvePendingNavigation?.(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Back to Websites"
          onClick={requestLeave}
        >
          <ArrowLeft />
        </Button>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Edit Website Profile</h2>
          <p className="text-sm text-muted-foreground">
            Update the brand knowledge and writing rules for this website.
          </p>
        </div>
      </div>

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
              Couldn't load this website profile
            </p>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={onCancel}>
                Back to Websites
              </Button>
              <Button size="sm" onClick={loadProfile}>
                <RefreshCw />
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {state === "ready" && initialValues && (
        <WebsiteProfileForm
          initialValues={initialValues}
          submitLabel="Update Website Profile"
          savingLabel="Updating..."
          onCancel={requestLeave}
          onSave={handleUpdate}
          onSaved={onSaved}
          onDirtyChange={setIsDirty}
        />
      )}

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
              You have unsaved changes to this website profile. Leaving now
              will discard them.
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
