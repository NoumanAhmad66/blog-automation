import { useState } from "react";

import { AppLayout } from "@/components/layout/AppLayout";
import type { AppNavId } from "@/components/layout/AppSidebar";
import { AddBlogsPage } from "@/features/blog-queue/AddBlogsPage";
import { BlogQueuePage } from "@/features/blog-queue/BlogQueuePage";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { GoogleDrivePage } from "@/features/google-drive/GoogleDrivePage";
import { QAReviewDetailPage } from "@/features/qa-review/QAReviewDetailPage";
import { QAReviewPage } from "@/features/qa-review/QAReviewPage";
import { EditWebsiteProfilePage } from "@/features/websites/EditWebsiteProfilePage";
import { NewWebsiteProfilePage } from "@/features/websites/NewWebsiteProfilePage";
import { WebsitesPage } from "@/features/websites/WebsitesPage";
import { SettingsPage } from "@/features/settings/SettingsPage";
import "./App.css";

type Page =
  | "dashboard"
  | "websites"
  | "new-website-profile"
  | "edit-website-profile"
  | "blog-queue"
  | "add-blogs"
  | "qa-review"
  | "qa-review-detail"
  | "google-drive"
  | "settings";

const pageTitles: Record<Page, string> = {
  dashboard: "Dashboard",
  websites: "Websites",
  "new-website-profile": "New Website Profile",
  "edit-website-profile": "Edit Website Profile",
  "blog-queue": "Blog Queue",
  "add-blogs": "Add Blogs",
  "qa-review": "QA Review",
  "qa-review-detail": "Review Blog",
  "google-drive": "Google Drive",
  settings: "Settings",
};

const pageNav: Record<Page, AppNavId> = {
  dashboard: "dashboard",
  websites: "websites",
  "new-website-profile": "websites",
  "edit-website-profile": "websites",
  "blog-queue": "blog-queue",
  "add-blogs": "blog-queue",
  "qa-review": "qa-review",
  "qa-review-detail": "qa-review",
  "google-drive": "google-drive",
  settings: "settings",
};

function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [editingProfileId, setEditingProfileId] = useState<number | null>(
    null
  );
  const [reviewingItemId, setReviewingItemId] = useState<number | null>(null);
  const [qaDetailDirty, setQaDetailDirty] = useState(false);
  const [blogQueueBatchActive, setBlogQueueBatchActive] = useState(false);
  const [googleDriveDirty, setGoogleDriveDirty] = useState(false);
  const [websiteFormDirty, setWebsiteFormDirty] = useState(false);
  const [pendingSidebarNav, setPendingSidebarNav] = useState<Page | null>(
    null
  );

  function handleNavigate(nav: AppNavId) {
    if (
      nav === "dashboard" ||
      nav === "websites" ||
      nav === "blog-queue" ||
      nav === "qa-review" ||
      nav === "google-drive" ||
      nav === "settings"
    ) {
      if (
        (page === "qa-review-detail" && qaDetailDirty) ||
        (page === "blog-queue" && blogQueueBatchActive) ||
        (page === "google-drive" && googleDriveDirty) ||
        ((page === "new-website-profile" || page === "edit-website-profile") &&
          websiteFormDirty)
      ) {
        setPendingSidebarNav(nav);
        return;
      }
      setPage(nav);
    }
  }

  function resolvePendingSidebarNav(confirmed: boolean) {
    if (confirmed && pendingSidebarNav) {
      setPage(pendingSidebarNav);
    }
    setPendingSidebarNav(null);
  }

  function handleEditProfile(id: number) {
    setEditingProfileId(id);
    setPage("edit-website-profile");
  }

  function handleReviewItem(id: number) {
    setReviewingItemId(id);
    setPage("qa-review-detail");
  }

  const primaryAction =
    page === "dashboard" || page === "websites"
      ? { label: "New Website Profile", onClick: () => setPage("new-website-profile") }
      : page === "blog-queue"
        ? { label: "Add Blogs", onClick: () => setPage("add-blogs") }
        : undefined;

  return (
    <AppLayout
      headerTitle={pageTitles[page]}
      activeNav={pageNav[page]}
      onNavigate={handleNavigate}
      primaryAction={primaryAction}
    >
      {page === "dashboard" && <DashboardPage />}
      {page === "websites" && (
        <WebsitesPage
          onNewWebsiteProfile={() => setPage("new-website-profile")}
          onEditProfile={handleEditProfile}
        />
      )}
      {page === "new-website-profile" && (
        <NewWebsiteProfilePage
          onCancel={() => setPage("websites")}
          onSaved={() => setPage("websites")}
          onDirtyChange={setWebsiteFormDirty}
          hasPendingNavigation={pendingSidebarNav !== null}
          onResolvePendingNavigation={resolvePendingSidebarNav}
        />
      )}
      {page === "edit-website-profile" && editingProfileId !== null && (
        <EditWebsiteProfilePage
          profileId={editingProfileId}
          onCancel={() => setPage("websites")}
          onSaved={() => setPage("websites")}
          onDirtyChange={setWebsiteFormDirty}
          hasPendingNavigation={pendingSidebarNav !== null}
          onResolvePendingNavigation={resolvePendingSidebarNav}
        />
      )}
      {page === "blog-queue" && (
        <BlogQueuePage
          onAddBlogs={() => setPage("add-blogs")}
          onCreateWebsiteProfile={() => setPage("new-website-profile")}
          onBatchActiveChange={setBlogQueueBatchActive}
          hasPendingNavigation={pendingSidebarNav !== null}
          onResolvePendingNavigation={resolvePendingSidebarNav}
        />
      )}
      {page === "add-blogs" && (
        <AddBlogsPage
          onCancel={() => setPage("blog-queue")}
          onSaved={() => setPage("blog-queue")}
          onCreateWebsiteProfile={() => setPage("new-website-profile")}
        />
      )}
      {page === "qa-review" && (
        <QAReviewPage onReview={handleReviewItem} />
      )}
      {page === "qa-review-detail" && reviewingItemId !== null && (
        <QAReviewDetailPage
          itemId={reviewingItemId}
          onBack={() => setPage("qa-review")}
          onDirtyChange={setQaDetailDirty}
          hasPendingNavigation={pendingSidebarNav !== null}
          onResolvePendingNavigation={resolvePendingSidebarNav}
          onGoToGoogleDrive={() => setPage("google-drive")}
        />
      )}
      {page === "google-drive" && (
        <GoogleDrivePage
          hasPendingNavigation={pendingSidebarNav !== null}
          onResolvePendingNavigation={resolvePendingSidebarNav}
          onDirtyChange={setGoogleDriveDirty}
        />
      )}
      {page === "settings" && <SettingsPage />}
    </AppLayout>
  );
}

export default App;
