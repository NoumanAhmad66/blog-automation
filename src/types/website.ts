export interface WebsiteProfile {
  websiteName: string;
  websiteUrl: string;
  businessType: string;
  targetLocation: string;
  monthlyBlogTarget: number;
  brandContentGuide: string;
  verifiedFacts: string;
  requiredBlogStructure: string;
  defaultWordCount: number;
  brandVoice: string;
  specialInstructions?: string;
  offLimits?: string;
}

export interface WebsiteProfileRecord extends WebsiteProfile {
  id: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
