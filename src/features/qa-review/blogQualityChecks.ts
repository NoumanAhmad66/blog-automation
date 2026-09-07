// Pure, deterministic, local quality checks for a finished blog's Markdown.
// No AI calls, no I/O, no side effects, and never throws: malformed or
// empty input always produces a report, never an exception.

export type QualityCheckSeverity = "error" | "warning" | "passed";

export interface QualityCheckResult {
  id: string;
  label: string;
  severity: QualityCheckSeverity;
  message: string;
  line?: number;
}

export interface BlogQualityReport {
  checks: QualityCheckResult[];
  errorCount: number;
  warningCount: number;
  passedCount: number;
  wordCount: number;
}

export interface BlogQualityCheckInput {
  content: string;
  blogTitle: string;
  primaryKeyword: string;
  requiredBlogStructure: string;
  defaultWordCount: number;
}

interface HeadingInfo {
  level: number;
  text: string;
  line: number;
  lineIndex: number;
}

interface ParagraphInfo {
  text: string;
  line: number;
}

const EM_DASH = "—";
const INTERNAL_LABELS = [
  "VERIFIED FACTS",
  "OFF LIMITS",
  "TEAM INPUT",
  "SYSTEM PROMPT",
];
const WORD_COUNT_TOLERANCE = 0.15;
const MAX_KEYWORD_DENSITY_PERCENT = 2.5;
const MEANINGFUL_H2_WORD_THRESHOLD = 3;
const MEANINGFUL_PARAGRAPH_WORD_THRESHOLD = 6;

function toLines(content: string): string[] {
  return (content ?? "").replace(/\r\n/g, "\n").split("\n");
}

function countWords(text: string): number {
  const trimmed = (text ?? "").trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function normalizeHeadingText(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractHeadings(lines: string[]): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  let fenceChar: string | null = null;

  lines.forEach((rawLine, index) => {
    const trimmedLine = rawLine.trim();
    const fenceMatch = trimmedLine.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fenceChar === null) {
        fenceChar = marker;
      } else if (fenceChar === marker) {
        fenceChar = null;
      }
      return;
    }
    if (fenceChar !== null) {
      return;
    }
    const headingMatch = rawLine.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      headings.push({
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
        line: index + 1,
        lineIndex: index,
      });
    }
  });

  return headings;
}

function extractParagraphs(lines: string[]): ParagraphInfo[] {
  const paragraphs: ParagraphInfo[] = [];
  let bufferLines: string[] = [];
  let bufferStart = -1;
  let fenceChar: string | null = null;

  function flush() {
    if (bufferLines.length > 0) {
      paragraphs.push({ text: bufferLines.join(" "), line: bufferStart + 1 });
    }
    bufferLines = [];
    bufferStart = -1;
  }

  lines.forEach((rawLine, index) => {
    const trimmedLine = rawLine.trim();
    const fenceMatch = trimmedLine.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fenceChar === null) {
        fenceChar = marker;
      } else if (fenceChar === marker) {
        fenceChar = null;
      }
      flush();
      return;
    }
    if (fenceChar !== null) {
      return;
    }
    if (trimmedLine.length === 0 || /^#{1,6}\s+/.test(rawLine)) {
      flush();
      return;
    }
    if (bufferStart === -1) {
      bufferStart = index;
    }
    bufferLines.push(trimmedLine);
  });
  flush();

  return paragraphs;
}

function passed(id: string, label: string, message: string): QualityCheckResult {
  return { id, label, severity: "passed", message };
}

function failed(
  severity: "error" | "warning",
  id: string,
  label: string,
  message: string,
  line?: number,
): QualityCheckResult {
  return { id, label, severity, message, line };
}

function isFaqHeadingText(text: string): boolean {
  return /\bfaqs?\b/i.test(text) || /frequently asked questions?/i.test(text);
}

function isConclusionHeadingText(text: string): boolean {
  return /conclusion/i.test(text);
}

function requiredStructureMentionsConclusion(requiredStructure: string): boolean {
  return /conclusion/i.test(requiredStructure ?? "");
}

function requiredStructureMentionsFaq(requiredStructure: string): boolean {
  const value = requiredStructure ?? "";
  return /\bfaqs?\b/i.test(value) || /frequently asked questions?/i.test(value);
}

