import path from "node:path";
import type { Finding, ScanOptions, ScanResult } from "./types.js";
import { sortFindings, summarizeFindings } from "./types.js";
import { applySuppressions, resolveScanOptions } from "./utils/config.js";
import { detectProject } from "./utils/detect.js";
import { loadTextFiles } from "./utils/fs.js";
import { scanAndroid } from "./scanners/android.js";
import { scanIos } from "./scanners/ios.js";
import { scanDevArtifacts } from "./scanners/shared.js";

export type ReportFormat = "markdown" | "json" | "sarif";

export function preflightReport(
  projectPath: string,
  options?: ScanOptions,
): ScanResult {
  const start = Date.now();
  const root = path.resolve(projectPath);
  const files = loadTextFiles(root);
  const detection = detectProject(root, files);
  const resolvedOpts = resolveScanOptions(root, options);

  const combined: Finding[] = [];

  if (detection.hasIos) {
    // Delegate suppression to aggregate preflightReport so counts are exact
    const iosResult = scanIos(root, files, { skipConfig: true });
    combined.push(...iosResult.findings);
  }

  if (detection.hasAndroid) {
    const androidResult = scanAndroid(root, files, { skipConfig: true });
    combined.push(...androidResult.findings);

    // If Android-only project (iOS did not run dev artifacts scan), run dev artifacts check on Android sources
    if (!detection.hasIos) {
      combined.push(
        ...scanDevArtifacts(
          files,
          "android",
          "Google Play App Completeness & Functionality Policy",
        ),
      );
    }
  }

  if (!detection.hasIos && !detection.hasAndroid) {
    combined.push({
      id: "PREFLIGHT-UNKNOWN-PROJECT",
      platform: "shared",
      severity: "WARNING",
      title: "No iOS or Android project files detected",
      message: `Could not detect Swift/Xcode, Android/Gradle, React Native, or Flutter markers in ${root}.`,
      guideline: "App Store & Google Play Preflight",
      fix: "Pass the path to your mobile project root containing ios/, android/, Info.plist, AndroidManifest.xml, package.json, or pubspec.yaml.",
    });
  }

  const { findings: filtered, suppressedCount } = applySuppressions(
    combined,
    resolvedOpts.ignore,
    resolvedOpts.ignorePaths,
  );
  const sorted = sortFindings(filtered);
  return {
    projectPath: root,
    detectedPlatforms: detection.platforms,
    scannedFiles: files.length,
    durationMs: Date.now() - start,
    summary: summarizeFindings(sorted),
    findings: sorted,
    ...(resolvedOpts.ignore.length > 0
      ? { ignoredRules: resolvedOpts.ignore }
      : {}),
    ...(suppressedCount > 0 ? { suppressedFindings: suppressedCount } : {}),
  };
}

function formatFindingMarkdown(f: Finding): string {
  const icon =
    f.severity === "BLOCKER"
      ? "[BLOCKER]"
      : f.severity === "WARNING"
        ? "[WARNING]"
        : "[PASS]";
  const location = f.file
    ? f.line
      ? `\`${f.file}:${f.line}\``
      : `\`${f.file}\``
    : "Project-wide";

  const lines: string[] = [
    `### ${icon} \`${f.id}\` — ${f.title}`,
    `- **Platform:** ${f.platform.toUpperCase()}`,
    `- **Location:** ${location}`,
    `- **Guideline:** ${f.guideline}`,
    `- **Details:** ${f.message}`,
  ];

  if (f.evidence) {
    lines.push(`- **Evidence:** \`${f.evidence.replace(/`/g, "'")}\``);
  }
  if (f.severity !== "PASS") {
    lines.push(`- **Fix:** ${f.fix}`);
  }

  return lines.join("\n");
}

export function formatReportMarkdown(
  result: ScanResult,
  title = "App Store & Google Play Preflight Report",
): string {
  const status =
    result.summary.blockers > 0
      ? "FAIL (Submission Blockers Found)"
      : result.summary.warnings > 0
        ? "WARN (Review Warnings Before Submission)"
        : "READY (All Automated Checks Passed)";

  const blockers = result.findings.filter((f) => f.severity === "BLOCKER");
  const warnings = result.findings.filter((f) => f.severity === "WARNING");
  const passes = result.findings.filter((f) => f.severity === "PASS");

  const summaryStr = [
    `${result.summary.blockers} BLOCKER`,
    `${result.summary.warnings} WARNING`,
    `${result.summary.passes} PASS`,
    ...(result.suppressedFindings
      ? [`${result.suppressedFindings} SUPPRESSED`]
      : []),
  ].join(", ");

  const sections: string[] = [
    `# ${title}`,
    "",
    `| Field | Value |`,
    `| --- | --- |`,
    `| **Status** | **${status}** |`,
    `| **Project** | \`${result.projectPath}\` |`,
    `| **Detected Platforms** | ${result.detectedPlatforms.join(", ")} |`,
    `| **Files Scanned** | ${result.scannedFiles} (${result.durationMs}ms) |`,
    `| **Summary** | ${summaryStr} |`,
    "",
  ];

  if (blockers.length > 0) {
    sections.push(`## Blockers (${blockers.length})`, "");
    sections.push(blockers.map(formatFindingMarkdown).join("\n\n"), "");
  }

  if (warnings.length > 0) {
    sections.push(`## Warnings (${warnings.length})`, "");
    sections.push(warnings.map(formatFindingMarkdown).join("\n\n"), "");
  }

  if (passes.length > 0) {
    sections.push(`## Passed Checks (${passes.length})`, "");
    for (const p of passes) {
      const loc = p.file ? ` (\`${p.file}\`)` : "";
      sections.push(`- **[PASS]** \`${p.id}\` — ${p.title}${loc}`);
    }
    sections.push("");
  }

  return sections.join("\n");
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  bgRed: "\x1b[41m\x1b[37m\x1b[1m",
  bgYellow: "\x1b[43m\x1b[30m\x1b[1m",
  bgGreen: "\x1b[42m\x1b[30m\x1b[1m",
};

