import fs from "node:fs";
import path from "node:path";
import type { Platform, ScannedFile } from "../types.js";
import { isTestFile } from "./fs.js";

export interface DetectionResult {
  platforms: Platform[];
  hasIos: boolean;
  hasAndroid: boolean;
  isReactNative: boolean;
  isFlutter: boolean;
}

export function detectProject(
  projectPath: string,
  files: ScannedFile[],
): DetectionResult {
  const root = path.resolve(projectPath);
  const platforms: Platform[] = [];

  let isReactNative = false;
  let isFlutter = false;
  let hasIos = false;
  let hasAndroid = false;

  // Check root package.json for React Native / Expo
  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (
        "react-native" in deps ||
        "expo" in deps ||
        "expo-modules-core" in deps
      ) {
        isReactNative = true;
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  // Check root pubspec.yaml for Flutter
  const pubspecPath = path.join(root, "pubspec.yaml");
  if (fs.existsSync(pubspecPath)) {
    try {
      const pubspec = fs.readFileSync(pubspecPath, "utf8");
      if (/^\s*flutter\s*:/m.test(pubspec) || /sdk\s*:\s*flutter/i.test(pubspec)) {
        isFlutter = true;
      }
    } catch {
      // Ignore
    }
  }

  // Check top-level directories for Xcode projects or platform folders
  try {
    const topEntries = fs.readdirSync(root, { withFileTypes: true });
    for (const entry of topEntries) {
      if (
        entry.name.endsWith(".xcodeproj") ||
        entry.name.endsWith(".xcworkspace") ||
        entry.name === "Podfile" ||
        entry.name === "ios"
      ) {
        hasIos = true;
      }
      if (entry.name === "android") {
        hasAndroid = true;
      }
    }
  } catch {
    // Ignore
  }

  // Check scanned files for iOS and Android markers (ignoring test/fixture trees)
  for (const file of files) {
    if (isTestFile(file.relPath)) continue;
    const lower = file.relPath.toLowerCase();
    if (
      file.name === "Info.plist" ||
      file.name === "PrivacyInfo.xcprivacy" ||
      file.name === "Podfile" ||
      file.ext === ".swift" ||
      file.ext === ".m" ||
      file.ext === ".mm" ||
      lower.startsWith("ios/")
    ) {
      hasIos = true;
    }

    if (
      file.name === "AndroidManifest.xml" ||
      file.name === "build.gradle" ||
      file.name === "build.gradle.kts" ||
      file.ext === ".kt" ||
      file.ext === ".java" ||
      lower.startsWith("android/")
    ) {
      hasAndroid = true;
    }

    if (file.name === "app.json" && file.relPath === "app.json") {
      try {
        const parsed = JSON.parse(file.content) as {
          expo?: { ios?: unknown; android?: unknown };
        };
        if (parsed.expo) {
          isReactNative = true;
          if (parsed.expo.ios) hasIos = true;
          if (parsed.expo.android) hasAndroid = true;
        }
      } catch {
        // Ignore
      }
    }
  }

  // Cross-platform frameworks imply iOS & Android targets if no native folder restricts them
  if ((isReactNative || isFlutter) && !hasIos && !hasAndroid) {
    hasIos = true;
    hasAndroid = true;
  }

  if (isReactNative) platforms.push("react-native");
  if (isFlutter) platforms.push("flutter");
  if (hasIos) platforms.push("ios");
  if (hasAndroid) platforms.push("android");
  if (platforms.length === 0) platforms.push("unknown");

  return {
    platforms,
    hasIos,
    hasAndroid,
    isReactNative,
    isFlutter,
  };
}
