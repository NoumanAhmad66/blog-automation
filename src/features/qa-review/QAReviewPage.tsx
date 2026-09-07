import { useCallback, useEffect, useState } from "react";
import { Eye, Inbox, RefreshCw, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { listBlogQueueItemsByStatus } from "@/services/blog-queue-service";
import type { BlogQueueItemWithWebsite } from "@/types/blog-queue";

type QaTab = "qa_review" | "completed";
type LoadState = "loading" | "error" | "ready";

function formatDateTime(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatDateOnly(value?: string): string {
  if (!value) {
    return "";
  }
  const date = new Date(value.includes("T") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

interface QAReviewPageProps {
  onReview: (id: number) => void;
}

export function QAReviewPage({ onReview }: QAReviewPageProps) {
  const [tab, setTab] = useState<QaTab>("qa_review");
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [qaItems, setQaItems] = useState<BlogQueueItemWithWebsite[]>([]);
  const [completedItems, setCompletedItems] = useState<
    BlogQueueItemWithWebsite[]
  >([]);

  const loadItems = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const [qa, completed] = await Promise.all([
        listBlogQueueItemsByStatus("qa_review"),
        listBlogQueueItemsByStatus("completed"),
      ]);
      setQaItems(qa);
      setCompletedItems(completed);
      setState("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading QA review items."
      );
      setState("error");
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const items = tab === "qa_review" ? qaItems : completedItems;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">QA Review</h2>
        <p className="text-sm text-muted-foreground">
          Review generated blogs before marking them complete.
        </p>
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as QaTab)}>
        <TabsList>
          <TabsTrigger value="qa_review">In QA ({qaItems.length})</TabsTrigger>
          <TabsTrigger value="completed">
            Completed ({completedItems.length})
          </TabsTrigger>
        </TabsList>
      </Tabs>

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
              Couldn't load QA review items
            </p>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
            <Button size="sm" variant="outline" onClick={loadItems}>
              <RefreshCw />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && items.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Inbox className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              {tab === "qa_review"
                ? "Nothing is waiting for review"
                : "No blogs completed yet"}
            </p>
            <p className="text-sm text-muted-foreground">
              {tab === "qa_review"
                ? "Blogs sent to QA after generation will show up here."
                : "Approved blogs will show up here."}
            </p>
          </CardContent>
        </Card>
      )}

      {state === "ready" && items.length > 0 && (
        <Card>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Website</TableHead>
                  <TableHead>Blog Title</TableHead>
                  <TableHead>Primary Keyword</TableHead>
                  <TableHead>Status</TableHead>
                  {tab === "completed" && <TableHead>Drive</TableHead>}
                  <TableHead>Last Updated</TableHead>
                  <TableHead className="px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="px-4">
                      {item.websiteName}
                    </TableCell>
                    <TableCell>{item.title}</TableCell>
                    <TableCell>{item.primaryKeyword}</TableCell>
                    <TableCell>
                      <Badge variant={tab === "completed" ? "default" : "secondary"}>
                        {tab === "completed" ? "Completed" : "In QA"}
                      </Badge>
                    </TableCell>
                    {tab === "completed" && (
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <Badge variant={item.googleDriveFileId ? "default" : "outline"}>
                            {item.googleDriveFileId ? "Exported" : "Not exported"}
                          </Badge>
                          {item.googleDriveFileId && item.googleDriveExportedAt && (
                            <span className="text-xs text-muted-foreground">
                              {formatDateOnly(item.googleDriveExportedAt)}
                            </span>
                          )}
                        </div>
                      </TableCell>
                    )}
                    <TableCell className="text-muted-foreground">
                      {formatDateTime(item.updatedAt)}
                    </TableCell>
                    <TableCell className="px-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onReview(item.id)}
                      >
                        <Eye />
                        {tab === "qa_review" ? "Review" : "View"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