interface RequiredHeadingEntry {
  level: 2 | 3;
  name: string;
}

function extractExplicitRequiredHeadings(
  requiredStructure: string,
): RequiredHeadingEntry[] {
  const entries: RequiredHeadingEntry[] = [];
  const lines = toLines(requiredStructure ?? "");

  for (const rawLine of lines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) {
      continue;
    }

    const markdownMatch = trimmedLine.match(/^(#{2,3})\s+(.+)$/);
    if (markdownMatch) {
      entries.push({
        level: markdownMatch[1].length === 2 ? 2 : 3,
        name: markdownMatch[2].trim(),
      });
      continue;
    }

    const labelMatch = trimmedLine.match(/^h([23])\b\s*[:\-.]\s*(.+)$/i);
    if (labelMatch) {
      entries.push({
        level: labelMatch[1] === "2" ? 2 : 3,
        name: labelMatch[2].trim(),
      });
    }
  }

  return entries;
}

/**
 * Runs every deterministic, local quality check against a finished blog's
 * Markdown content. Purely structural and formatting checks: never calls
 * an AI provider, never rewrites content, and never throws — any
 * unexpected failure degrades to a single error-severity check rather than
 * propagating an exception.
 */
export function checkBlogQuality(
  input: BlogQualityCheckInput,
): BlogQualityReport {
  try {
    return runChecks(input);
  } catch {
    const checks: QualityCheckResult[] = [
      failed(
        "error",
        "quality-check-failed",
        "Automated quality checks",
        "Automated quality checks could not be run on this content.",
      ),
    ];
    return {
      checks,
      errorCount: 1,
      warningCount: 0,
      passedCount: 0,
      wordCount: 0,
    };
  }
}

function runChecks(input: BlogQualityCheckInput): BlogQualityReport {
  const content = input.content ?? "";
  const blogTitle = (input.blogTitle ?? "").trim();
  const primaryKeyword = (input.primaryKeyword ?? "").trim();
  const requiredStructure = input.requiredBlogStructure ?? "";
  const targetWordCount = input.defaultWordCount ?? 0;

  const trimmedContent = content.trim();
  const lines = toLines(content);
  const headings = extractHeadings(lines);
  const wordCount = countWords(content);

  const checks: QualityCheckResult[] = [];

  // --- Blocking errors ---------------------------------------------------

  checks.push(
    trimmedContent.length === 0
      ? failed("error", "not-blank", "Content is not blank", "The blog content is empty.")
      : passed("not-blank", "Content is not blank", "The blog has content."),
  );

  const h1Headings = headings.filter((heading) => heading.level === 1);
  if (h1Headings.length === 0) {
    checks.push(
      failed(
        "error",
        "single-h1",
        "Exactly one H1 heading",
        "No H1 heading was found. The blog title must be a single H1 heading.",
      ),
    );
  } else if (h1Headings.length > 1) {
    checks.push(
      failed(
        "error",
        "single-h1",
        "Exactly one H1 heading",
        `Found ${h1Headings.length} H1 headings; expected exactly one.`,
        h1Headings[1].line,
      ),
    );
  } else {
    checks.push(
      passed("single-h1", "Exactly one H1 heading", "Exactly one H1 heading was found."),
    );
  }

  if (h1Headings.length === 0) {
    checks.push(
      failed(
        "error",
        "h1-matches-title",
        "H1 matches the blog title",
        "There is no H1 heading to compare against the blog title.",
      ),
    );
  } else {
    const firstH1 = h1Headings[0];
    if (firstH1.text === blogTitle) {
      checks.push(
        passed(
          "h1-matches-title",
          "H1 matches the blog title",
          "The H1 heading exactly matches the blog title.",
        ),
      );
    } else {
      checks.push(
        failed(
          "error",
          "h1-matches-title",
          "H1 matches the blog title",
          "The H1 heading does not exactly match the blog title.",
          firstH1.line,
        ),
      );
    }
  }

  const emDashLineIndex = lines.findIndex((line) => line.includes(EM_DASH));
  checks.push(
    emDashLineIndex === -1
      ? passed("no-em-dash", "No em dash characters", "No em dash characters were found.")
      : failed(
          "error",
          "no-em-dash",
          "No em dash characters",
          "An em dash character (—) was found. Use a period, comma, or parentheses instead.",
          emDashLineIndex + 1,
        ),
  );

  let leakedLabelLine: number | undefined;
  let leakedLabel: string | undefined;
  outer: for (let index = 0; index < lines.length; index += 1) {
    const upperLine = lines[index].toUpperCase();
    for (const label of INTERNAL_LABELS) {
      if (upperLine.includes(label)) {
        leakedLabelLine = index + 1;
        leakedLabel = label;
        break outer;
      }
    }
  }
  checks.push(
    leakedLabel === undefined
      ? passed(
          "no-internal-labels",
          "No internal labels leaked",
          "No internal field labels were found in the content.",
        )
      : failed(
          "error",
          "no-internal-labels",
          "No internal labels leaked",
          `The internal label "${leakedLabel}" appears in the content and must be removed.`,
          leakedLabelLine,
        ),
  );

  // Every H2 has meaningful body text before the next H2 (or H1, or end).
  let emptyH2: HeadingInfo | undefined;
  const h2Headings = headings.filter((heading) => heading.level === 2);
  for (const h2 of h2Headings) {
    const nextBoundary = headings.find(
      (heading) => heading.lineIndex > h2.lineIndex && heading.level <= 2,
    );
    const endIndex = nextBoundary ? nextBoundary.lineIndex : lines.length;
    const bodyLines = lines.slice(h2.lineIndex + 1, endIndex);
    const meaningfulWords = countWords(
      bodyLines.filter((line) => line.trim().length > 0).join(" "),
    );
    if (meaningfulWords < MEANINGFUL_H2_WORD_THRESHOLD) {
      emptyH2 = h2;
      break;
    }
  }
  checks.push(
    emptyH2 === undefined
      ? passed(
          "h2-has-body",
          "H2 sections have body text",
          "Every H2 section has meaningful body text before the next H2.",
        )
      : failed(
          "error",
          "h2-has-body",
          "H2 sections have body text",
          `The H2 heading "${emptyH2.text}" has little or no body text before the next section.`,
          emptyH2.line,
        ),
  );

  // No consecutive headings with zero body text between them.
  let emptyGapHeading: HeadingInfo | undefined;
  for (let index = 0; index < headings.length - 1; index += 1) {
    const current = headings[index];
    const next = headings[index + 1];
    const between = lines.slice(current.lineIndex + 1, next.lineIndex);
    const hasAnyBody = between.some((line) => line.trim().length > 0);
    if (!hasAnyBody) {
      emptyGapHeading = next;
      break;
    }
  }
  checks.push(
    emptyGapHeading === undefined
      ? passed(
          "no-empty-heading-gaps",
          "No back-to-back empty headings",
          "There are no consecutive headings with no body text between them.",
        )
      : failed(
          "error",
          "no-empty-heading-gaps",
          "No back-to-back empty headings",
          `The heading "${emptyGapHeading.text}" immediately follows another heading with no body text between them.`,
          emptyGapHeading.line,
        ),
  );

  const conclusionHeading = headings.find((heading) =>
    isConclusionHeadingText(heading.text),
  );
  const conclusionRequired = requiredStructureMentionsConclusion(requiredStructure);
  if (!conclusionRequired) {
    checks.push(
      passed(
        "conclusion-exists",
        "Conclusion section present",
        "The required structure does not call for a conclusion section.",
      ),
    );
  } else if (conclusionHeading) {
    checks.push(
      passed(
        "conclusion-exists",
        "Conclusion section present",
        "A conclusion heading was found.",
      ),
    );
  } else {
    checks.push(
      failed(
        "error",
        "conclusion-exists",
        "Conclusion section present",
        "The required structure calls for a conclusion, but no conclusion heading was found.",
      ),
    );
  }

  const faqHeading = headings.find((heading) => isFaqHeadingText(heading.text));
  const faqRequired = requiredStructureMentionsFaq(requiredStructure);
  if (!faqRequired) {
    checks.push(
      passed(
        "faq-exists",
        "FAQ section present",
        "The required structure does not call for an FAQ section.",
      ),
    );
  } else if (faqHeading) {
    checks.push(
      passed("faq-exists", "FAQ section present", "An FAQ heading was found."),
    );
  } else {
    checks.push(
      failed(
        "error",
        "faq-exists",
        "FAQ section present",
        "The required structure calls for FAQs, but no FAQ heading was found.",
      ),
    );
  }

  if (conclusionRequired && faqRequired && conclusionHeading && faqHeading) {
    checks.push(
      conclusionHeading.lineIndex < faqHeading.lineIndex
        ? passed(
            "conclusion-before-faq",
            "Conclusion before FAQ",
            "The conclusion section appears before the FAQ section.",
          )
        : failed(
            "error",
            "conclusion-before-faq",
            "Conclusion before FAQ",
            "The conclusion section must appear before the FAQ section.",
            faqHeading.line,
          ),
    );
  } else {
    checks.push(
      passed(
        "conclusion-before-faq",
        "Conclusion before FAQ",
        "Not applicable: both a conclusion and an FAQ section are required to check their order.",
      ),
    );
  }

  if (!faqHeading) {
    checks.push(
      passed(
        "faq-questions-h3",
        "FAQ questions use H3",
        "No FAQ section was found to check.",
      ),
    );
  } else {
    const faqSectionEnd = headings.find(
      (heading) =>
        heading.lineIndex > faqHeading.lineIndex && heading.level <= faqHeading.level,
    );
    const endIndex = faqSectionEnd ? faqSectionEnd.lineIndex : lines.length;
    const questionHeadings = headings.filter(
      (heading) =>
        heading.lineIndex > faqHeading.lineIndex &&
        heading.lineIndex < endIndex &&
        heading.level > faqHeading.level,
    );
    const wrongLevelHeading = questionHeadings.find((heading) => heading.level !== 3);
    checks.push(
      wrongLevelHeading === undefined
        ? passed(
            "faq-questions-h3",
            "FAQ questions use H3",
            "FAQ question headings, if any, use H3.",
          )
        : failed(
            "error",
            "faq-questions-h3",
            "FAQ questions use H3",
            `The FAQ question "${wrongLevelHeading.text}" uses an H${wrongLevelHeading.level} heading; FAQ questions must use H3.`,
            wrongLevelHeading.line,
          ),
    );
  }

  // --- Warnings ------------------------------------------------------------

  if (targetWordCount > 0) {
    const lowerBound = targetWordCount * (1 - WORD_COUNT_TOLERANCE);
    const upperBound = targetWordCount * (1 + WORD_COUNT_TOLERANCE);
    checks.push(
      wordCount >= lowerBound && wordCount <= upperBound
        ? passed(
            "word-count-target",
            "Word count near target",
            `The word count (${wordCount}) is within 15% of the target (${targetWordCount}).`,
          )
        : failed(
            "warning",
            "word-count-target",
            "Word count near target",
            `The word count (${wordCount}) is not within 15% of the target (${targetWordCount}).`,
          ),
    );
  } else {
    checks.push(
      passed(
        "word-count-target",
        "Word count near target",
        "No target word count is configured for this website.",
      ),
    );
  }

  let keywordOccurrences = 0;
  if (primaryKeyword) {
    const keywordRegex = new RegExp(escapeRegExp(primaryKeyword), "gi");
    keywordOccurrences = (content.match(keywordRegex) ?? []).length;
  }

  if (!primaryKeyword) {
    checks.push(
      passed(
        "keyword-present",
        "Primary keyword present",
        "No primary keyword is configured for this blog.",
      ),
    );
  } else {
    checks.push(
      keywordOccurrences > 0
        ? passed(
            "keyword-present",
            "Primary keyword present",
            "The primary keyword appears in the content.",
          )
        : failed(
            "warning",
            "keyword-present",
            "Primary keyword present",
            "The primary keyword does not appear anywhere in the content.",
          ),
    );
  }

  if (!primaryKeyword || wordCount === 0) {
    checks.push(
      passed(
        "keyword-density",
        "Primary keyword density",
        "Not enough content to calculate keyword density.",
      ),
    );
  } else {
    const keywordWordCount = countWords(primaryKeyword);
    const density = ((keywordOccurrences * keywordWordCount) / wordCount) * 100;
    checks.push(
      density > MAX_KEYWORD_DENSITY_PERCENT
        ? failed(
            "warning",
            "keyword-density",
            "Primary keyword density",
            `The primary keyword density is ${density.toFixed(1)}%, above the ${MAX_KEYWORD_DENSITY_PERCENT}% guideline.`,
          )
        : passed(
            "keyword-density",
            "Primary keyword density",
            `The primary keyword density is ${density.toFixed(1)}%.`,
          ),
    );
  }

  const seenHeadings = new Map<string, number>();
  let duplicateHeading: { text: string; line: number } | undefined;
  for (const heading of headings) {
    const normalized = normalizeHeadingText(heading.text);
    if (!normalized) {
      continue;
    }
    if (seenHeadings.has(normalized)) {
      duplicateHeading = { text: heading.text, line: heading.line };
      break;
    }
    seenHeadings.set(normalized, heading.line);
  }
  checks.push(
    duplicateHeading === undefined
      ? passed(
          "no-duplicate-headings",
          "No duplicate headings",
          "No duplicate headings were found.",
        )
      : failed(
          "warning",
          "no-duplicate-headings",
          "No duplicate headings",
          `The heading "${duplicateHeading.text}" appears to be a duplicate of an earlier heading.`,
          duplicateHeading.line,
        ),
  );

  const paragraphs = extractParagraphs(lines);
  const seenParagraphs = new Map<string, number>();
  let duplicateParagraphLine: number | undefined;
  for (const paragraph of paragraphs) {
    const normalized = paragraph.text.toLowerCase().replace(/\s+/g, " ").trim();
    if (countWords(normalized) < MEANINGFUL_PARAGRAPH_WORD_THRESHOLD) {
      continue;
    }
    if (seenParagraphs.has(normalized)) {
      duplicateParagraphLine = paragraph.line;
      break;
    }
    seenParagraphs.set(normalized, paragraph.line);
  }
  checks.push(
    duplicateParagraphLine === undefined
      ? passed(
          "no-duplicate-paragraphs",
          "No duplicate paragraphs",
          "No duplicate paragraphs were found.",
        )
      : failed(
          "warning",
          "no-duplicate-paragraphs",
          "No duplicate paragraphs",
          "A paragraph appears to be a duplicate of an earlier paragraph.",
          duplicateParagraphLine,
        ),
  );

  const requiredHeadingEntries = extractExplicitRequiredHeadings(requiredStructure);
  if (requiredHeadingEntries.length === 0) {
    checks.push(
      passed(
        "required-heading-levels",
        "Required section headings present",
        "The required structure does not explicitly name H2/H3 sections to check.",
      ),
    );
  } else {
    const missingEntry = requiredHeadingEntries.find((entry) => {
      const normalizedName = normalizeHeadingText(entry.name);
      return !headings.some((heading) => {
        if (heading.level !== entry.level) {
          return false;
        }
        const normalizedHeading = normalizeHeadingText(heading.text);
        return (
          normalizedHeading.includes(normalizedName) ||
          normalizedName.includes(normalizedHeading)
        );
      });
    });
    checks.push(
      missingEntry === undefined
        ? passed(
            "required-heading-levels",
            "Required section headings present",
            "Every explicitly required H2/H3 section was found.",
          )
        : failed(
            "warning",
            "required-heading-levels",
            "Required section headings present",
            `The required H${missingEntry.level} section "${missingEntry.name}" was not found.`,
          ),
    );
  }

  const startsWithFence = /^\s*(`{3,}|~{3,})/.test(content);
  const endsWithFence = /(`{3,}|~{3,})\s*$/.test(content.trimEnd());
  checks.push(
    !startsWithFence && !endsWithFence
      ? passed(
          "no-wrapping-code-fence",
          "No wrapping code fence",
          "The content does not begin or end with a Markdown code fence.",
        )
      : failed(
          "warning",
          "no-wrapping-code-fence",
          "No wrapping code fence",
          "The content begins or ends with a Markdown code fence, which usually should not be there.",
        ),
  );

  const errorCount = checks.filter((check) => check.severity === "error").length;
  const warningCount = checks.filter((check) => check.severity === "warning").length;
  const passedCount = checks.filter((check) => check.severity === "passed").length;

  return { checks, errorCount, warningCount, passedCount, wordCount };
}
