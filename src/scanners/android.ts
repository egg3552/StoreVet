import path from "node:path";
import type { Finding, ScanOptions, ScannedFile, ScanResult } from "../types.js";
import { sortFindings, summarizeFindings } from "../types.js";
import { applySuppressions, resolveScanOptions } from "../utils/config.js";
import { detectProject } from "../utils/detect.js";
import {
  findLineNumber,
  getLineSnippet,
  isTestFile,
  loadTextFiles,
  stripCodeComments,
  stripXmlComments,
} from "../utils/fs.js";

const MIN_TARGET_SDK = 35;

interface SensitivePermissionRule {
  permission: string;
  policyNote: string;
}

const SENSITIVE_PERMISSIONS: SensitivePermissionRule[] = [
  {
    permission: "android.permission.READ_SMS",
    policyNote: "SMS/Call Log policy restricts READ_SMS to default SMS/handler apps only.",
  },
  {
    permission: "android.permission.RECEIVE_SMS",
    policyNote: "SMS/Call Log policy restricts RECEIVE_SMS; use the SMS Retriever API for OTPs instead.",
  },
  {
    permission: "android.permission.SEND_SMS",
    policyNote: "SMS/Call Log policy restricts SEND_SMS to core messaging apps with Play Console declaration.",
  },
  {
    permission: "android.permission.READ_CALL_LOG",
    policyNote: "Call Log permissions are heavily restricted and require Play Console approval.",
  },
  {
    permission: "android.permission.PROCESS_OUTGOING_CALLS",
    policyNote: "Call Log permissions are heavily restricted and deprecated on modern Android.",
  },
  {
    permission: "android.permission.QUERY_ALL_PACKAGES",
    policyNote: "Broad package visibility requires a Play Console declaration; prefer specific <queries> entries.",
  },
  {
    permission: "android.permission.ACCESS_BACKGROUND_LOCATION",
    policyNote: "Background location requires prominent in-app disclosure, video proof, and Play Console approval.",
  },
  {
    permission: "android.permission.MANAGE_EXTERNAL_STORAGE",
    policyNote: "All Files Access is restricted to file managers/backup apps; prefer Storage Access Framework (SAF).",
  },
  {
    permission: "android.permission.REQUEST_INSTALL_PACKAGES",
    policyNote: "App installation permission is restricted to browsers/app stores with Play Console review.",
  },
];

