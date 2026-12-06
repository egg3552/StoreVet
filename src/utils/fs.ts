import fs from "node:fs";
import path from "node:path";
import type { ScannedFile } from "../types.js";

export const IGNORED_DIRS = new Set([
  "node_modules",
  "Pods",
  "build",
  ".git",
  ".gradle",
  "DerivedData",
  ".dart_tool",
  ".expo",
  "dist",
  "dist-test",
  "coverage",
  ".next",
  ".cache",
  "Carthage",
  "vendor",
  ".idea",
  ".vscode",
  ".svn",
  ".build",
  "xcuserdata",
  ".cxx",
  "ephemeral",
]);

export const SOURCE_EXTENSIONS = new Set([
  ".swift",
  ".m",
  ".mm",
  ".h",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".dart",
  ".kt",
  ".kts",
  ".java",
]);

export const CONFIG_EXTENSIONS = new Set([
  ".plist",
  ".xcprivacy",
  ".xml",
  ".gradle",
  ".kts",
  ".json",
  ".yaml",
  ".yml",
  ".properties",
  ".strings",
  ".xcstrings",
  ".xcconfig",
  ".entitlements",
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

export function isTestFile(relPath: string): boolean {
  const normalized = relPath.toLowerCase();
  if (
    /(^|\/)(__tests__|__mocks__|tests?|androidtest|unittests?|uitests?|specs?|mocks?|fixtures?)(\/|$)/i.test(
      normalized,
    )
  ) {
    return true;
  }
  const base = path.posix.basename(relPath);
  if (/(\.|_)(test|spec|mock)\.[a-z0-9]+$/i.test(base)) {
    return true;
  }
  if (/(Tests?|UITests?|Specs?)\.(swift|m|mm|kt|java|dart)$/i.test(base)) {
    return true;
  }
  return false;
}

export function walkProjectFiles(projectPath: string): string[] {
  const root = path.resolve(projectPath);
  if (!fs.existsSync(root)) {
    throw new Error(`Project path does not exist: ${root}`);
  }
  const stat = fs.statSync(root);
  if (!stat.isDirectory()) {
    throw new Error(`Project path is not a directory: ${root}`);
  }

  const results: string[] = [];
  const stack: string[] = [root];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        // Skip Xcode bundle internals except top-level detection via separate check
        if (entry.name.endsWith(".xcassets") || entry.name.endsWith(".framework")) {
          continue;
        }
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }

  return results;
}

export function loadTextFiles(
  projectPath: string,
  allPaths?: string[],
): ScannedFile[] {
  const root = path.resolve(projectPath);
  const paths = allPaths ?? walkProjectFiles(root);
  const scanned: ScannedFile[] = [];

  for (const absPath of paths) {
    const ext = path.extname(absPath).toLowerCase();
    const name = path.basename(absPath);
    if (
      !SOURCE_EXTENSIONS.has(ext) &&
      !CONFIG_EXTENSIONS.has(ext) &&
      name !== "Podfile" &&
      name !== "Cartfile"
    ) {
      continue;
    }
    try {
      const st = fs.statSync(absPath);
      if (st.size > MAX_FILE_BYTES) continue;
      const content = fs.readFileSync(absPath, "utf8");
      scanned.push({
        absPath,
        relPath: toPosixPath(path.relative(root, absPath)),
        ext,
        name,
        content,
      });
    } catch {
      // Skip unreadable files
    }
  }

  return scanned;
}

export function findLineNumber(content: string, index: number): number {
  let line = 1;
  const limit = Math.min(index, content.length);
  for (let i = 0; i < limit; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function getLineSnippet(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  const raw = lines[lineNumber - 1] ?? "";
  const trimmed = raw.trim();
  return trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
}

/**
 * Strip XML comments while preserving line numbers (newlines kept intact).
 */
export function stripXmlComments(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->/g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
}

/**
 * Strip C-style / Swift / JS / Dart / Kotlin / Groovy comments while preserving
 * string literals and line numbers so URLs like http://localhost inside strings
 * are never mangled.
 */
export function stripCodeComments(code: string): string {
  const out: string[] = [];
  const len = code.length;
  let i = 0;

  while (i < len) {
    const ch = code[i]!;
    const next = code[i + 1];

    // String literals: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < len) {
        const c = code[i]!;
        out.push(c);
        if (c === "\\" && i + 1 < len) {
          i++;
          out.push(code[i]!);
          i++;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }

    // Single-line comment //
    if (ch === "/" && next === "/") {
      while (i < len && code[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < len) {
        if (code[i] === "*" && code[i + 1] === "/") {
          out.push(" ", " ");
          i += 2;
          break;
        }
        out.push(code[i] === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join("");
}

/**
 * Parse simple key/value string entries from an Apple XML Info.plist.
 * Returns a map of key -> { value, line }.
 */
export interface PlistEntry {
  key: string;
  type: "string" | "boolean" | "array" | "dict" | "integer" | "other";
  value: string;
  line: number;
}

export function parseSimplePlist(content: string): Map<string, PlistEntry> {
  const clean = stripXmlComments(content);
  const entries = new Map<string, PlistEntry>();

  const regex =
    /<key>\s*([^<]+?)\s*<\/key>\s*(?:<string>([\s\S]*?)<\/string>|<(true|false)\s*\/>|<integer>([\s\S]*?)<\/integer>|<(array|dict)[\s>])/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(clean)) !== null) {
    const key = match[1]!.trim();
    const line = findLineNumber(clean, match.index);
    if (match[2] !== undefined) {
      entries.set(key, { key, type: "string", value: match[2].trim(), line });
    } else if (match[3] !== undefined) {
      entries.set(key, {
        key,
        type: "boolean",
        value: match[3].toLowerCase(),
        line,
      });
    } else if (match[4] !== undefined) {
      entries.set(key, { key, type: "integer", value: match[4].trim(), line });
    } else if (match[5] !== undefined) {
      const tag = match[5].toLowerCase() as "array" | "dict";
      entries.set(key, { key, type: tag, value: tag, line });
    } else {
      entries.set(key, { key, type: "other", value: "", line });
    }
  }

  return entries;
}
