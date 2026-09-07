import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  FileText,
  Globe,
  Inbox,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getDashboardStats,
  getRecentWebsiteActivity,
  type DashboardStats,
  type RecentActivityItem,
} from "@/services/dashboard-service";

type LoadState = "loading" | "error" | "ready";

const quickStartSteps = [
  {
    title: "Add a website profile",
    description: "Register the site you want to publish blogs to.",
  },
  {
    title: "Set up AI providers",
    description: "Add API keys and choose Writer/Reviewer models in Settings.",
  },
  {
    title: "Generate and review blogs",
    description: "Queue blogs, generate drafts, then approve them in QA Review.",
  },
];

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

export function DashboardPage() {
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [activity, setActivity] = useState<RecentActivityItem[]>([]);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadDashboardData = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const [statsResult, activityResult] = await Promise.all([
        getDashboardStats(),
        getRecentWebsiteActivity(5),
      ]);
      if (!isMountedRef.current) {
        return;
      }
      setStats(statsResult);
      setActivity(activityResult);
      setState("ready");
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while loading dashboard data."
      );
      setState("error");
    }
  }, []);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const activeWebsiteCount = stats?.activeWebsiteCount ?? 0;
  const monthlyBlogTargetTotal = stats?.monthlyBlogTargetTotal ?? 0;
  const hasActiveWebsite = state === "ready" && activeWebsiteCount > 0;

  const statCards = [
    { label: "Websites", value: activeWebsiteCount, icon: Globe },
    {
      label: "Monthly Blog Target",
      value: monthlyBlogTargetTotal,
      icon: FileText,
    },
    { label: "In QA", value: stats?.inQaCount ?? 0, icon: ShieldCheck },
    { label: "Completed", value: stats?.completedCount ?? 0, icon: CheckCircle2 },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-medium">Quality-first, by design</p>
          <p className="text-sm text-muted-foreground">
            Every blog moves through QA review before publishing. Nothing goes
            live without passing your quality checks.
          </p>
        </div>
      </div>

      {state === "error" && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <CircleAlert className="size-4 shrink-0" />
          <p className="flex-1">{errorMessage}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={loadDashboardData}
            className="shrink-0"
          >
            <RefreshCw />
            Retry
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((stat) => (
          <Card key={stat.label}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                {stat.label}
                <stat.icon className="size-4" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              {state === "loading" ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                <p className="text-2xl font-semibold">
                  {state === "error" ? "—" : stat.value}
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <ClipboardList className="size-4" />
            Quick Start
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-3">
            {quickStartSteps.map((step, index) => {
              const isCompleted = index === 0 && hasActiveWebsite;
              return (
                <li key={step.title} className="flex items-start gap-3">
                  <span
                    className={
                      isCompleted
                        ? "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                        : "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
                    }
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <p className="text-sm font-medium">{step.title}</p>
                    <p className="text-sm text-muted-foreground">
                      {step.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">
            Recent Activity
          </CardTitle>
        </CardHeader>
        <CardContent>
          {state === "loading" && (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          )}

          {state !== "loading" && activity.length > 0 && (
            <ul className="flex flex-col gap-3">
              {activity.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex flex-col">
                    <span className="font-medium">{item.websiteName}</span>
                    <span className="text-xs text-muted-foreground">
                      {item.action === "created"
                        ? "Website profile created"
                        : "Website profile updated"}
                    </span>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDateTime(item.occurredAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {state !== "loading" && activity.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Inbox className="size-8 text-muted-foreground" />
              <p className="text-sm font-medium">No recent activity yet</p>
              <p className="text-sm text-muted-foreground">
                Activity from your websites and blog runs will show up here.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
