import type { Finding, FindingPlatform, ScannedFile } from "../types.js";
import {
  findLineNumber,
  getLineSnippet,
  isTestFile,
  SOURCE_EXTENSIONS,
  stripCodeComments,
  stripXmlComments,
} from "../utils/fs.js";

const LOCALHOST_REGEX =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2)(?::\d+)?(?:\/[^\s"'`]*)?/gi;

const TEST_KEY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Stripe publishable test key", regex: /\bpk_test_[A-Za-z0-9]{8,}\b/g },
  { label: "Stripe secret test key", regex: /\bsk_test_[A-Za-z0-9]{8,}\b/g },
  { label: "Stripe restricted test key", regex: /\brk_test_[A-Za-z0-9]{8,}\b/g },
  { label: "Razorpay test key", regex: /\brzp_test_[A-Za-z0-9]{8,}\b/g },
  {
    label: "Hardcoded placeholder API key",
    regex: /\b(?:TEST_API_KEY|YOUR_API_KEY(?:_HERE)?|REPLACE_ME_API_KEY|DUMMY_API_KEY)\b/g,
  },
];

const PLACEHOLDER_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Lorem ipsum placeholder", regex: /\blorem\s+ipsum\b/gi },
  { label: "TBD placeholder", regex: /["'`>]\s*TBD\s*["'`<]/g },
  { label: "Test Account placeholder", regex: /\bTest\s+Account\b/gi },
  { label: "Coming Soon placeholder", regex: /["'`>]\s*Coming\s+Soon(?:\.{3})?\s*["'`<]/gi },
];

const DEV_SCAN_CONFIG_NAMES = new Set([
  "Info.plist",
  "app.json",
  "strings.xml",
  "Localizable.strings",
  "config.json",
  "env.json",
]);

function isDevArtifactCandidate(file: ScannedFile): boolean {
  if (isTestFile(file.relPath)) return false;
  if (SOURCE_EXTENSIONS.has(file.ext)) return true;
  if (DEV_SCAN_CONFIG_NAMES.has(file.name)) return true;
  if (file.ext === ".strings" || file.ext === ".xcconfig") return true;
  return false;
}

function stripForScan(file: ScannedFile): string {
  if (file.ext === ".xml" || file.ext === ".plist") {
    return stripXmlComments(file.content);
  }
  if (SOURCE_EXTENSIONS.has(file.ext)) {
    return stripCodeComments(file.content);
  }
  return file.content;
}

export function scanDevArtifacts(
  files: ScannedFile[],
  platform: FindingPlatform,
  guidelineRef: string,
): Finding[] {
  const findings: Finding[] = [];
  let localhostCount = 0;
  let testKeyCount = 0;
  let placeholderCount = 0;

  for (const file of files) {
    if (!isDevArtifactCandidate(file)) continue;
    const cleaned = stripForScan(file);

    // 1. Localhost URLs
    LOCALHOST_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LOCALHOST_REGEX.exec(cleaned)) !== null) {
      // Skip XML namespace declarations like xmlns:android="http://..."
      const line = findLineNumber(cleaned, m.index);
      const snippet = getLineSnippet(file.content, line);
      localhostCount++;
      findings.push({
        id: "DEV-LOCALHOST-001",
        platform,
        severity: "BLOCKER",
        title: "Hardcoded localhost/loopback URL in app code",
        message: `Found development loopback URL (${m[0]}) in production code. App Review runs on real devices where localhost is unreachable and fails review.`,
        guideline: guidelineRef,
        file: file.relPath,
        line,
        evidence: snippet,
        fix: `Replace "${m[0]}" with a production HTTPS endpoint injected via build configuration / environment variables (e.g., https://api.yourdomain.com).`,
      });
    }

    // 2. Test / sandbox API keys
    for (const pattern of TEST_KEY_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let km: RegExpExecArray | null;
      while ((km = pattern.regex.exec(cleaned)) !== null) {
        const line = findLineNumber(cleaned, km.index);
        const snippet = getLineSnippet(file.content, line);
        testKeyCount++;
        findings.push({
          id: "DEV-TESTKEY-001",
          platform,
          severity: "BLOCKER",
          title: `${pattern.label} detected in app code`,
          message: `Found hardcoded test/placeholder credential (${km[0].slice(0, 14)}...) in production code. Shipping test keys breaks live payments/APIs or fails review.`,
          guideline: guidelineRef,
          file: file.relPath,
          line,
          evidence: snippet,
          fix: `Move credentials to environment-specific build configs (.xcconfig / Gradle buildConfigField / secrets) and use production keys for Release builds.`,
        });
      }
    }

    // 3. Placeholder UI text
    for (const pattern of PLACEHOLDER_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let pm: RegExpExecArray | null;
      while ((pm = pattern.regex.exec(cleaned)) !== null) {
        const line = findLineNumber(cleaned, pm.index);
        const snippet = getLineSnippet(file.content, line);
        placeholderCount++;
        findings.push({
          id: "DEV-PLACEHOLDER-001",
          platform,
          severity: "WARNING",
          title: `${pattern.label} text found`,
          message: `Found placeholder text (${pm[0].trim()}) in app source/strings. App Store and Play reviewers reject apps that appear unfinished.`,
          guideline: guidelineRef,
          file: file.relPath,
          line,
          evidence: snippet,
          fix: `Replace placeholder copy with final production text before submitting for review.`,
        });
      }
    }
  }

  if (localhostCount === 0 && testKeyCount === 0 && placeholderCount === 0) {
    findings.push({
      id: "DEV-CLEAN-001",
      platform,
      severity: "PASS",
      title: "No hardcoded localhost URLs, test API keys, or placeholder copy found",
      message: "Scanned production source and config files with zero development artifacts detected.",
      guideline: guidelineRef,
      fix: "No action required.",
    });
  }

  return findings;
}
