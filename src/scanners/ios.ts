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
  parseSimplePlist,
  SOURCE_EXTENSIONS,
  stripCodeComments,
  stripXmlComments,
  type PlistEntry,
} from "../utils/fs.js";
import { scanDevArtifacts } from "./shared.js";

interface UsageRule {
  id: string;
  capability: string;
  plistKey: string;
  fallbackKeys?: string[];
  patterns: RegExp[];
  exampleFix: string;
}

const USAGE_RULES: UsageRule[] = [
  {
    id: "IOS-PLIST-CAMERA",
    capability: "Camera",
    plistKey: "NSCameraUsageDescription",
    patterns: [
      /\bAVCaptureDevice\b/,
      /\bAVCaptureSession\b/,
      /\bUIImagePickerController(?:\.SourceType)?\.camera\b/,
      /sourceType\s*=\s*\.camera\b/,
      /\breact-native-(?:vision-)?camera\b/,
      /\bexpo-camera\b/,
      /\blaunchCamera(?:Async)?\b/,
      /\bCameraController\b/,
      /\bavailableCameras\s*\(/,
    ],
    exampleFix: `<key>NSCameraUsageDescription</key>\n<string>Allow access to your camera so you can capture photos to attach to your posts and profile.</string>`,
  },
  {
    id: "IOS-PLIST-MICROPHONE",
    capability: "Microphone",
    plistKey: "NSMicrophoneUsageDescription",
    patterns: [
      /\bAVAudioRecorder\b/,
      /\bSFSpeechRecognizer\b/,
      /\brequestRecordPermission\b/,
      /AVAudioSession[\s\S]{0,120}\.(?:record|playAndRecord)\b/,
      /\breact-native-audio-recorder\b/,
      /\bAudio\.requestPermissionsAsync\b/,
      /\bflutter_sound\b/,
      /\bAudioRecorder\b/,
    ],
    exampleFix: `<key>NSMicrophoneUsageDescription</key>\n<string>Allow access to your microphone so you can record voice notes and audio messages.</string>`,
  },
  {
    id: "IOS-PLIST-PHOTOS",
    capability: "Photo Library",
    plistKey: "NSPhotoLibraryUsageDescription",
    fallbackKeys: ["NSPhotoLibraryAddUsageDescription"],
    patterns: [
      /\bPHPhotoLibrary\b/,
      /\bPHPickerViewController\b/,
      /\bUIImagePickerController\b/,
      /\bexpo-image-picker\b/,
      /\breact-native-image-picker\b/,
      /\bCameraRoll\b/,
      /\blaunchImageLibrary(?:Async)?\b/,
      /\bImagePicker\s*\(\)/,
      /\bphoto_manager\b/,
    ],
    exampleFix: `<key>NSPhotoLibraryUsageDescription</key>\n<string>Allow access to your photo library so you can select existing images to upload to your profile.</string>`,
  },
  {
    id: "IOS-PLIST-LOCATION",
    capability: "Location",
    plistKey: "NSLocationWhenInUseUsageDescription",
    fallbackKeys: ["NSLocationAlwaysAndWhenInUseUsageDescription"],
    patterns: [
      /\bCLLocationManager\b/,
      /\brequestWhenInUseAuthorization\b/,
      /\brequestAlwaysAuthorization\b/,
      /\bexpo-location\b/,
      /\breact-native-geolocation\b/,
      /@react-native-community\/geolocation/,
      /\bGeolocator\b/,
      /\bLocationPermission\b/,
    ],
    exampleFix: `<key>NSLocationWhenInUseUsageDescription</key>\n<string>Allow access to your location while using the app to show nearby stores and accurate delivery times.</string>`,
  },
  {
    id: "IOS-PLIST-TRACKING",
    capability: "App Tracking Transparency (ATT)",
    plistKey: "NSUserTrackingUsageDescription",
    patterns: [
      /\bATTrackingManager\b/,
      /\bASIdentifierManager\b/,
      /\bAppTrackingTransparency\b/,
      /\brequestTrackingAuthorization\b/,
      /\bexpo-tracking-transparency\b/,
      /\breact-native-tracking-transparency\b/,
      /\bapp_tracking_transparency\b/,
      /\bAppTrackingTransparency\.requestTrackingAuthorization\b/,
    ],
    exampleFix: `<key>NSUserTrackingUsageDescription</key>\n<string>This identifier will be used to measure ad campaign performance and deliver more relevant content.</string>`,
  },
];

interface RequiredReasonRule {
  id: string;
  apiName: string;
  categoryKey: string;
  recommendedReason: string;
  patterns: RegExp[];
}

const REQUIRED_REASON_RULES: RequiredReasonRule[] = [
  {
    id: "UserDefaults",
    apiName: "UserDefaults",
    categoryKey: "NSPrivacyAccessedAPICategoryUserDefaults",
    recommendedReason: "CA92.1",
    patterns: [
      /\bUserDefaults\b/,
      /\bNSUserDefaults\b/,
      /\bAsyncStorage\b/,
      /@react-native-async-storage\/async-storage/,
      /\bSharedPreferences\b/,
      /\bshared_preferences\b/,
    ],
  },
  {
    id: "fileTimestamp",
    apiName: "File Timestamp APIs",
    categoryKey: "NSPrivacyAccessedAPICategoryFileTimestamp",
    recommendedReason: "C617.1",
    patterns: [
      /\bcontentModificationDateKey\b/,
      /\bcreationDateKey\b/,
      /\bNSFileCreationDate\b/,
      /\bNSFileModificationDate\b/,
      /attributesOfItem\s*\([\s\S]{0,80}(?:creationDate|modificationDate)/,
      /\bFileAttributeKey\.(?:creationDate|modificationDate)\b/,
      /\b(?:l?stat|fstat|getattrlist)\s*\(/,
    ],
  },
  {
    id: "systemBootTime",
    apiName: "System Boot Time APIs",
    categoryKey: "NSPrivacyAccessedAPICategorySystemBootTime",
    recommendedReason: "35F9.1",
    patterns: [
      /\bsystemUptime\b/,
      /\bmach_absolute_time\s*\(/,
      /\bCACurrentMediaTime\s*\(/,
    ],
  },
  {
    id: "diskSpace",
    apiName: "Disk Space APIs",
    categoryKey: "NSPrivacyAccessedAPICategoryDiskSpace",
    recommendedReason: "E174.1",
    patterns: [
      /\bvolumeAvailableCapacityKey\b/,
      /\bvolumeAvailableCapacityForImportantUsageKey\b/,
      /\bvolumeAvailableCapacityForOpportunisticUsageKey\b/,
      /\bvolumeTotalCapacityKey\b/,
      /\bsystemFreeSize\b/,
      /\bsystemSize\b/,
      /\bstatfs\s*\(/,
      /\bstatvfs\s*\(/,
    ],
  },
];

const IAP_DETECTION_PATTERNS: RegExp[] = [
  /\bimport\s+StoreKit\b/,
  /\bSKPaymentQueue\b/,
  /\bSKProductsRequest\b/,
  /\bProduct\.products\s*\(/,
  /\bTransaction\.updates\b/,
  /\bPurchases\.shared\b/,
  /\breact-native-iap\b/,
  /\breact-native-purchases\b/,
  /\bin_app_purchase\b/,
  /\bpurchases_flutter\b/,
  /\bInAppPurchase\.instance\b/,
];

const RESTORE_PURCHASES_PATTERNS: RegExp[] = [
  /\brestoreCompletedTransactions\b/,
  /\bAppStore\.sync\s*\(/,
  /\brestorePurchases\b/i,
  /\brestore_purchases\b/i,
  /\brestoreTransactions\b/i,
  /Restore\s+Purchases/i,
];

const EXTERNAL_PAYMENT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Stripe Checkout link", regex: /https?:\/\/(?:checkout|buy)\.stripe\.com[^\s"'`]*/gi },
  { label: "PayPal Checkout link", regex: /https?:\/\/(?:www\.)?paypal\.(?:com\/checkout|me)[^\s"'`]*/gi },
  { label: "Paddle Checkout link", regex: /https?:\/\/(?:checkout|buy)\.paddle\.com[^\s"'`]*/gi },
  { label: "Lemon Squeezy Checkout link", regex: /https?:\/\/[a-z0-9-]+\.lemonsqueezy\.com\/checkout[^\s"'`]*/gi },
  { label: "Gumroad Checkout link", regex: /https?:\/\/(?:www\.)?gumroad\.com\/l\/[^\s"'`]*/gi },
  { label: "Patreon/BuyMeACoffee external payment link", regex: /https?:\/\/(?:www\.)?(?:patreon\.com|buymeacoffee\.com)\/[^\s"'`]*/gi },
];

const SIGNUP_FLOW_PATTERNS: RegExp[] = [
  /\bcreateUserWithEmailAndPassword\b/,
  /\bAuth\.auth\(\)\.createUser\b/,
  /\bsupabase\.auth\.signUp\b/,
  /\bASAuthorizationAppleIDProvider\b/,
  /\bsignInWithApple\b/i,
  /\b(?:signUp|registerAccount|createAccount)\s*\(/,
  /\b(?:SignUpView|SignUpScreen|RegisterScreen|CreateAccountView)\b/,
  /["'`]\/(?:api\/)?(?:v\d+\/)?(?:auth\/)?(?:signup|sign-up|register)["'`]/i,
];

const ACCOUNT_DELETION_PATTERNS: RegExp[] = [
  /\bdeleteAccount\b/i,
  /\bdeleteUser\b/i,
  /\bdelete_account\b/i,
  /\bdelete-account\b/i,
  /\bremoveAccount\b/i,
  /\bdeactivateAccount\b/i,
  /Delete\s+(?:My\s+)?Account/i,
  /\/(?:account|user|users\/me)\/delete\b/i,
  /\bcurrentUser\??\.delete\s*\(/,
  /\buser\??\.delete\s*\(/,
];

const SOCIAL_LOGIN_PATTERNS: RegExp[] = [
  /\bGIDSignIn\b/,
  /\bGoogleSignIn\b/,
  /@react-native-google-signin\/google-signin/,
  /\bgoogle_sign_in\b/,
  /\bFBSDKLoginKit\b/,
  /\breact-native-fbsdk(?:-next)?\b/,
  /\bflutter_facebook_auth\b/,
  /\bexpo-auth-session\/providers\/(?:google|facebook)\b/,
  /\bOAuthProvider\s*\(\s*["'](?:google\.com|facebook\.com|github\.com)["']\s*\)/,
  /\bsignInWith(?:Google|Facebook)\s*\(/i,
];

const SIGN_IN_WITH_APPLE_PATTERNS: RegExp[] = [
  /\bASAuthorizationAppleIDProvider\b/,
  /\bSignInWithAppleButton\b/,
  /\bexpo-apple-authentication\b/,
  /@invertase\/react-native-apple-authentication/,
  /\bsign_in_with_apple\b/,
  /\bsignInWithApple\b/i,
  /\bOAuthProvider\s*\(\s*["']apple\.com["']\s*\)/,
];

const VAGUE_USAGE_PATTERNS: RegExp[] = [
  /^(?:todo|tbd|placeholder|test|testing|temp|xxx|n\/a|none|description|lorem\s+ipsum)$/i,
  /^(?:needs?|requires?|uses?|for|allow|access)?\s*(?:the\s+)?(?:camera|microphone|mic|photos?|photo\s+library|location|tracking)\s*(?:access|permission|usage)?\.?$/i,
  /^we\s+(?:need|use)\s+(?:your\s+)?(?:camera|microphone|photos?|location|tracking)\.?$/i,
];

function isVagueUsageDescription(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 15) return true;
  if (/\b(?:todo|tbd|placeholder|lorem\s+ipsum|replace\s+me)\b/i.test(trimmed)) {
    return true;
  }
  return VAGUE_USAGE_PATTERNS.some((re) => re.test(trimmed));
}

function findPrimaryInfoPlist(files: ScannedFile[]): ScannedFile | undefined {
  const candidates = files.filter(
    (f) =>
      f.name === "Info.plist" &&
      !isTestFile(f.relPath) &&
      !/(?:^|\/)(?:Tests|UITests|UnitTests|.*Tests)\//i.test(f.relPath) &&
      !f.relPath.includes(".xcodeproj/"),
  );
  if (candidates.length === 0) return undefined;
  // Prefer shortest path or path inside ios/<App>/Info.plist
  candidates.sort((a, b) => a.relPath.length - b.relPath.length);
  return candidates[0];
}

function getExpoInfoPlistEntries(files: ScannedFile[]): {
  file: string;
  infoPlist: Record<string, unknown>;
  usesNonExemptEncryption?: boolean;
} | null {
  const appJson = files.find((f) => f.relPath === "app.json");
  if (!appJson) return null;
  try {
    const parsed = JSON.parse(appJson.content) as {
      expo?: {
        ios?: {
          infoPlist?: Record<string, unknown>;
          config?: { usesNonExemptEncryption?: boolean };
        };
      };
    };
    if (!parsed.expo?.ios) return null;
    return {
      file: appJson.relPath,
      infoPlist: parsed.expo.ios.infoPlist ?? {},
      usesNonExemptEncryption: parsed.expo.ios.config?.usesNonExemptEncryption,
    };
  } catch {
    return null;
  }
}

interface PrivacyCategoryDeclaration {
  category: string;
  reasons: string[];
  line: number;
}

function parsePrivacyManifest(content: string): PrivacyCategoryDeclaration[] {
  const clean = stripXmlComments(content);
  const declarations: PrivacyCategoryDeclaration[] = [];

  // Match each <dict>...</dict> block that contains NSPrivacyAccessedAPIType
  const dictRegex = /<dict>([\s\S]*?)<\/dict>/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dictRegex.exec(clean)) !== null) {
    const body = dm[1]!;
    const typeMatch =
      /<key>\s*NSPrivacyAccessedAPIType\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/i.exec(
        body,
      );
    if (!typeMatch) continue;

    const category = typeMatch[1]!.trim();
    const reasons: string[] = [];
    const reasonsArrayMatch =
      /<key>\s*NSPrivacyAccessedAPITypeReasons\s*<\/key>\s*<array>([\s\S]*?)<\/array>/i.exec(
        body,
      );
    if (reasonsArrayMatch) {
      const strRegex = /<string>\s*([^<]+?)\s*<\/string>/gi;
      let sm: RegExpExecArray | null;
      while ((sm = strRegex.exec(reasonsArrayMatch[1]!)) !== null) {
        const reason = sm[1]!.trim();
        if (reason.length > 0) reasons.push(reason);
      }
    }

    declarations.push({
      category,
      reasons,
      line: findLineNumber(clean, dm.index),
    });
  }

  return declarations;
}

function getIosRelevantSourceFiles(files: ScannedFile[]): ScannedFile[] {
  return files.filter((f) => {
    if (isTestFile(f.relPath)) return false;
    if (!SOURCE_EXTENSIONS.has(f.ext)) return false;
    // Exclude Android-only native sources when scanning iOS
    const lower = f.relPath.toLowerCase();
    if (f.ext === ".kt" || f.ext === ".java" || f.ext === ".kts") return false;
    if (lower.startsWith("android/")) return false;
    return true;
  });
}

interface ApiHit {
  file: string;
  line: number;
  evidence: string;
}

function findFirstMatch(
  files: Array<{ file: ScannedFile; cleaned: string }>,
  patterns: RegExp[],
): ApiHit | null {
  for (const { file, cleaned } of files) {
    for (const pattern of patterns) {
      const m = pattern.exec(cleaned);
      if (m) {
        const line = findLineNumber(cleaned, m.index);
        return {
          file: file.relPath,
          line,
          evidence: getLineSnippet(file.content, line),
        };
      }
    }
  }
  return null;
}

export function scanIos(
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

  const sourceFiles = getIosRelevantSourceFiles(files).map((file) => ({
    file,
    cleaned: stripCodeComments(file.content),
  }));

  const infoPlistFile = findPrimaryInfoPlist(files);
  const plistEntries: Map<string, PlistEntry> = infoPlistFile
    ? parseSimplePlist(infoPlistFile.content)
    : new Map();
  const expoConfig = !infoPlistFile ? getExpoInfoPlistEntries(files) : null;
  const plistLocationLabel =
    infoPlistFile?.relPath ?? expoConfig?.file ?? "Info.plist";

  // Helper to lookup an Info.plist key (from Info.plist or Expo app.json fallback)
  const getPlistValue = (
    key: string,
  ): { exists: boolean; value: string; line?: number; file: string } => {
    if (infoPlistFile) {
      const entry = plistEntries.get(key);
      if (entry) {
        return {
          exists: true,
          value: entry.value,
          line: entry.line,
          file: infoPlistFile.relPath,
        };
      }
      return { exists: false, value: "", file: infoPlistFile.relPath };
    }
    if (expoConfig && key in expoConfig.infoPlist) {
      const raw = expoConfig.infoPlist[key];
      return {
        exists: true,
        value: typeof raw === "string" ? raw : String(raw ?? ""),
        file: expoConfig.file,
      };
    }
    return { exists: false, value: "", file: plistLocationLabel };
  };

  // ---------------------------------------------------------------------------
  // 1. Usage Descriptions in Info.plist (Guideline 5.1.1(i))
  // ---------------------------------------------------------------------------
  let detectedUsageApis = 0;
  let usageIssues = 0;

  for (const rule of USAGE_RULES) {
    const hit = findFirstMatch(sourceFiles, rule.patterns);
    if (!hit) continue;
    detectedUsageApis++;

    const primary = getPlistValue(rule.plistKey);
    const fallbackFound = (rule.fallbackKeys ?? [])
      .map((k) => ({ key: k, result: getPlistValue(k) }))
      .find((x) => x.result.exists);

    const activeKey = primary.exists
      ? rule.plistKey
      : fallbackFound?.key ?? rule.plistKey;
    const active = primary.exists ? primary : fallbackFound?.result ?? primary;

    if (!active.exists) {
      usageIssues++;
      findings.push({
        id: `${rule.id}-MISSING`,
        platform: "ios",
        severity: "BLOCKER",
        title: `Missing ${rule.plistKey} for ${rule.capability} API usage`,
        message: `${rule.capability} API detected in ${hit.file}:${hit.line}, but ${rule.plistKey} is missing from ${plistLocationLabel}. iOS will crash at runtime and App Store Connect will reject the binary (ITMS-90683).`,
        guideline: "Apple App Store Review Guideline 5.1.1(i) / ITMS-90683",
        file: hit.file,
        line: hit.line,
        evidence: hit.evidence,
        fix: `Add ${rule.plistKey} to ${plistLocationLabel}:\n\`\`\`xml\n${rule.exampleFix}\n\`\`\``,
      });
    } else if (isVagueUsageDescription(active.value)) {
      usageIssues++;
      findings.push({
        id: `${rule.id}-VAGUE`,
        platform: "ios",
        severity: "BLOCKER",
        title: `Vague or empty ${activeKey} purpose string`,
        message: `${activeKey} in ${active.file} is "${active.value || "(empty)"}", which is too generic or short. Apple rejects purpose strings that do not explain the specific user-facing feature.`,
        guideline: "Apple App Store Review Guideline 5.1.1(i)",
        file: active.file,
        line: active.line,
        evidence: `<key>${activeKey}</key><string>${active.value}</string>`,
        fix: `Replace with a clear, specific explanation in ${active.file}:\n\`\`\`xml\n${rule.exampleFix}\n\`\`\``,
      });
    }
  }

  if (usageIssues === 0) {
    findings.push({
      id: "IOS-PLIST-USAGE-PASS",
      platform: "ios",
      severity: "PASS",
      title:
        detectedUsageApis > 0
          ? `All ${detectedUsageApis} detected permission APIs have descriptive Info.plist usage strings`
          : "No restricted iOS permission APIs missing Info.plist usage descriptions",
      message:
        detectedUsageApis > 0
          ? `Verified clear NS*UsageDescription entries in ${plistLocationLabel}.`
          : "No camera, microphone, photos, location, or tracking APIs detected without descriptions.",
      guideline: "Apple App Store Review Guideline 5.1.1(i)",
      file: infoPlistFile?.relPath,
      fix: "No action required.",
    });
  }

  // ---------------------------------------------------------------------------
  // 2. PrivacyInfo.xcprivacy for Required Reason APIs (ITMS-91053)
  // ---------------------------------------------------------------------------
  const detectedReasons: Array<{ rule: RequiredReasonRule; hit: ApiHit }> = [];
  for (const rule of REQUIRED_REASON_RULES) {
    const hit = findFirstMatch(sourceFiles, rule.patterns);
    if (hit) detectedReasons.push({ rule, hit });
  }

  const privacyFile = files.find(
    (f) => f.name === "PrivacyInfo.xcprivacy" && !isTestFile(f.relPath),
  );

  if (detectedReasons.length > 0 && !privacyFile) {
    const categoriesXml = detectedReasons
      .map(
        ({ rule }) => `    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>${rule.categoryKey}</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
        <string>${rule.recommendedReason}</string>
      </array>
    </dict>`,
      )
      .join("\n");

    const firstHit = detectedReasons[0]!.hit;
    findings.push({
      id: "IOS-PRIVACY-MISSING",
      platform: "ios",
      severity: "BLOCKER",
      title: "Missing PrivacyInfo.xcprivacy for Required Reason APIs",
      message: `Detected ${detectedReasons.length} Apple Required Reason API categor${detectedReasons.length === 1 ? "y" : "ies"} (${detectedReasons.map((d) => d.rule.apiName).join(", ")}), but no PrivacyInfo.xcprivacy manifest exists. App Store Connect rejects builds with ITMS-91053.`,
      guideline: "Apple Privacy Manifest Requirement / ITMS-91053",
      file: firstHit.file,
      line: firstHit.line,
      evidence: firstHit.evidence,
      fix: `Create PrivacyInfo.xcprivacy and add it to your app target:\n\`\`\`xml\n<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>NSPrivacyAccessedAPITypes</key>\n  <array>\n${categoriesXml}\n  </array>\n</dict>\n</plist>\n\`\`\``,
    });
  } else if (detectedReasons.length > 0 && privacyFile) {
    const declarations = parsePrivacyManifest(privacyFile.content);
    const byCategory = new Map(declarations.map((d) => [d.category, d]));
    let privacyIssues = 0;

    for (const { rule, hit } of detectedReasons) {
      const decl = byCategory.get(rule.categoryKey);
      if (!decl) {
        privacyIssues++;
        findings.push({
          id: `IOS-PRIVACY-INCOMPLETE-${rule.id.toUpperCase()}`,
          platform: "ios",
          severity: "BLOCKER",
          title: `PrivacyInfo.xcprivacy missing ${rule.categoryKey}`,
          message: `${rule.apiName} usage detected in ${hit.file}:${hit.line}, but ${privacyFile.relPath} does not declare ${rule.categoryKey}.`,
          guideline: "Apple Privacy Manifest Requirement / ITMS-91053",
          file: privacyFile.relPath,
          line: 1,
          evidence: `${hit.file}:${hit.line} -> ${hit.evidence}`,
          fix: `Add ${rule.categoryKey} to NSPrivacyAccessedAPITypes in ${privacyFile.relPath}:\n\`\`\`xml\n<dict>\n  <key>NSPrivacyAccessedAPIType</key>\n  <string>${rule.categoryKey}</string>\n  <key>NSPrivacyAccessedAPITypeReasons</key>\n  <array>\n    <string>${rule.recommendedReason}</string>\n  </array>\n</dict>\n\`\`\``,
        });
      } else if (decl.reasons.length === 0) {
        privacyIssues++;
        findings.push({
          id: `IOS-PRIVACY-EMPTY-REASON-${rule.id.toUpperCase()}`,
          platform: "ios",
          severity: "BLOCKER",
          title: `PrivacyInfo.xcprivacy has empty reasons for ${rule.categoryKey}`,
          message: `${rule.categoryKey} is listed in ${privacyFile.relPath}:${decl.line} without any approved reason codes in NSPrivacyAccessedAPITypeReasons.`,
          guideline: "Apple Privacy Manifest Requirement / ITMS-91053",
          file: privacyFile.relPath,
          line: decl.line,
          evidence: `<string>${rule.categoryKey}</string>`,
          fix: `Add an approved reason code (e.g., ${rule.recommendedReason}) to NSPrivacyAccessedAPITypeReasons:\n\`\`\`xml\n<key>NSPrivacyAccessedAPITypeReasons</key>\n<array>\n  <string>${rule.recommendedReason}</string>\n</array>\n\`\`\``,
        });
      }
    }

    if (privacyIssues === 0) {
      findings.push({
        id: "IOS-PRIVACY-PASS",
        platform: "ios",
        severity: "PASS",
        title: "PrivacyInfo.xcprivacy declares all detected Required Reason APIs",
        message: `Verified ${detectedReasons.length} Required Reason API categor${detectedReasons.length === 1 ? "y" : "ies"} with reason codes in ${privacyFile.relPath}.`,
        guideline: "Apple Privacy Manifest Requirement / ITMS-91053",
        file: privacyFile.relPath,
        fix: "No action required.",
      });
    }
  } else {
    findings.push({
      id: "IOS-PRIVACY-PASS",
      platform: "ios",
      severity: "PASS",
      title: "No undeclared Required Reason APIs detected",
      message: "No UserDefaults, fileTimestamp, systemBootTime, or diskSpace Required Reason APIs detected in app source.",
      guideline: "Apple Privacy Manifest Requirement / ITMS-91053",
      fix: "No action required.",
    });
  }

  // ---------------------------------------------------------------------------
  // 3. ITSAppUsesNonExemptEncryption key in Info.plist
  // ---------------------------------------------------------------------------
  const exportCompliance = getPlistValue("ITSAppUsesNonExemptEncryption");
  const hasExpoExportFlag =
    expoConfig !== null && expoConfig.usesNonExemptEncryption !== undefined;

  if (!exportCompliance.exists && !hasExpoExportFlag) {
    findings.push({
      id: "IOS-EXPORT-COMPLIANCE-MISSING",
      platform: "ios",
      severity: "WARNING",
      title: "Missing ITSAppUsesNonExemptEncryption key in Info.plist",
      message: `ITSAppUsesNonExemptEncryption is not set in ${plistLocationLabel}. Every TestFlight and App Store build will pause for manual export compliance questions in App Store Connect.`,
      guideline: "Apple Export Compliance Documentation",
      file: infoPlistFile?.relPath ?? expoConfig?.file,
      line: infoPlistFile ? 1 : undefined,
      fix: `If your app only uses standard OS HTTPS/TLS encryption, add to ${plistLocationLabel}:\n\`\`\`xml\n<key>ITSAppUsesNonExemptEncryption</key>\n<false/>\n\`\`\``,
    });
  } else {
    findings.push({
      id: "IOS-EXPORT-COMPLIANCE-PASS",
      platform: "ios",
      severity: "PASS",
      title: "ITSAppUsesNonExemptEncryption is configured",
      message: `Export compliance declaration found in ${plistLocationLabel}.`,
      guideline: "Apple Export Compliance Documentation",
      file: exportCompliance.file,
      line: exportCompliance.line,
      fix: "No action required.",
    });
  }

  // ---------------------------------------------------------------------------
  // 4. StoreKit / IAP Restore Purchases & External Payment Links (Guideline 3.1.1)
  // ---------------------------------------------------------------------------
  const iapHit = findFirstMatch(sourceFiles, IAP_DETECTION_PATTERNS);
  if (iapHit) {
    const restoreHit = findFirstMatch(sourceFiles, RESTORE_PURCHASES_PATTERNS);
    if (!restoreHit) {
      findings.push({
        id: "IOS-IAP-RESTORE-MISSING",
        platform: "ios",
        severity: "BLOCKER",
        title: "In-App Purchase / StoreKit usage without Restore Purchases handler",
        message: `IAP/StoreKit API detected in ${iapHit.file}:${iapHit.line}, but no Restore Purchases handler (AppStore.sync(), restoreCompletedTransactions(), restorePurchases()) was found. Apple rejects non-consumable and subscription apps without a visible Restore Purchases option.`,
        guideline: "Apple App Store Review Guideline 3.1.1",
        file: iapHit.file,
        line: iapHit.line,
        evidence: iapHit.evidence,
        fix: `Add a visible "Restore Purchases" button calling StoreKit 2 \`try await AppStore.sync()\`, StoreKit 1 \`SKPaymentQueue.default().restoreCompletedTransactions()\`, or your IAP SDK's \`restorePurchases()\` method.`,
      });
    } else {
      findings.push({
        id: "IOS-IAP-RESTORE-PASS",
        platform: "ios",
        severity: "PASS",
        title: "Restore Purchases handler found for IAP/StoreKit",
        message: `Found restore flow in ${restoreHit.file}:${restoreHit.line}.`,
        guideline: "Apple App Store Review Guideline 3.1.1",
        file: restoreHit.file,
        line: restoreHit.line,
        fix: "No action required.",
      });
    }
  }

  let externalPaymentFound = false;
  for (const { file, cleaned } of sourceFiles) {
    for (const pattern of EXTERNAL_PAYMENT_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let pm: RegExpExecArray | null;
      while ((pm = pattern.regex.exec(cleaned)) !== null) {
        externalPaymentFound = true;
        const line = findLineNumber(cleaned, pm.index);
        findings.push({
          id: "IOS-IAP-EXTERNAL-LINK",
          platform: "ios",
          severity: "BLOCKER",
          title: `External payment link (${pattern.label}) detected`,
          message: `Found external payment URL (${pm[0]}) in ${file.relPath}:${line}. Directing users to external payment systems for digital goods or subscriptions triggers rejection under Guideline 3.1.1 unless covered by an approved Apple entitlement.`,
          guideline: "Apple App Store Review Guideline 3.1.1",
          file: file.relPath,
          line,
          evidence: getLineSnippet(file.content, line),
          fix: `Use Apple In-App Purchase (StoreKit) for digital goods/subscriptions, or ensure your app qualifies for and declares the External Link Account / Reader App entitlement.`,
        });
      }
    }
  }
  if (!externalPaymentFound) {
    findings.push({
      id: "IOS-IAP-EXTERNAL-PASS",
      platform: "ios",
      severity: "PASS",
      title: "No unauthorized external payment checkout links detected",
      message: "No hardcoded Stripe/PayPal/Paddle/Gumroad checkout links found in iOS app code.",
      guideline: "Apple App Store Review Guideline 3.1.1",
      fix: "No action required.",
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Auth / Sign-Up Flow without Account Deletion (Guideline 5.1.1(v))
  // ---------------------------------------------------------------------------
  const signupHit = findFirstMatch(sourceFiles, SIGNUP_FLOW_PATTERNS);
  if (signupHit) {
    const deletionHit = findFirstMatch(sourceFiles, ACCOUNT_DELETION_PATTERNS);
    if (!deletionHit) {
      findings.push({
        id: "IOS-ACCOUNT-DELETION-MISSING",
        platform: "ios",
        severity: "BLOCKER",
        title: "Account creation/sign-up detected without in-app account deletion",
        message: `Account registration flow detected in ${signupHit.file}:${signupHit.line}, but no account deletion endpoint or UI flow was found. Any app supporting account creation must allow users to permanently delete their account inside the app.`,
        guideline: "Apple App Store Review Guideline 5.1.1(v)",
        file: signupHit.file,
        line: signupHit.line,
        evidence: signupHit.evidence,
        fix: `Add an in-app "Delete Account" flow in Settings that calls your backend deletion endpoint (e.g., DELETE /api/account) and revokes active sessions/tokens (including Sign in with Apple token revocation if applicable).`,
      });
    } else {
      findings.push({
        id: "IOS-ACCOUNT-DELETION-PASS",
        platform: "ios",
        severity: "PASS",
        title: "In-app account deletion flow found alongside sign-up",
        message: `Account deletion flow detected in ${deletionHit.file}:${deletionHit.line}.`,
        guideline: "Apple App Store Review Guideline 5.1.1(v)",
        file: deletionHit.file,
        line: deletionHit.line,
        fix: "No action required.",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Third-Party Social Login without Sign in with Apple (Guideline 4.8)
  // ---------------------------------------------------------------------------
  const socialHit = findFirstMatch(sourceFiles, SOCIAL_LOGIN_PATTERNS);
  if (socialHit) {
    const appleAuthHit = findFirstMatch(
      sourceFiles,
      SIGN_IN_WITH_APPLE_PATTERNS,
    );
    if (!appleAuthHit) {
      findings.push({
        id: "IOS-AUTH-SIWA-MISSING",
        platform: "ios",
        severity: "BLOCKER",
        title: "Third-party social login detected without Sign in with Apple",
        message: `Third-party social login detected in ${socialHit.file}:${socialHit.line}, but no Sign in with Apple implementation was found. Apps offering Google, Facebook, or other third-party sign-in must also offer Sign in with Apple as an equivalent option.`,
        guideline: "Apple App Store Review Guideline 4.8 (Login Services)",
        file: socialHit.file,
        line: socialHit.line,
        evidence: socialHit.evidence,
        fix: `Add Sign in with Apple (ASAuthorizationAppleIDProvider on Swift, expo-apple-authentication / @invertase/react-native-apple-authentication on RN, or sign_in_with_apple on Flutter) alongside your social login buttons.`,
      });
    } else {
      findings.push({
        id: "IOS-AUTH-SIWA-PASS",
        platform: "ios",
        severity: "PASS",
        title: "Sign in with Apple present alongside third-party social login",
        message: `Detected Sign in with Apple in ${appleAuthHit.file}:${appleAuthHit.line}.`,
        guideline: "Apple App Store Review Guideline 4.8 (Login Services)",
        file: appleAuthHit.file,
        line: appleAuthHit.line,
        fix: "No action required.",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. App Transport Security: NSAllowsArbitraryLoads = true
  // ---------------------------------------------------------------------------
  const atsEntry = getPlistValue("NSAllowsArbitraryLoads");
  const expoAts =
    expoConfig &&
    typeof expoConfig.infoPlist.NSAppTransportSecurity === "object" &&
    expoConfig.infoPlist.NSAppTransportSecurity !== null
      ? (expoConfig.infoPlist.NSAppTransportSecurity as Record<string, unknown>)
          .NSAllowsArbitraryLoads === true
      : false;

  if (
    (atsEntry.exists && atsEntry.value.toLowerCase() === "true") ||
    expoAts
  ) {
    findings.push({
      id: "IOS-PLIST-ATS-ARBITRARY-LOADS",
      platform: "ios",
      severity: "WARNING",
      title: "App Transport Security disabled globally (NSAllowsArbitraryLoads = true)",
      message: `NSAllowsArbitraryLoads is set to true in ${atsEntry.file}. Disabling ATS globally permits insecure HTTP connections and requires justification during App Review.`,
      guideline: "Apple App Transport Security / Security Policy",
      file: atsEntry.file,
      line: atsEntry.line,
      evidence: "<key>NSAllowsArbitraryLoads</key><true/>",
      fix: `Remove NSAllowsArbitraryLoads (or set to <false/>) and use HTTPS. If a legacy domain requires HTTP, scope an exception under NSExceptionDomains:\n\`\`\`xml\n<key>NSAppTransportSecurity</key>\n<dict>\n  <key>NSAllowsArbitraryLoads</key>\n  <false/>\n</dict>\n\`\`\``,
    });
  } else if (infoPlistFile || expoConfig) {
    findings.push({
      id: "IOS-PLIST-ATS-PASS",
      platform: "ios",
      severity: "PASS",
      title: "App Transport Security is not globally disabled",
      message: `Verified ${plistLocationLabel} does not set NSAllowsArbitraryLoads to true.`,
      guideline: "Apple App Transport Security / Security Policy",
      file: infoPlistFile?.relPath ?? expoConfig?.file,
      fix: "No action required.",
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Hardcoded localhost, test API keys, placeholder text (Guideline 2.1)
  // ---------------------------------------------------------------------------
  const iosDevFiles = files.filter((f) => {
    const lower = f.relPath.toLowerCase();
    return !lower.startsWith("android/") && f.ext !== ".kt" && f.ext !== ".java";
  });
  findings.push(
    ...scanDevArtifacts(
      iosDevFiles,
      "ios",
      "Apple App Store Review Guideline 2.1 (App Completeness)",
    ),
  );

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
