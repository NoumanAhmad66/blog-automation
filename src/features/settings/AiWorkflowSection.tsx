import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CircleAlert,
  Loader2,
  PenLine,
  RefreshCw,
  Save,
  ShieldCheck,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  listProviderModels,
  type AiProvider,
  type ProviderModel,
} from "@/features/settings/modelService";
import {
  getAiConfiguration,
  saveAiConfiguration,
} from "@/services/ai-configuration-service";

const PROVIDER_LABELS: Record<AiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
};

type ModelLoadStatus = "idle" | "loading" | "ready" | "error";

interface ModelCacheEntry {
  status: ModelLoadStatus;
  models: ProviderModel[];
  message: string | null;
}

const EMPTY_CACHE_ENTRY: ModelCacheEntry = {
  status: "idle",
  models: [],
  message: null,
};

type PageLoadState = "loading" | "error" | "ready";

interface AiWorkflowSectionProps {
  openAiKeyConfigured: boolean;
  anthropicKeyConfigured: boolean;
}

export function AiWorkflowSection({
  openAiKeyConfigured,
  anthropicKeyConfigured,
}: AiWorkflowSectionProps) {
  const [pageState, setPageState] = useState<PageLoadState>("loading");
  const [pageError, setPageError] = useState<string | null>(null);

  const [writerProvider, setWriterProvider] = useState<AiProvider | null>(
    null
  );
  const [writerModel, setWriterModel] = useState<string | null>(null);
  const [reviewerProvider, setReviewerProvider] = useState<AiProvider | null>(
    null
  );
  const [reviewerModel, setReviewerModel] = useState<string | null>(null);

  const [modelCache, setModelCache] = useState<
    Record<AiProvider, ModelCacheEntry>
  >({
    openai: EMPTY_CACHE_ENTRY,
    anthropic: EMPTY_CACHE_ENTRY,
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const requestTokenRef = useRef<Record<AiProvider, number>>({
    openai: 0,
    anthropic: 0,
  });

  const hasKeyForProvider = useCallback(
    (provider: AiProvider) =>
      provider === "openai" ? openAiKeyConfigured : anthropicKeyConfigured,
    [openAiKeyConfigured, anthropicKeyConfigured]
  );

  const loadModels = useCallback(
    async (provider: AiProvider, options?: { force?: boolean }) => {
      if (!hasKeyForProvider(provider)) {
        return;
      }
      const current = modelCache[provider];
      if (
        !options?.force &&
        (current.status === "loading" || current.status === "ready")
      ) {
        return;
      }

      const token = requestTokenRef.current[provider] + 1;
      requestTokenRef.current[provider] = token;

      setModelCache((prev) => ({
        ...prev,
        [provider]: { ...prev[provider], status: "loading" },
      }));

      try {
        const result = await listProviderModels(provider);
        if (requestTokenRef.current[provider] !== token) {
          // A newer request for this provider has since been issued.
          return;
        }
        if (result.status === "success") {
          setModelCache((prev) => ({
            ...prev,
            [provider]: {
              status: "ready",
              models: result.models,
              message: null,
            },
          }));
        } else {
          setModelCache((prev) => ({
            ...prev,
            [provider]: { status: "error", models: [], message: result.message },
          }));
        }
      } catch (error) {
        if (requestTokenRef.current[provider] !== token) {
          return;
        }
        const message =
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Could not load models for this provider.";
        setModelCache((prev) => ({
          ...prev,
          [provider]: { status: "error", models: [], message },
        }));
      }
    },
    [hasKeyForProvider, modelCache]
  );

  useEffect(() => {
    let isMounted = true;
    async function load() {
      setPageState("loading");
      setPageError(null);
      try {
        const saved = await getAiConfiguration();
        if (!isMounted) {
          return;
        }
        setWriterProvider(saved?.writerProvider ?? null);
        setWriterModel(saved?.writerModel ?? null);
        setReviewerProvider(saved?.reviewerProvider ?? null);
        setReviewerModel(saved?.reviewerModel ?? null);
        setPageState("ready");
      } catch (error) {
        if (!isMounted) {
          return;
        }
        setPageError(
          error instanceof Error
            ? error.message
            : "Could not load the saved AI workflow settings."
        );
        setPageState("error");
      }
    }
    void load();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (writerProvider && hasKeyForProvider(writerProvider)) {
      void loadModels(writerProvider);
    }
  }, [writerProvider, hasKeyForProvider, loadModels]);

  useEffect(() => {
    if (reviewerProvider && hasKeyForProvider(reviewerProvider)) {
      void loadModels(reviewerProvider);
    }
  }, [reviewerProvider, hasKeyForProvider, loadModels]);

  function handleWriterProviderChange(next: AiProvider) {
    setWriterProvider(next);
    setSaveSuccess(null);
    setWriterModel((prevModel) => {
      const cached = modelCache[next];
      if (
        prevModel &&
        cached.status === "ready" &&
        cached.models.some((model) => model.id === prevModel)
      ) {
        return prevModel;
      }
      return null;
    });
  }

  function handleReviewerProviderChange(next: AiProvider) {
    setReviewerProvider(next);
    setSaveSuccess(null);
    setReviewerModel((prevModel) => {
      const cached = modelCache[next];
      if (
        prevModel &&
        cached.status === "ready" &&
        cached.models.some((model) => model.id === prevModel)
      ) {
        return prevModel;
      }
      return null;
    });
  }

  const isComplete =
    !!writerProvider &&
    !!writerModel &&
    !!reviewerProvider &&
    !!reviewerModel &&
    hasKeyForProvider(writerProvider) &&
    hasKeyForProvider(reviewerProvider);

  async function handleSaveAiSettings() {
    if (!isComplete || isSaving) {
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      await saveAiConfiguration({
        writerProvider,
        writerModel,
        reviewerProvider,
        reviewerModel,
      });
      setSaveSuccess("AI settings saved.");
    } catch (error) {
      setSaveError(
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Something went wrong while saving AI settings."
      );
    } finally {
      setIsSaving(false);
    }
  }

  function renderRoleSelector(
    role: "writer" | "reviewer",
    icon: ReactNode,
    title: string,
    helperText: string,
    provider: AiProvider | null,
    model: string | null,
    onProviderChange: (provider: AiProvider) => void,
    onModelChange: (model: string) => void
  ) {
    const keyConfigured = provider ? hasKeyForProvider(provider) : true;
    const cacheEntry = provider ? modelCache[provider] : null;

    const options: { id: string; label: string }[] = cacheEntry
      ? cacheEntry.models.map((item) => ({
          id: item.id,
          label: item.display_name,
        }))
      : [];
    if (model && !options.some((option) => option.id === model)) {
      options.unshift({
        id: model,
        label: `${model} — Saved model (currently unavailable)`,
      });
    }

    const providerSelectId = `${role}-provider`;
    const modelSelectId = `${role}-model`;

    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          {icon}
          {title}
        </div>
        <p className="text-xs text-muted-foreground">{helperText}</p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={providerSelectId}>Provider</Label>
            <Select
              value={provider ?? undefined}
              onValueChange={(value) => onProviderChange(value as AiProvider)}
            >
              <SelectTrigger id={providerSelectId} className="w-full">
                <SelectValue placeholder="Select a provider" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai">{PROVIDER_LABELS.openai}</SelectItem>
                <SelectItem value="anthropic">
                  {PROVIDER_LABELS.anthropic}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={modelSelectId}>Model</Label>
            <div className="flex items-center gap-1.5">
              <Select
                value={model ?? undefined}
                onValueChange={onModelChange}
                disabled={!provider || !keyConfigured}
              >
                <SelectTrigger id={modelSelectId} className="w-full">
                  <SelectValue
                    placeholder={
                      !provider
                        ? "Select a provider first"
                        : cacheEntry?.status === "loading"
                          ? "Loading models..."
                          : "Select a model"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {options.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Refresh ${title.toLowerCase()} models`}
                disabled={
                  !provider || !keyConfigured || cacheEntry?.status === "loading"
                }
                onClick={() => provider && loadModels(provider, { force: true })}
              >
                {cacheEntry?.status === "loading" ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
              </Button>
            </div>
          </div>
        </div>

        {provider && !keyConfigured && (
          <p className="text-xs text-destructive">
            Save an API key for this provider first.
          </p>
        )}
        {provider && keyConfigured && cacheEntry?.status === "error" && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            <p>{cacheEntry.message}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck className="size-4" />
          AI Workflow
        </CardTitle>
        <CardDescription>
          Choose which provider and model write and review your blogs.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {pageState === "loading" && (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}

        {pageState === "error" && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            <p>{pageError}</p>
          </div>
        )}

        {pageState === "ready" && (
          <>
            {renderRoleSelector(
              "writer",
              <PenLine className="size-4" />,
              "Writer",
              "Generates the first blog draft.",
              writerProvider,
              writerModel,
              handleWriterProviderChange,
              setWriterModel
            )}

            {renderRoleSelector(
              "reviewer",
              <ShieldCheck className="size-4" />,
              "Reviewer",
              "Checks and revises the generated draft.",
              reviewerProvider,
              reviewerModel,
              handleReviewerProviderChange,
              setReviewerModel
            )}

            {saveError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <p>{saveError}</p>
              </div>
            )}
            {saveSuccess && !saveError && (
              <p className="text-xs text-muted-foreground">{saveSuccess}</p>
            )}

            <div>
              <Button
                size="sm"
                onClick={handleSaveAiSettings}
                disabled={!isComplete || isSaving}
              >
                {isSaving ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save />
                    Save AI Settings
                  </>
                )}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