export function formatReportTerminal(
  result: ScanResult,
  title = "StoreVet — App Store & Google Play Preflight",
): string {
  const blockers = result.findings.filter((f) => f.severity === "BLOCKER");
  const warnings = result.findings.filter((f) => f.severity === "WARNING");
  const passes = result.findings.filter((f) => f.severity === "PASS");

  const statusBadge =
    result.summary.blockers > 0
      ? `${ANSI.bgRed} FAIL ${ANSI.reset}`
      : result.summary.warnings > 0
        ? `${ANSI.bgYellow} WARN ${ANSI.reset}`
        : `${ANSI.bgGreen} READY ${ANSI.reset}`;

  const lines: string[] = [
    "",
    `${statusBadge} ${ANSI.bold}${title}${ANSI.reset}`,
    `${ANSI.dim}Platforms: ${result.detectedPlatforms.join(", ")} · ${result.scannedFiles} files (${result.durationMs}ms)${ANSI.reset}`,
    `${ANSI.red}${ANSI.bold}${result.summary.blockers} BLOCKER${ANSI.reset}  ${ANSI.yellow}${result.summary.warnings} WARNING${ANSI.reset}  ${ANSI.green}${result.summary.passes} PASS${ANSI.reset}${result.suppressedFindings ? `  ${ANSI.dim}${result.suppressedFindings} SUPPRESSED${ANSI.reset}` : ""}`,
    "",
  ];

  const renderIssue = (f: Finding) => {
    const badge =
      f.severity === "BLOCKER"
        ? `${ANSI.bgRed} BLOCKER ${ANSI.reset}`
        : `${ANSI.bgYellow} WARNING ${ANSI.reset}`;
    const loc = f.file
      ? f.line
        ? `${f.file}:${f.line}`
        : f.file
      : "project-wide";
    lines.push(`${badge} ${ANSI.bold}${f.id}${ANSI.reset} — ${f.title}`);
    lines.push(
      `  ${ANSI.dim}File:${ANSI.reset} ${ANSI.cyan}${loc}${ANSI.reset}  ${ANSI.dim}Guideline:${ANSI.reset} ${ANSI.yellow}${f.guideline}${ANSI.reset}`,
    );
    if (f.evidence) {
      lines.push(`  ${ANSI.dim}Evidence: ${f.evidence}${ANSI.reset}`);
    }
    const cleanFix = f.fix.replace(/```[a-z]*\n?/gi, "").trim();
    const fixLines = cleanFix.split("\n");
    lines.push(`  ${ANSI.green}Fix:${ANSI.reset} ${fixLines[0] ?? ""}`);
    for (const extra of fixLines.slice(1)) {
      lines.push(`       ${ANSI.dim}${extra}${ANSI.reset}`);
    }
    lines.push("");
  };

  for (const b of blockers) renderIssue(b);
  for (const w of warnings) renderIssue(w);

  if (passes.length > 0) {
    lines.push(
      `${ANSI.green}${ANSI.bold}✓ ${passes.length} checks passed${ANSI.reset}`,
    );
    for (const p of passes) {
      lines.push(`  ${ANSI.green}•${ANSI.reset} ${ANSI.dim}${p.id} — ${p.title}${ANSI.reset}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function formatReportSarif(result: ScanResult): string {
  const issues = result.findings.filter((f) => f.severity !== "PASS");

  const ruleMap = new Map<
    string,
    {
      id: string;
      name: string;
      shortDescription: { text: string };
      fullDescription: { text: string };
      help: { text: string };
      properties: { tags: string[] };
    }
  >();

  for (const f of issues) {
    if (!ruleMap.has(f.id)) {
      ruleMap.set(f.id, {
        id: f.id,
        name: f.id,
        shortDescription: { text: f.title },
        fullDescription: { text: f.message },
        help: { text: `${f.guideline}\n\nFix:\n${f.fix}` },
        properties: {
          tags: [f.platform, f.severity.toLowerCase(), f.guideline],
        },
      });
    }
  }

  const sarifResults = issues.map((f) => ({
    ruleId: f.id,
    level: f.severity === "BLOCKER" ? "error" : "warning",
    message: {
      text: `${f.title}: ${f.message} (${f.guideline})`,
    },
    locations: f.file
      ? [
          {
            physicalLocation: {
              artifactLocation: { uri: f.file },
              ...(f.line ? { region: { startLine: f.line } } : {}),
            },
          },
        ]
      : [],
  }));

  const sarif = {
    $schema:
      "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "storevet",
            version: "1.0.0",
            informationUri: "https://github.com/egg3552/StoreVet",
            rules: [...ruleMap.values()],
          },
        },
        results: sarifResults,
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}

export function formatReport(
  result: ScanResult,
  format: ReportFormat = "markdown",
  title?: string,
): string {
  if (format === "json") {
    return JSON.stringify(result, null, 2);
  }
  if (format === "sarif") {
    return formatReportSarif(result);
  }
  return formatReportMarkdown(result, title);
}
