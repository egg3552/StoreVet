export type Severity = "BLOCKER" | "WARNING" | "PASS";

export type Platform = "ios" | "android" | "react-native" | "flutter" | "unknown";

export type FindingPlatform = "ios" | "android" | "shared";

export interface Finding {
  id: string;
  platform: FindingPlatform;
  severity: Severity;
  title: string;
  message: string;
  guideline: string;
  file?: string;
  line?: number;
  evidence?: string;
  fix: string;
}

export interface ScanSummary {
  blockers: number;
  warnings: number;
  passes: number;
  totalChecks: number;
}

export interface ScanOptions {
  ignore?: string[];
  ignorePaths?: string[];
  skipConfig?: boolean;
}

export interface ScanResult {
  projectPath: string;
  detectedPlatforms: Platform[];
  scannedFiles: number;
  durationMs: number;
  summary: ScanSummary;
  findings: Finding[];
  ignoredRules?: string[];
  suppressedFindings?: number;
}

export interface ScannedFile {
  absPath: string;
  relPath: string;
  ext: string;
  name: string;
  content: string;
}

export const SEVERITY_ORDER: Record<Severity, number> = {
  BLOCKER: 0,
  WARNING: 1,
  PASS: 2,
};

export function summarizeFindings(findings: Finding[]): ScanSummary {
  let blockers = 0;
  let warnings = 0;
  let passes = 0;
  for (const f of findings) {
    if (f.severity === "BLOCKER") blockers++;
    else if (f.severity === "WARNING") warnings++;
    else passes++;
  }
  return {
    blockers,
    warnings,
    passes,
    totalChecks: findings.length,
  };
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
    const idDiff = a.id.localeCompare(b.id);
    if (idDiff !== 0) return idDiff;
    const fileDiff = (a.file ?? "").localeCompare(b.file ?? "");
    if (fileDiff !== 0) return fileDiff;
    return (a.line ?? 0) - (b.line ?? 0);
  });
}
