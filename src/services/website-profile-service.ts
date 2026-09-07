import { getDatabase } from "@/services/database";
import type { WebsiteProfile, WebsiteProfileRecord } from "@/types/website";

interface WebsiteProfileRow {
  id: number;
  website_name: string;
  website_url: string;
  business_type: string;
  target_locations: string;
  monthly_blog_target: number;
  brand_content_guide: string;
  verified_facts: string;
  required_blog_structure: string;
  default_word_count: number;
  brand_voice: string;
  special_instructions: string;
  off_limits: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapRowToProfile(row: WebsiteProfileRow): WebsiteProfileRecord {
  return {
    id: row.id,
    websiteName: row.website_name,
    websiteUrl: row.website_url,
    businessType: row.business_type,
    targetLocation: row.target_locations,
    monthlyBlogTarget: row.monthly_blog_target,
    brandContentGuide: row.brand_content_guide,
    verifiedFacts: row.verified_facts,
    requiredBlogStructure: row.required_blog_structure,
    defaultWordCount: row.default_word_count,
    brandVoice: row.brand_voice,
    specialInstructions: row.special_instructions,
    offLimits: row.off_limits,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Inserts a new website profile and returns the created record.
 */
export async function createWebsiteProfile(
  profile: WebsiteProfile,
): Promise<WebsiteProfileRecord> {
  const db = await getDatabase();

  const result = await db.execute(
    `INSERT INTO website_profiles (
      website_name, website_url, business_type, target_locations,
      monthly_blog_target, brand_content_guide, verified_facts,
      required_blog_structure, default_word_count, brand_voice,
      special_instructions, off_limits
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      profile.websiteName,
      profile.websiteUrl,
      profile.businessType,
      profile.targetLocation,
      profile.monthlyBlogTarget,
      profile.brandContentGuide,
      profile.verifiedFacts,
      profile.requiredBlogStructure,
      profile.defaultWordCount,
      profile.brandVoice,
      profile.specialInstructions ?? "",
      profile.offLimits ?? "",
    ],
  );

  const created = await getWebsiteProfileById(result.lastInsertId as number);
  if (!created) {
    throw new Error("Failed to load the website profile after creation.");
  }
  return created;
}

export type WebsiteProfileStatusFilter = "active" | "archived";

/**
 * Returns website profiles ordered newest first, filtered to either active
 * or archived profiles.
 */
export async function getWebsiteProfiles(
  status: WebsiteProfileStatusFilter = "active",
): Promise<WebsiteProfileRecord[]> {
  const db = await getDatabase();
  const isActive = status === "active" ? 1 : 0;

  const rows = await db.select<WebsiteProfileRow[]>(
    "SELECT * FROM website_profiles WHERE is_active = $1 ORDER BY created_at DESC",
    [isActive],
  );

  return rows.map(mapRowToProfile);
}

/**
 * Returns a single website profile by id, or `null` if it does not exist.
 */
export async function getWebsiteProfileById(
  id: number,
): Promise<WebsiteProfileRecord | null> {
  const db = await getDatabase();

  const rows = await db.select<WebsiteProfileRow[]>(
    "SELECT * FROM website_profiles WHERE id = $1",
    [id],
  );

  return rows[0] ? mapRowToProfile(rows[0]) : null;
}

/**
 * Updates an existing website profile and refreshes `updated_at`.
 */
export async function updateWebsiteProfile(
  id: number,
  profile: WebsiteProfile,
): Promise<WebsiteProfileRecord> {
  const db = await getDatabase();

  await db.execute(
    `UPDATE website_profiles SET
      website_name = $1,
      website_url = $2,
      business_type = $3,
      target_locations = $4,
      monthly_blog_target = $5,
      brand_content_guide = $6,
      verified_facts = $7,
      required_blog_structure = $8,
      default_word_count = $9,
      brand_voice = $10,
      special_instructions = $11,
      off_limits = $12,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = $13`,
    [
      profile.websiteName,
      profile.websiteUrl,
      profile.businessType,
      profile.targetLocation,
      profile.monthlyBlogTarget,
      profile.brandContentGuide,
      profile.verifiedFacts,
      profile.requiredBlogStructure,
      profile.defaultWordCount,
      profile.brandVoice,
      profile.specialInstructions ?? "",
      profile.offLimits ?? "",
      id,
    ],
  );

  const updated = await getWebsiteProfileById(id);
  if (!updated) {
    throw new Error(`Website profile ${id} was not found after update.`);
  }
  return updated;
}

/**
 * Soft-deletes a website profile by marking it inactive. Records are never
 * permanently deleted.
 */
export async function archiveWebsiteProfile(id: number): Promise<void> {
  const db = await getDatabase();

  await db.execute(
    "UPDATE website_profiles SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
    [id],
  );
}

/**
 * Restores a previously archived website profile back to active.
 */
export async function restoreWebsiteProfile(id: number): Promise<void> {
  const db = await getDatabase();

  await db.execute(
    "UPDATE website_profiles SET is_active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
    [id],
  );
}

/**
 * Permanently deletes a website profile. This cannot be undone.
 */
export async function deleteWebsiteProfilePermanently(
  id: number,
): Promise<void> {
  const db = await getDatabase();

  await db.execute("DELETE FROM website_profiles WHERE id = $1", [id]);
}
