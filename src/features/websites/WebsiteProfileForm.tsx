import { useEffect, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { BookOpen, CircleAlert, Globe, Loader2, PenLine, Save } from "lucide-react";
import { cn } from "cn";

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
import { Textarea } from "@/components/ui/textarea";
import {
  websiteProfileSchema,
  type WebsiteProfileFormValues,
} from "@/features/websites/website-profile-schema";
import type { WebsiteProfileRecord } from "@/types/website";

const emptyValues: WebsiteProfileFormValues = {
  websiteName: "",
  websiteUrl: "",
  businessType: "",
  targetLocation: "",
  monthlyBlogTarget: 6,
  brandContentGuide: "",
  verifiedFacts: "",
  requiredBlogStructure: "",
  defaultWordCount: 1000,
  brandVoice: "",
  specialInstructions: "",
  offLimits: "",
};

interface FieldWrapperProps {
  id: string;
  label: string;
  description?: string;
  required?: boolean;
  error?: string;
  className?: string;
  children: ReactNode;
}

function FieldWrapper({
  id,
  label,
  description,
  required,
  error,
  className,
  children,
}: FieldWrapperProps) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required && (
          <span aria-hidden="true" className="text-destructive">
            *
          </span>
        )}
      </Label>
      {description && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
      {children}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

interface WebsiteProfileFormProps {
  initialValues?: WebsiteProfileFormValues;
  submitLabel?: string;
  savingLabel?: string;
  onCancel: () => void;
  onSave: (values: WebsiteProfileFormValues) => Promise<WebsiteProfileRecord>;
  onSaved: (profile: WebsiteProfileRecord) => void;
  onDirtyChange?: (isDirty: boolean) => void;
}

export function WebsiteProfileForm({
  initialValues,
  submitLabel = "Save Website Profile",
  savingLabel = "Saving...",
  onCancel,
  onSave,
  onSaved,
  onDirtyChange,
}: WebsiteProfileFormProps) {
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<WebsiteProfileFormValues>({
    resolver: zodResolver(websiteProfileSchema),
    defaultValues: initialValues ?? emptyValues,
  });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  async function handleSave(values: WebsiteProfileFormValues) {
    if (isSubmitting) {
      return;
    }
    setSubmitError(null);
    try {
      const saved = await onSave(values);
      onSaved(saved);
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Something went wrong while saving this website profile. Please try again."
      );
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit(handleSave)}
      className="flex flex-col gap-6"
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <Globe className="size-4" />
            Basic Information
          </CardTitle>
          <CardDescription>
            Core details that identify this website and its blog output
            goals.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FieldWrapper
            id="websiteName"
            label="Website Name"
            required
            error={errors.websiteName?.message}
          >
            <Input
              id="websiteName"
              placeholder="e.g. Acme Plumbing Co."
              aria-invalid={!!errors.websiteName}
              {...register("websiteName")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="websiteUrl"
            label="Website URL"
            required
            error={errors.websiteUrl?.message}
          >
            <Input
              id="websiteUrl"
              type="url"
              placeholder="https://example.com"
              aria-invalid={!!errors.websiteUrl}
              {...register("websiteUrl")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="businessType"
            label="Business Type or Niche"
            required
            error={errors.businessType?.message}
          >
            <Input
              id="businessType"
              placeholder="e.g. Residential plumbing services"
              aria-invalid={!!errors.businessType}
              {...register("businessType")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="targetLocation"
            label="Target Location or Locations"
            required
            error={errors.targetLocation?.message}
          >
            <Input
              id="targetLocation"
              placeholder="e.g. Austin, TX and surrounding suburbs"
              aria-invalid={!!errors.targetLocation}
              {...register("targetLocation")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="monthlyBlogTarget"
            label="Monthly Blog Target"
            required
            description="How many blogs this website should produce each month (1-100)."
            error={errors.monthlyBlogTarget?.message}
          >
            <Input
              id="monthlyBlogTarget"
              type="number"
              min={1}
              max={100}
              aria-invalid={!!errors.monthlyBlogTarget}
              {...register("monthlyBlogTarget", { valueAsNumber: true })}
            />
          </FieldWrapper>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <BookOpen className="size-4" />
            Brand Knowledge
          </CardTitle>
          <CardDescription>
            Reference material every blog should draw from and stay
            consistent with.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4">
          <FieldWrapper
            id="brandContentGuide"
            label="Brand Content Guide"
            required
            description="Tone, positioning, and messaging the brand always follows."
            error={errors.brandContentGuide?.message}
          >
            <Textarea
              id="brandContentGuide"
              placeholder="Describe the brand's voice, positioning, and key messaging pillars..."
              aria-invalid={!!errors.brandContentGuide}
              {...register("brandContentGuide")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="verifiedFacts"
            label="Verified Facts and Reference Data"
            required
            description="Facts, figures, and data blogs are allowed to cite."
            error={errors.verifiedFacts?.message}
          >
            <Textarea
              id="verifiedFacts"
              placeholder="List verified statistics, credentials, service areas, or other facts writers can rely on..."
              aria-invalid={!!errors.verifiedFacts}
              {...register("verifiedFacts")}
            />
          </FieldWrapper>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <PenLine className="size-4" />
            Writing Rules
          </CardTitle>
          <CardDescription>
            Structural and stylistic rules every blog for this website must
            follow.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FieldWrapper
            id="requiredBlogStructure"
            label="Required Blog Structure"
            required
            className="md:col-span-2"
            description="The sections or outline every blog must include."
            error={errors.requiredBlogStructure?.message}
          >
            <Textarea
              id="requiredBlogStructure"
              placeholder="e.g. Intro, problem, solution, benefits, FAQ, call to action..."
              aria-invalid={!!errors.requiredBlogStructure}
              {...register("requiredBlogStructure")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="defaultWordCount"
            label="Default Word Count"
            required
            description="Target length in words (300-5000)."
            error={errors.defaultWordCount?.message}
          >
            <Input
              id="defaultWordCount"
              type="number"
              min={300}
              max={5000}
              aria-invalid={!!errors.defaultWordCount}
              {...register("defaultWordCount", { valueAsNumber: true })}
            />
          </FieldWrapper>

          <FieldWrapper
            id="brandVoice"
            label="Brand Voice"
            required
            description="How the writing should sound, e.g. tone and formality."
            error={errors.brandVoice?.message}
          >
            <Input
              id="brandVoice"
              placeholder="e.g. Friendly, plain-spoken, and confident"
              aria-invalid={!!errors.brandVoice}
              {...register("brandVoice")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="specialInstructions"
            label="Special Instructions"
            className="md:col-span-2"
            description="Anything else writers should always keep in mind."
            error={errors.specialInstructions?.message}
          >
            <Textarea
              id="specialInstructions"
              placeholder="Optional notes or exceptions for this website..."
              aria-invalid={!!errors.specialInstructions}
              {...register("specialInstructions")}
            />
          </FieldWrapper>

          <FieldWrapper
            id="offLimits"
            label="Off Limits"
            className="md:col-span-2"
            description="Topics, claims, or language that must never appear in a blog."
            error={errors.offLimits?.message}
          >
            <Textarea
              id="offLimits"
              placeholder="Optional topics or claims to avoid..."
              aria-invalid={!!errors.offLimits}
              {...register("offLimits")}
            />
          </FieldWrapper>
        </CardContent>
      </Card>

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-3 border-t bg-background px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="animate-spin" />
                {savingLabel}
              </>
            ) : (
              <>
                <Save />
                {submitLabel}
              </>
            )}
          </Button>
        </div>
      </div>
    </form>
  );
}
