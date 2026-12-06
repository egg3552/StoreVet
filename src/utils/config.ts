import fs from "node:fs";
import path from "node:path";
import type { Finding, ScanOptions } from "../types.js";

export interface StoreVetConfig {
  ignore?: string[];
  ignorePaths?: string[];
}

const CONFIG_FILENAMES = [".storevetrc.json", "storevet.config.json"];

export function loadStoreVetConfig(projectPath: string): StoreVetConfig {
  const root = path.resolve(projectPath);
  for (const name of CONFIG_FILENAMES) {
    const candidate = path.join(root, name);
    if (!fs.existsSync(candidate)) continue;
    let raw: string;
    try {
      raw = fs.readFileSync(candidate, "utf8");
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Invalid JSON in ${name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid ${name}: expected a JSON object.`);
    }
    const obj = parsed as Record<string, unknown>;
    const ignore = Array.isArray(obj.ignore)
      ? obj.ignore.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : undefined;
    const ignorePaths = Array.isArray(obj.ignorePaths)
      ? obj.ignorePaths.filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : undefined;
    return { ignore, ignorePaths };
  }
  return {};
}

export function resolveScanOptions(
  projectPath: string,
  opts?: ScanOptions,
): { ignore: string[]; ignorePaths: string[] } {
  const fileConfig = opts?.skipConfig ? {} : loadStoreVetConfig(projectPath);
  const ignoreSet = new Set<string>();
  const pathSet = new Set<string>();

  for (const r of fileConfig.ignore ?? []) ignoreSet.add(r.trim().toUpperCase());
  for (const r of opts?.ignore ?? []) ignoreSet.add(r.trim().toUpperCase());
  for (const p of fileConfig.ignorePaths ?? []) pathSet.add(p.trim());
  for (const p of opts?.ignorePaths ?? []) pathSet.add(p.trim());

  return {
    ignore: [...ignoreSet],
    ignorePaths: [...pathSet],
  };
}

function globToRegex(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  const escaped = normalized.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = escaped
    .replace(/\*\*/g, "__DOUBLE_STAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__DOUBLE_STAR__/g, ".*");
  return new RegExp(`^${regexStr}$`, "i");
}

function matchesRule(findingId: string, patterns: string[]): boolean {
  const upperId = findingId.toUpperCase();
  for (const pat of patterns) {
    if (pat.includes("*")) {
      const re = new RegExp(
        `^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
        "i",
      );
      if (re.test(upperId)) return true;
    } else if (upperId === pat) {
      return true;
    }
  }
  return false;
}

export function applySuppressions(
  findings: Finding[],
  ignoreRules: string[],
  ignorePaths: string[],
): { findings: Finding[]; suppressedCount: number } {
  if (ignoreRules.length === 0 && ignorePaths.length === 0) {
    return { findings, suppressedCount: 0 };
  }

  const pathRegexes = ignorePaths.map(globToRegex);
  const kept: Finding[] = [];
  let suppressedCount = 0;

  for (const f of findings) {
    const ruleSuppressed =
      f.severity !== "PASS" && matchesRule(f.id, ignoreRules);
    const pathSuppressed =
      f.severity !== "PASS" &&
      f.file !== undefined &&
      pathRegexes.some((re) => re.test(f.file!));

    if (ruleSuppressed || pathSuppressed) {
      suppressedCount++;
      continue;
    }
    kept.push(f);
  }

  return { findings: kept, suppressedCount };
}
