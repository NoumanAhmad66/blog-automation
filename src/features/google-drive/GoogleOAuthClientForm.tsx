import { useEffect, useRef, useState } from "react";
import {
  CircleAlert,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveGoogleOAuthClient } from "@/features/google-drive/googleDriveService";

const MAX_CLIENT_ID_LENGTH = 512;
const MAX_CLIENT_SECRET_LENGTH = 512;

const SETUP_STEPS: { text: string; url?: string }[] = [
  {
    text: "Create or select a Google Cloud project.",
    url: "https://console.cloud.google.com/projectcreate",
  },
  {
    text: "Enable the Google Drive API for that project.",
    url: "https://console.cloud.google.com/apis/library/drive.googleapis.com",
  },
  {
    text: "Configure the OAuth consent screen, adding this Google account as a test user if it asks for one.",
    url: "https://console.cloud.google.com/apis/credentials/consent",
  },
  {
    text: 'Create an OAuth client with application type "Desktop app".',
    url: "https://console.cloud.google.com/apis/credentials",
  },
  {
    text: "Copy the client ID and optional client secret into the fields below.",
  },
];

async function openExternal(url: string) {
  try {
    // Always opens in the system's default browser, never an embedded
    // webview.
    await openUrl(url);
  } catch {
    // Opening a reference link is low-stakes and non-essential to the
    // flow; there is nothing further to do if the OS declines to open it.
  }
}

function SetupInstructions() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">
          Set up a Google OAuth client
        </CardTitle>
        <CardDescription>
          This is a one-time setup in Google Cloud Console. Blog Automation
          never sees your Google account password.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-2 text-sm">
          {SETUP_STEPS.map((step, index) => (
            <li key={step.text} className="flex items-start gap-2">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                {index + 1}
              </span>
              <span className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <span>{step.text}</span>
                {step.url && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => openExternal(step.url!)}
                  >
                    Open
                    <ExternalLink />
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

interface GoogleOAuthClientFormProps {
  mode: "setup" | "replace";
  onSaved: () => void;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function GoogleOAuthClientForm({
  mode,
  onSaved,
  onCancel,
  onDirtyChange,
}: GoogleOAuthClientFormProps) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const savingRef = useRef(false);

  const hasTypedContent = clientId.trim() !== "" || clientSecret.trim() !== "";

  useEffect(() => {
    // The unsaved-change navigation guard only applies to replacing an
    // existing configuration, not to the first-time setup form.
    onDirtyChange?.(mode === "replace" && hasTypedContent);
  }, [mode, hasTypedContent, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSave() {
    if (savingRef.current) {
      return;
    }
    setFormError(null);

    const trimmedId = clientId.trim();
    const trimmedSecret = clientSecret.trim();

    if (!trimmedId) {
      setFormError("Enter the OAuth client ID.");
      return;
    }
    if (trimmedId.length > MAX_CLIENT_ID_LENGTH) {
      setFormError("The client ID is too long.");
      return;
    }
    if (trimmedSecret.length > MAX_CLIENT_SECRET_LENGTH) {
      setFormError("The client secret is too long.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    try {
      await saveGoogleOAuthClient(trimmedId, trimmedSecret ? trimmedSecret : null);
      // Never echo saved values back: clear both inputs immediately.
      setClientId("");
      setClientSecret("");
      setShowSecret(false);
      onSaved();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : "Something went wrong while saving the OAuth configuration."
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {mode === "setup" && <SetupInstructions />}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">
            {mode === "replace"
              ? "Replace OAuth Configuration"
              : "OAuth Client"}
          </CardTitle>
          <CardDescription>
            {mode === "replace"
              ? "Existing saved values are never shown here. Saving will replace the current OAuth client."
              : "Enter the OAuth client ID and optional client secret from Google Cloud Console."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {mode === "replace" && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                Replacing the OAuth client will likely require reconnecting
                Google Drive afterward.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="google-oauth-client-id">OAuth Client ID</Label>
            <Input
              id="google-oauth-client-id"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_CLIENT_ID_LENGTH}
              placeholder="1234567890-abc123.apps.googleusercontent.com"
              value={clientId}
              disabled={isSaving}
              onChange={(event) => setClientId(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="google-oauth-client-secret">
              OAuth Client Secret (optional)
            </Label>
            <div className="relative">
              <Input
                id="google-oauth-client-secret"
                type={showSecret ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                maxLength={MAX_CLIENT_SECRET_LENGTH}
                placeholder="Leave blank if your client has no secret"
                value={clientSecret}
                disabled={isSaving}
                onChange={(event) => setClientSecret(event.target.value)}
                className="pr-9"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={isSaving}
                aria-label={showSecret ? "Hide client secret" : "Show client secret"}
                onClick={() => setShowSecret((value) => !value)}
                className="absolute top-1/2 right-0.5 -translate-y-1/2"
              >
                {showSecret ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>{formError}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={handleSave} disabled={isSaving}>
              {isSaving ? (
                <>
                  <Loader2 className="animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <KeyRound />
                  Save OAuth Configuration
                </>
              )}
            </Button>
            {mode === "replace" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSaving}
                onClick={onCancel}
              >
                Cancel
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
