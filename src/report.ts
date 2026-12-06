import path from "node:path";
import type { Finding, ScanResult } from "./types.js";
import { sortFindings, summarizeFindings } from "./types.js";
import { detectProject } from "./utils/detect.js";
import { loadTextFiles } from "./utils/fs.js";
import { scanAndroid } from "./scanners/android.js";
import { scanIos } from "./scanners/ios.js";
import { scanDevArtifacts } from "./scanners/shared.js";

export type ReportFormat = "markdown" | "json";

export function preflightReport(projectPath: string): ScanResult {
  const start = Date.now();
  const root = path.resolve(projectPath);
  const files = loadTextFiles(root);
  const detection = detectProject(root, files);

  const combined: Finding[] = [];

  if (detection.hasIos) {
    const iosResult = scanIos(root, files);
    combined.push(...iosResult.findings);
  }

  if (detection.hasAndroid) {
    const androidResult = scanAndroid(root, files);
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

  const sorted = sortFindings(combined);
  return {
    projectPath: root,
    detectedPlatforms: detection.platforms,
    scannedFiles: files.length,
    durationMs: Date.now() - start,
    summary: summarizeFindings(sorted),
    findings: sorted,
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

  const sections: string[] = [
    `# ${title}`,
    "",
    `| Field | Value |`,
    `| --- | --- |`,
    `| **Status** | **${status}** |`,
    `| **Project** | \`${result.projectPath}\` |`,
    `| **Detected Platforms** | ${result.detectedPlatforms.join(", ")} |`,
    `| **Files Scanned** | ${result.scannedFiles} (${result.durationMs}ms) |`,
    `| **Summary** | ${result.summary.blockers} BLOCKER, ${result.summary.warnings} WARNING, ${result.summary.passes} PASS |`,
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

export function formatReport(
  result: ScanResult,
  format: ReportFormat = "markdown",
  title?: string,
): string {
  if (format === "json") {
    return JSON.stringify(result, null, 2);
  }
  return formatReportMarkdown(result, title);
}