function findPrimaryAndroidManifest(files: ScannedFile[]): ScannedFile | undefined {
  const candidates = files.filter((f) => {
    if (f.name !== "AndroidManifest.xml") return false;
    if (isTestFile(f.relPath)) return false;
    const lower = f.relPath.toLowerCase();
    // Ignore debug, profile, test, and androidTest manifests
    if (/(?:^|\/)(?:debug|profile|test|androidtest)\//i.test(lower)) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) return undefined;

  // Prefer app/src/main/AndroidManifest.xml or src/main/AndroidManifest.xml
  candidates.sort((a, b) => {
    const aMain = a.relPath.includes("src/main/AndroidManifest.xml") ? 0 : 1;
    const bMain = b.relPath.includes("src/main/AndroidManifest.xml") ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return a.relPath.length - b.relPath.length;
  });

  return candidates[0];
}

function findAppBuildGradle(files: ScannedFile[]): ScannedFile | undefined {
  const candidates = files.filter(
    (f) =>
      (f.name === "build.gradle" || f.name === "build.gradle.kts") &&
      !isTestFile(f.relPath),
  );
  if (candidates.length === 0) return undefined;

  // Prefer the file that applies com.android.application or defines defaultConfig
  const appModule = candidates.find(
    (f) =>
      /com\.android\.application|alias\s*\([^)]*android\.application/i.test(
        f.content,
      ) || /\bdefaultConfig\s*\{/.test(f.content),
  );
  if (appModule) return appModule;

  // Fallback to app/build.gradle(.kts)
  return (
    candidates.find((f) => /(?:^|\/)app\/build\.gradle(?:\.kts)?$/i.test(f.relPath)) ??
    candidates[0]
  );
}

/**
 * Extract a balanced `{ ... }` block starting at the opening brace index.
 */
function extractBraceBlock(
  text: string,
  openBraceIndex: number,
): { body: string; start: number; end: number } | null {
  if (text[openBraceIndex] !== "{") return null;
  let depth = 0;
  for (let i = openBraceIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return {
          body: text.slice(openBraceIndex + 1, i),
          start: openBraceIndex,
          end: i,
        };
      }
    }
  }
  return null;
}

/**
 * Resolve simple gradle property/ext variable references (e.g., rootProject.ext.targetSdkVersion)
 */
function resolveNumericGradleVar(
  varExpr: string,
  files: ScannedFile[],
): number | null {
  const propName = varExpr.split(".").pop()?.trim();
  if (!propName) return null;

  for (const file of files) {
    if (
      file.name === "build.gradle" ||
      file.name === "build.gradle.kts" ||
      file.name === "gradle.properties" ||
      file.name === "libs.versions.toml"
    ) {
      const re = new RegExp(`\\b${propName}\\s*=\\s*["']?(\\d+)["']?`);
      const m = re.exec(file.content);
      if (m) return Number.parseInt(m[1]!, 10);
    }
  }
  return null;
}

function scanManifest(manifest: ScannedFile, findings: Finding[]): void {
  const clean = stripXmlComments(manifest.content);

  // 1. android:debuggable="true"
  const debuggableMatch = /android:debuggable\s*=\s*["']true["']/i.exec(clean);
  if (debuggableMatch) {
    const line = findLineNumber(clean, debuggableMatch.index);
    findings.push({
      id: "AND-MANIFEST-DEBUGGABLE",
      platform: "android",
      severity: "BLOCKER",
      title: 'android:debuggable="true" enabled in AndroidManifest.xml',
      message: `Release builds with android:debuggable="true" are rejected outright by Google Play Console.`,
      guideline: "Google Play Release Preparation / Security Policy",
      file: manifest.relPath,
      line,
      evidence: getLineSnippet(manifest.content, line),
      fix: `Remove android:debuggable="true" from ${manifest.relPath}. Let Gradle automatically set debuggable only for debug build types.`,
    });
  } else {
    findings.push({
      id: "AND-MANIFEST-DEBUGGABLE-PASS",
      platform: "android",
      severity: "PASS",
      title: "android:debuggable is not hardcoded to true",
      message: `Verified ${manifest.relPath} does not force android:debuggable="true".`,
      guideline: "Google Play Release Preparation / Security Policy",
      file: manifest.relPath,
      fix: "No action required.",
    });
  }

  // 2. android:usesCleartextTraffic="true"
  const cleartextMatch =
    /android:usesCleartextTraffic\s*=\s*["']true["']/i.exec(clean);
  if (cleartextMatch) {
    const line = findLineNumber(clean, cleartextMatch.index);
    findings.push({
      id: "AND-MANIFEST-CLEARTEXT",
      platform: "android",
      severity: "WARNING",
      title: 'android:usesCleartextTraffic="true" allows unencrypted HTTP traffic',
      message: `Enabling global cleartext traffic exposes user data over HTTP and triggers Play Protect / security review warnings.`,
      guideline: "Google Play Security / Network Security Configuration",
      file: manifest.relPath,
      line,
      evidence: getLineSnippet(manifest.content, line),
      fix: `Set android:usesCleartextTraffic="false" (or remove it, since Android 9+ defaults to false) and migrate endpoints to HTTPS.`,
    });
  } else {
    findings.push({
      id: "AND-MANIFEST-CLEARTEXT-PASS",
      platform: "android",
      severity: "PASS",
      title: "Cleartext HTTP traffic is not globally enabled",
      message: `Verified ${manifest.relPath} does not enable android:usesCleartextTraffic="true".`,
      guideline: "Google Play Security / Network Security Configuration",
      file: manifest.relPath,
      fix: "No action required.",
    });
  }

  // 3. Missing android:exported on components with <intent-filter>
  const componentRegex =
    /<(activity|activity-alias|service|receiver)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let cm: RegExpExecArray | null;
  let missingExportedCount = 0;

  while ((cm = componentRegex.exec(clean)) !== null) {
    const tag = cm[1]!;
    const attrs = cm[2]!;
    const body = cm[3]!;
    if (!/<intent-filter\b/i.test(body)) continue;
    if (/\bandroid:exported\s*=/i.test(attrs)) continue;

    missingExportedCount++;
    const line = findLineNumber(clean, cm.index);
    const nameMatch = /android:name\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const compName = nameMatch ? nameMatch[1]! : `<${tag}>`;
    const isLauncher = /android\.intent\.category\.LAUNCHER/i.test(body);
    const recommendedExported = isLauncher ? "true" : "false";

    findings.push({
      id: "AND-MANIFEST-EXPORTED-MISSING",
      platform: "android",
      severity: "BLOCKER",
      title: `Missing android:exported on <${tag}> (${compName}) with <intent-filter>`,
      message: `Android 12+ (API 31+) requires an explicit android:exported attribute on every <${tag}> declaring an <intent-filter>. Builds targeting API 31+ fail installation and Play upload without it.`,
      guideline: "Android 12+ Behavior Changes / Google Play Target API Policy",
      file: manifest.relPath,
      line,
      evidence: getLineSnippet(manifest.content, line),
      fix: `Add android:exported="${recommendedExported}" to <${tag} android:name="${compName}" ...> in ${manifest.relPath}.`,
    });
  }

  if (missingExportedCount === 0) {
    findings.push({
      id: "AND-MANIFEST-EXPORTED-PASS",
      platform: "android",
      severity: "PASS",
      title: "All manifest components with <intent-filter> declare android:exported",
      message: `Verified activities, services, and receivers in ${manifest.relPath}.`,
      guideline: "Android 12+ Behavior Changes / Google Play Target API Policy",
      file: manifest.relPath,
      fix: "No action required.",
    });
  }

  // 4. Excessive sensitive permissions
  let sensitiveCount = 0;
  for (const rule of SENSITIVE_PERMISSIONS) {
    const escaped = rule.permission.replace(/\./g, "\\.");
    const permRegex = new RegExp(
      `<uses-permission[^>]*android:name\\s*=\\s*["']${escaped}["'][^>]*>`,
      "gi",
    );
    let pm: RegExpExecArray | null;
    while ((pm = permRegex.exec(clean)) !== null) {
      sensitiveCount++;
      const line = findLineNumber(clean, pm.index);
      findings.push({
        id: "AND-MANIFEST-SENSITIVE-PERM",
        platform: "android",
        severity: "WARNING",
        title: `High-risk restricted permission declared: ${rule.permission}`,
        message: `${rule.policyNote} Unjustified declarations are a leading cause of Google Play rejection.`,
        guideline: "Google Play Permissions and APIs that Access Sensitive Information",
        file: manifest.relPath,
        line,
        evidence: getLineSnippet(manifest.content, line),
        fix: `Remove ${rule.permission} from ${manifest.relPath} if not essential to core app functionality, or prepare a Play Console Permissions Declaration Form and demo video.`,
      });
    }
  }

  if (sensitiveCount === 0) {
    findings.push({
      id: "AND-MANIFEST-SENSITIVE-PERM-PASS",
      platform: "android",
      severity: "PASS",
      title: "No high-risk restricted Android permissions declared",
      message: `No READ_SMS, QUERY_ALL_PACKAGES, ACCESS_BACKGROUND_LOCATION, or other restricted permissions found in ${manifest.relPath}.`,
      guideline: "Google Play Permissions and APIs that Access Sensitive Information",
      file: manifest.relPath,
      fix: "No action required.",
    });
  }
}

function scanGradle(
  gradle: ScannedFile,
  allFiles: ScannedFile[],
  findings: Finding[],
): void {
  const clean = stripCodeComments(gradle.content);

  // 1. targetSdk < 35
  const literalTargetRegex =
    /\b(?:targetSdk|targetSdkVersion)\s*(?:=|\s|\()\s*(\d+)\s*\)?/;
  const varTargetRegex =
    /\b(?:targetSdk|targetSdkVersion)\s*(?:=|\s|\()\s*([A-Za-z0-9_.]+)\s*\)?/;

  const literalMatch = literalTargetRegex.exec(clean);
  let targetSdk: number | null = null;
  let targetLine: number | undefined;
  let targetEvidence: string | undefined;

  if (literalMatch) {
    targetSdk = Number.parseInt(literalMatch[1]!, 10);
    targetLine = findLineNumber(clean, literalMatch.index);
    targetEvidence = getLineSnippet(gradle.content, targetLine);
  } else {
    const varMatch = varTargetRegex.exec(clean);
    if (varMatch) {
      targetLine = findLineNumber(clean, varMatch.index);
      targetEvidence = getLineSnippet(gradle.content, targetLine);
      targetSdk = resolveNumericGradleVar(varMatch[1]!, allFiles);
    }
  }

  if (targetSdk !== null && targetSdk < MIN_TARGET_SDK) {
    findings.push({
      id: "AND-GRADLE-TARGETSDK-OUTDATED",
      platform: "android",
      severity: "BLOCKER",
      title: `Outdated targetSdk (${targetSdk} < ${MIN_TARGET_SDK})`,
      message: `Google Play requires apps and updates to target Android 15 (API level ${MIN_TARGET_SDK}) or higher. Current targetSdk is ${targetSdk}.`,
      guideline: `Google Play Target API Level Policy (API ${MIN_TARGET_SDK}+)`,
      file: gradle.relPath,
      line: targetLine,
      evidence: targetEvidence,
      fix: `Update targetSdk to ${MIN_TARGET_SDK} (and compileSdk to ${MIN_TARGET_SDK}+) in ${gradle.relPath}:\n\`\`\`gradle\ndefaultConfig {\n    targetSdk = ${MIN_TARGET_SDK}\n}\n\`\`\``,
    });
  } else if (targetSdk === null) {
    findings.push({
      id: "AND-GRADLE-TARGETSDK-UNKNOWN",
      platform: "android",
      severity: "WARNING",
      title: "Unable to statically verify targetSdk value",
      message: `Could not resolve a numeric targetSdk in ${gradle.relPath}. Ensure targetSdk resolves to ${MIN_TARGET_SDK} or higher before uploading to Play Console.`,
      guideline: `Google Play Target API Level Policy (API ${MIN_TARGET_SDK}+)`,
      file: gradle.relPath,
      line: targetLine ?? 1,
      evidence: targetEvidence,
      fix: `Confirm targetSdk resolves to ${MIN_TARGET_SDK}+ in ${gradle.relPath} or gradle.properties.`,
    });
  } else {
    findings.push({
      id: "AND-GRADLE-TARGETSDK-PASS",
      platform: "android",
      severity: "PASS",
      title: `targetSdk (${targetSdk}) meets Google Play API ${MIN_TARGET_SDK}+ requirement`,
      message: `Verified targetSdk = ${targetSdk} in ${gradle.relPath}.`,
      guideline: `Google Play Target API Level Policy (API ${MIN_TARGET_SDK}+)`,
      file: gradle.relPath,
      line: targetLine,
      fix: "No action required.",
    });
  }

  // 2. Missing versionCode / versionName
  const hasVersionCode = /\bversionCode\s*(?:=|\s)\s*\S+/.test(clean);
  const hasVersionName = /\bversionName\s*(?:=|\s)\s*\S+/.test(clean);

  if (!hasVersionCode || !hasVersionName) {
    const missing: string[] = [];
    if (!hasVersionCode) missing.push("versionCode");
    if (!hasVersionName) missing.push("versionName");

    const defaultConfigIdx = clean.search(/\bdefaultConfig\s*\{/);
    const line =
      defaultConfigIdx >= 0 ? findLineNumber(clean, defaultConfigIdx) : 1;

    findings.push({
      id: "AND-GRADLE-VERSION-MISSING",
      platform: "android",
      severity: "BLOCKER",
      title: `Missing ${missing.join(" and ")} in ${gradle.name}`,
      message: `Google Play requires both versionCode (monotonically increasing integer) and versionName (user-facing version string) to upload an AAB/APK.`,
      guideline: "Google Play App Versioning Policy",
      file: gradle.relPath,
      line,
      evidence: getLineSnippet(gradle.content, line),
      fix: `Define both fields inside defaultConfig in ${gradle.relPath}:\n\`\`\`gradle\ndefaultConfig {\n    versionCode = 1\n    versionName = "1.0.0"\n}\n\`\`\``,
    });
  } else {
    findings.push({
      id: "AND-GRADLE-VERSION-PASS",
      platform: "android",
      severity: "PASS",
      title: "versionCode and versionName are configured",
      message: `Verified both versionCode and versionName exist in ${gradle.relPath}.`,
      guideline: "Google Play App Versioning Policy",
      file: gradle.relPath,
      fix: "No action required.",
    });
  }

  // 3. Minification disabled on release builds
  const releaseBlockMatch =
    /(?:\brelease\s*\{|(?:getByName|named|create)\s*\(\s*["']release["']\s*\)\s*\{)/.exec(
      clean,
    );

  if (!releaseBlockMatch) {
    findings.push({
      id: "AND-GRADLE-MINIFY-DISABLED",
      platform: "android",
      severity: "WARNING",
      title: "No release buildType with R8 minification enabled",
      message: `Could not find a release buildTypes block in ${gradle.relPath}. Shipping unminified release builds inflates AAB size and leaves code unobfuscated.`,
      guideline: "Google Play App Quality / R8 Shrinking & Obfuscation",
      file: gradle.relPath,
      line: 1,
      fix: `Add a release buildType with minification enabled in ${gradle.relPath}:\n\`\`\`gradle\nbuildTypes {\n    release {\n        isMinifyEnabled = true\n        isShrinkResources = true\n        proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")\n    }\n}\n\`\`\``,
    });
  } else {
    const openBraceIdx =
      releaseBlockMatch.index + releaseBlockMatch[0].lastIndexOf("{");
    const block = extractBraceBlock(clean, openBraceIdx);
    const body = block?.body ?? "";
    const disabledMatch = /\b(?:isMinifyEnabled|minifyEnabled)\s*=?\s*false\b/.exec(
      body,
    );
    const enabledMatch = /\b(?:isMinifyEnabled|minifyEnabled)\s*=?\s*true\b/.exec(
      body,
    );

    if (disabledMatch) {
      const line = findLineNumber(clean, openBraceIdx + 1 + disabledMatch.index);
      findings.push({
        id: "AND-GRADLE-MINIFY-DISABLED",
        platform: "android",
        severity: "WARNING",
        title: "Minification (R8/ProGuard) is disabled on release builds",
        message: `Release build explicitly disables minification in ${gradle.relPath}:${line}. Enable R8 shrinking to reduce app size and protect release bytecode.`,
        guideline: "Google Play App Quality / R8 Shrinking & Obfuscation",
        file: gradle.relPath,
        line,
        evidence: getLineSnippet(gradle.content, line),
        fix: `Enable minification in the release buildType of ${gradle.relPath}:\n\`\`\`gradle\nisMinifyEnabled = true // or: minifyEnabled true\nisShrinkResources = true\n\`\`\``,
      });
    } else if (!enabledMatch) {
      const line = findLineNumber(clean, releaseBlockMatch.index);
      findings.push({
        id: "AND-GRADLE-MINIFY-DISABLED",
        platform: "android",
        severity: "WARNING",
        title: "Minification (R8/ProGuard) not enabled in release buildType",
        message: `Release buildType in ${gradle.relPath}:${line} does not set minifyEnabled/isMinifyEnabled = true (defaults to false).`,
        guideline: "Google Play App Quality / R8 Shrinking & Obfuscation",
        file: gradle.relPath,
        line,
        evidence: getLineSnippet(gradle.content, line),
        fix: `Enable R8 minification in the release buildType of ${gradle.relPath}:\n\`\`\`gradle\nisMinifyEnabled = true // or: minifyEnabled true\nisShrinkResources = true\n\`\`\``,
      });
    } else {
      const line = findLineNumber(clean, openBraceIdx + 1 + enabledMatch.index);
      findings.push({
        id: "AND-GRADLE-MINIFY-PASS",
        platform: "android",
        severity: "PASS",
        title: "R8/ProGuard minification is enabled on release builds",
        message: `Verified release minification is enabled in ${gradle.relPath}:${line}.`,
        guideline: "Google Play App Quality / R8 Shrinking & Obfuscation",
        file: gradle.relPath,
        line,
        fix: "No action required.",
      });
    }
  }
}

export function scanAndroid(
  projectPath: string,
  preloadedFiles?: ScannedFile[],
  options?: ScanOptions,
): ScanResult {
  const start = Date.now();
  const root = path.resolve(projectPath);
  const files = preloadedFiles ?? loadTextFiles(root);
  const detection = detectProject(root, files);
  const resolvedOpts = resolveScanOptions(root, options);
  const findings: Finding[] = [];

  const manifest = findPrimaryAndroidManifest(files);
  if (manifest) {
    scanManifest(manifest, findings);
  } else {
    findings.push({
      id: "AND-MANIFEST-NOT-FOUND",
      platform: "android",
      severity: "WARNING",
      title: "AndroidManifest.xml not found",
      message: `No primary AndroidManifest.xml was found under ${root}. If this is a managed Expo project, run prebuild or verify app.json android permissions manually.`,
      guideline: "Google Play Release Preparation",
      fix: "Ensure android/app/src/main/AndroidManifest.xml exists before running Android manifest checks.",
    });
  }

  const gradle = findAppBuildGradle(files);
  if (gradle) {
    scanGradle(gradle, files, findings);
  } else {
    findings.push({
      id: "AND-GRADLE-NOT-FOUND",
      platform: "android",
      severity: "WARNING",
      title: "App-level build.gradle / build.gradle.kts not found",
      message: `No Android app Gradle build script was found under ${root}.`,
      guideline: "Google Play Release Preparation",
      fix: "Ensure android/app/build.gradle or android/app/build.gradle.kts exists before running Gradle checks.",
    });
  }

  const { findings: filtered, suppressedCount } = applySuppressions(
    findings,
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
