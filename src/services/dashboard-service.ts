import { getDatabase } from "@/services/database";

export interface DashboardStats {
  activeWebsiteCount: number;
  monthlyBlogTargetTotal: number;
  inQaCount: number;
  completedCount: number;
}

interface DashboardStatsRow {
  active_count: number;
  monthly_target_total: number;
  in_qa_count: number;
  completed_count: number;
}

/**
 * Returns active website stats and blog queue status counts in a single
 * aggregate query.
 */
export async function getDashboardStats(): Promise<DashboardStats> {
  const db = await getDatabase();

  const rows = await db.select<DashboardStatsRow[]>(
    `SELECT
       (SELECT COUNT(*) FROM website_profiles WHERE is_active = 1) as active_count,
       (SELECT COALESCE(SUM(monthly_blog_target), 0) FROM website_profiles WHERE is_active = 1) as monthly_target_total,
       (SELECT COUNT(*) FROM blog_queue_items WHERE status = 'qa_review') as in_qa_count,
       (SELECT COUNT(*) FROM blog_queue_items WHERE status = 'completed') as completed_count`,
  );

  const row = rows[0];
  return {
    activeWebsiteCount: row?.active_count ?? 0,
    monthlyBlogTargetTotal: row?.monthly_target_total ?? 0,
    inQaCount: row?.in_qa_count ?? 0,
    completedCount: row?.completed_count ?? 0,
  };
}

export type RecentActivityAction = "created" | "updated";

export interface RecentActivityItem {
  id: number;
  websiteName: string;
  action: RecentActivityAction;
  occurredAt: string;
}

interface RecentActivityRow {
  id: number;
  website_name: string;
  created_at: string;
  updated_at: string;
}

/**
 * Returns up to `limit` recently created or updated active website profiles,
 * newest first, based on the existing `created_at`/`updated_at` columns.
 */
export async function getRecentWebsiteActivity(
  limit = 5,
): Promise<RecentActivityItem[]> {
  const db = await getDatabase();

  const rows = await db.select<RecentActivityRow[]>(
    `SELECT id, website_name, created_at, updated_at
     FROM website_profiles
     WHERE is_active = $1
     ORDER BY max(created_at, updated_at) DESC
     LIMIT $2`,
    [1, limit],
  );

  return rows.map((row) => {
    const wasUpdated = row.updated_at > row.created_at;
    return {
      id: row.id,
      websiteName: row.website_name,
      action: wasUpdated ? "updated" : "created",
      occurredAt: wasUpdated ? row.updated_at : row.created_at,
    };
  });
}
