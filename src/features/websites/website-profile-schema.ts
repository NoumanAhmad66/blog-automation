import { z } from "zod";

export const websiteProfileSchema = z.object({
  websiteName: z.string().trim().min(1, "Website name is required."),
  websiteUrl: z.url("Enter a valid website URL, e.g. https://example.com"),
  businessType: z
    .string()
    .trim()
    .min(1, "Business type or niche is required."),
  targetLocation: z
    .string()
    .trim()
    .min(1, "Target location or locations is required."),
  monthlyBlogTarget: z
    .number("Enter a number.")
    .int("Must be a whole number.")
    .min(1, "Must be at least 1.")
    .max(100, "Must be 100 or fewer."),
  brandContentGuide: z
    .string()
    .trim()
    .min(1, "Brand content guide is required."),
  verifiedFacts: z
    .string()
    .trim()
    .min(1, "Verified facts and reference data are required."),
  requiredBlogStructure: z
    .string()
    .trim()
    .min(1, "Required blog structure is required."),
  defaultWordCount: z
    .number("Enter a number.")
    .int("Must be a whole number.")
    .min(300, "Must be at least 300.")
    .max(5000, "Must be 5000 or fewer."),
  brandVoice: z.string().trim().min(1, "Brand voice is required."),
  specialInstructions: z.string().trim().optional(),
  offLimits: z.string().trim().optional(),
});

export type WebsiteProfileFormValues = z.infer<typeof websiteProfileSchema>;
