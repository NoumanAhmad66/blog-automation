import { CheckCircle2, CircleAlert, TriangleAlert } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  BlogQualityReport,
  QualityCheckResult,
  QualityCheckSeverity,
} from "@/features/qa-review/blogQualityChecks";

const severityOrder: Record<QualityCheckSeverity, number> = {
  error: 0,
  warning: 1,
  passed: 2,
};

const severityIcon: Record<QualityCheckSeverity, typeof CheckCircle2> = {
  error: CircleAlert,
  warning: TriangleAlert,
  passed: CheckCircle2,
};

const severityClasses: Record<QualityCheckSeverity, string> = {
  error: "text-destructive",
  warning: "text-amber-700 dark:text-amber-400",
  passed: "text-green-700 dark:text-green-400",
};

function sortedChecks(checks: QualityCheckResult[]): QualityCheckResult[] {
  return [...checks].sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );
}

interface QualityChecklistPanelProps {
  report: BlogQualityReport;
  wordCountTarget: number;
}

export function QualityChecklistPanel({
  report,
  wordCountTarget,
}: QualityChecklistPanelProps) {
  const overallStatus =
    report.errorCount > 0 ? "error" : report.warningCount > 0 ? "warning" : "passed";
  const overallLabel =
    overallStatus === "error"
      ? "Blocking issues found"
      : overallStatus === "warning"
        ? "Passed with warnings"
        : "All checks passed";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">Quality Checklist</CardTitle>
        <CardDescription>
          Automated checks verify structure and formatting only. Factual
          accuracy still requires human review.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span className={`font-medium ${severityClasses[overallStatus]}`}>
            {overallLabel}
          </span>
          <span className="text-muted-foreground">
            Errors: {report.errorCount}
          </span>
          <span className="text-muted-foreground">
            Warnings: {report.warningCount}
          </span>
          <span className="text-muted-foreground">
            Passed: {report.passedCount}
          </span>
          <span className="text-muted-foreground">
            Words: {report.wordCount}
            {wordCountTarget > 0 ? ` (target ${wordCountTarget})` : ""}
          </span>
        </div>

        <ul className="flex flex-col gap-2">
          {sortedChecks(report.checks).map((check) => {
            const Icon = severityIcon[check.severity];
            return (
              <li
                key={check.id}
                className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
              >
                <Icon
                  className={`mt-0.5 size-4 shrink-0 ${severityClasses[check.severity]}`}
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{check.label}</span>
                  <span className="break-words text-muted-foreground">
                    {check.message}
                    {check.line !== undefined ? ` (line ${check.line})` : ""}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
