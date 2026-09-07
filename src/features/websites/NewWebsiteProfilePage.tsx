import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WebsiteProfileForm } from "@/features/websites/WebsiteProfileForm";
import { createWebsiteProfile } from "@/services/website-profile-service";
import type { WebsiteProfileRecord } from "@/types/website";

type LeaveDialogSource = "back" | "sidebar" | null;

interface NewWebsiteProfilePageProps {
  onCancel: () => void;
  onSaved: (profile: WebsiteProfileRecord) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  hasPendingNavigation?: boolean;
  onResolvePendingNavigation?: (confirmed: boolean) => void;
}

export function NewWebsiteProfilePage({
  onCancel,
  onSaved,
  onDirtyChange,
  hasPendingNavigation = false,
  onResolvePendingNavigation,
}: NewWebsiteProfilePageProps) {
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
          <h2 className="text-lg font-semibold">New Website Profile</h2>
          <p className="text-sm text-muted-foreground">
            Capture the brand knowledge and writing rules every blog for this
            website must follow.
          </p>
        </div>
      </div>
      <WebsiteProfileForm
        onCancel={requestLeave}
        onSave={createWebsiteProfile}
        onSaved={onSaved}
        onDirtyChange={setIsDirty}
      />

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
