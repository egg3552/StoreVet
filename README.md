# StoreVet

[![CI](https://github.com/egg3552/StoreVet/actions/workflows/storevet.yml/badge.svg)](https://github.com/egg3552/StoreVet/actions/workflows/storevet.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)
[![MCP Server](https://img.shields.io/badge/MCP-stdio-7aa2f7.svg)](#connect-the-local-mcp-server)

**Catch Apple App Store & Google Play rejection traps before you submit.**

![storevet demo](assets/demo.gif)

StoreVet is an open-source **CLI + local TypeScript MCP server + Agent Skill** that audits iOS (Swift, React Native, Flutter) and Android projects in milliseconds—100% locally, with zero API keys and zero network calls.

> Rendered from [`assets/demo.tape`](assets/demo.tape); re-render on demand via [`.github/workflows/demo.yml`](.github/workflows/demo.yml) (`charmbracelet/vhs-action`) or locally with `vhs assets/demo.tape`.

---

## Quickstart (Copy-Paste)

### Run Locally via CLI

```bash
# Auto-detect iOS, Android, React Native, or Flutter (exits 1 on BLOCKERs)
npx storevet .

# Target a single platform, emit JSON/SARIF, or suppress approved exceptions
npx storevet . --platform ios
npx storevet . --platform android
npx storevet . --json
npx storevet . --sarif > storevet.sarif
npx storevet . --ignore IOS-IAP-EXTERNAL-LINK,AND-MANIFEST-SENSITIVE-PERM
```

### Install the Agent Skill

```bash
npx skills add egg3552/StoreVet
```

> Gives your coding agent [`SKILL.md`](SKILL.md) plus the Apple & Google Play lookup tables in [`references/`](references/) so it runs the scanner, cross-checks subjective review risks (Apple 4.2, 4.8, 3.1.2, Play Data Safety), and applies fixes.

### Connect the Local MCP Server

Exposes `preflight_report`, `scan_ios`, and `scan_android` over `stdio`:

#### Antigravity (`~/.gemini/antigravity/mcp_config.json`)

```json
{
  "mcpServers": {
    "storevet": {
      "command": "npx",
      "args": ["-y", "storevet", "--mcp"]
    }
  }
}
```

#### Claude Code (CLI or `.mcp.json`)

```bash
claude mcp add storevet -- npx -y storevet --mcp
```

```json
{
  "mcpServers": {
    "storevet": {
      "command": "npx",
      "args": ["-y", "storevet", "--mcp"]
    }
  }
}
```

#### Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "storevet": {
      "command": "npx",
      "args": ["-y", "storevet", "--mcp"]
    }
  }
}
```

#### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.storevet]
command = "npx"
args = ["-y", "storevet", "--mcp"]
```

---

## GitHub Action (Fail PRs on `BLOCKER` Issues)

Drop this into `.github/workflows/storevet.yml` in any iOS, Android, React Native, or Flutter repo (see this repo's working workflow at [`.github/workflows/storevet.yml`](.github/workflows/storevet.yml)):

```yaml
name: StoreVet Preflight

on:
  pull_request:
  push:
    branches: [main]

jobs:
  storevet:
    name: App Store & Google Play Preflight
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22

      - name: Run StoreVet (fails PR on BLOCKERs)
        shell: bash
        run: |
          set -o pipefail
          npx -y storevet . | tee storevet-report.md

      - name: Publish report to Job Summary
        if: always() && hashFiles('storevet-report.md') != ''
        shell: bash
        run: cat storevet-report.md >> "$GITHUB_STEP_SUMMARY"
```

### Rule Suppressions (`.storevetrc.json`)

For legitimate exceptions (e.g., Reader apps exempt from Guideline 3.1.1, or navigation apps justified for `ACCESS_BACKGROUND_LOCATION`), add `.storevetrc.json` (or `storevet.config.json`) at your project root:

```json
{
  "ignore": [
    "IOS-IAP-EXTERNAL-LINK",
    "AND-MANIFEST-SENSITIVE-PERM"
  ],
  "ignorePaths": [
    "src/legacy/**"
  ]
}
```

Supports wildcard rule prefixes (e.g., `IOS-PLIST-*`) and CLI `--ignore RULE_ID`.

### GitHub Code Scanning (SARIF 2.1.0)

Emit inline PR diff annotations in GitHub's Security tab with `--sarif`:

```yaml
- run: npx -y storevet . --sarif --no-fail > storevet.sarif
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: storevet.sarif
```

---

## What It Checks

| Platform | Category | Checks Performed | Guideline / Policy |
| --- | --- | --- | --- |
| **iOS** | Usage Descriptions | Missing or vague `NS*UsageDescription` keys in `Info.plist` (or Expo `app.json`) when Camera, Microphone, Photo Library, Location, or ATT APIs appear in Swift, Obj-C, RN, or Flutter code. | Apple 5.1.1(i) / ITMS-90683 |
| **iOS** | Privacy Manifest | Missing or incomplete `PrivacyInfo.xcprivacy` (or empty reason arrays) when Required Reason APIs (`UserDefaults`, `fileTimestamp`, `systemBootTime`, `diskSpace`) are detected. | Apple Privacy Manifest / ITMS-91053 |
| **iOS** | Export Compliance | Missing `ITSAppUsesNonExemptEncryption` declaration in `Info.plist`. | Apple Export Compliance |
| **iOS** | App Transport Security | Global `NSAllowsArbitraryLoads = true` in `Info.plist` permitting insecure HTTP traffic. | Apple ATS / Security |
| **iOS** | Sign in with Apple | Third-party social login (Google, Facebook, GitHub) without Sign in with Apple (`ASAuthorizationAppleIDProvider`, `expo-apple-authentication`, `sign_in_with_apple`). | Apple 4.8 |
| **iOS** | Payments & IAP | StoreKit / RevenueCat / `react-native-iap` / `in_app_purchase` usage without a Restore Purchases handler; hardcoded Stripe/PayPal/Paddle/Gumroad external checkout links. | Apple 3.1.1 |
| **iOS** | Account Deletion | Auth/sign-up flows (`createUser`, `signUp`, Sign in with Apple) without an in-app account deletion endpoint or flow. | Apple 5.1.1(v) |
| **iOS / Shared** | Dev Artifacts | Hardcoded `localhost` / loopback URLs, test API keys (`pk_test_`, `sk_test_`, `rzp_test_`), and placeholder copy (`Lorem ipsum`, `TBD`, `Test Account`). | Apple 2.1 |
| **Android** | Manifest Security | `android:debuggable="true"`, `android:usesCleartextTraffic="true"`, and missing `android:exported` on `<activity>`, `<service>`, or `<receiver>` elements with `<intent-filter>`. | Google Play Security & Android 12+ |
| **Android** | Restricted Permissions | High-risk declarations (`READ_SMS`, `RECEIVE_SMS`, `SEND_SMS`, `READ_CALL_LOG`, `QUERY_ALL_PACKAGES`, `ACCESS_BACKGROUND_LOCATION`, `MANAGE_EXTERNAL_STORAGE`, `REQUEST_INSTALL_PACKAGES`). | Google Play Sensitive Permissions |
| **Android** | Gradle Config | Outdated `targetSdk` (< 35), missing `versionCode` / `versionName`, and disabled R8 minification (`minifyEnabled` / `isMinifyEnabled`) on `release` builds in Groovy & Kotlin DSL. | Google Play Target API (API 35+) & App Quality |
| **Cross-Platform** | Auto-Detection | Automatically detects Swift/Xcode, Android/Gradle, React Native/Expo, and Flutter projects and outputs a severity-ranked Markdown, JSON, SARIF, or colored terminal report. | `preflight_report` |

---

## MCP Tools Reference

| Tool | Arguments | Description |
| --- | --- | --- |
| `preflight_report` | `{ projectPath, format?: "markdown" \| "json" \| "sarif", ignore?: string[] }` | Auto-detects platforms, runs all applicable checks, respects `.storevetrc.json`, and returns a severity-ranked report. |
| `scan_ios` | `{ projectPath, format?: "markdown" \| "json" \| "sarif", ignore?: string[] }` | Runs all iOS App Store checks. |
| `scan_android` | `{ projectPath, format?: "markdown" \| "json" \| "sarif", ignore?: string[] }` | Runs all Android Google Play checks. |

---

## Sample Terminal Output

```markdown
$ npx storevet ./tests/fixtures/demo-app

# App Store & Google Play Preflight Report

| Field | Value |
| --- | --- |
| **Status** | **FAIL (Submission Blockers Found)** |
| **Project** | `/path/to/demo-app` |
| **Detected Platforms** | react-native, ios, android |
| **Files Scanned** | 5 (14ms) |
| **Summary** | 3 BLOCKER, 0 WARNING, 10 PASS |

## Blockers (3)

### [BLOCKER] `AND-GRADLE-TARGETSDK-OUTDATED` — Outdated targetSdk (34 < 35)
- **Platform:** ANDROID
- **Location:** `android/app/build.gradle.kts:10`
- **Guideline:** Google Play Target API Level Policy (API 35+)
- **Evidence:** `targetSdk = 34`
- **Fix:** Update targetSdk to 35 (and compileSdk to 35+) in android/app/build.gradle.kts:
  defaultConfig {
      targetSdk = 35
  }

### [BLOCKER] `IOS-IAP-RESTORE-MISSING` — In-App Purchase / StoreKit usage without Restore Purchases handler
- **Platform:** IOS
- **Location:** `src/App.tsx:2`
- **Guideline:** Apple App Store Review Guideline 3.1.1
- **Evidence:** `import * as RNIap from "react-native-iap";`
- **Fix:** Add a visible "Restore Purchases" button calling `AppStore.sync()` / `restorePurchases()`.

### [BLOCKER] `IOS-PLIST-CAMERA-MISSING` — Missing NSCameraUsageDescription for Camera API usage
- **Platform:** IOS
- **Location:** `src/App.tsx:1`
- **Guideline:** Apple App Store Review Guideline 5.1.1(i) / ITMS-90683
- **Evidence:** `import { CameraView } from "expo-camera";`
- **Fix:** Add NSCameraUsageDescription to ios/DemoApp/Info.plist:
  <key>NSCameraUsageDescription</key>
  <string>Allow access to your camera so you can capture photos to attach to your posts and profile.</string>
```

---

## Repository Layout

```text
.
├── .github/workflows/
│   ├── storevet.yml                # Working PR gate workflow (fails on BLOCKERs)
│   └── demo.yml                    # Auto-renders assets/demo.gif via charmbracelet/vhs-action
├── assets/
│   └── demo.tape                   # Charm VHS recording script
├── SKILL.md                        # Agent Skill instructions & subjective review workflow
├── references/
│   ├── apple-guidelines.md         # Apple App Store Review Guidelines lookup table
│   └── play-policies.md            # Google Play Store Policies lookup table
├── src/
│   ├── cli.ts                      # CLI entrypoint (`npx storevet .`)
│   ├── mcp.ts                      # Stdio MCP binary entrypoint
│   ├── server.ts                   # MCP server registering scan_ios, scan_android, preflight_report
│   ├── report.ts                   # Cross-platform aggregator + Markdown/JSON formatter
│   ├── scanners/                   # iOS, Android, and shared dev-artifact scanners
│   └── utils/                      # Fast file walker, comment stripping, plist parser, auto-detect
└── tests/
    ├── fixtures/                   # Broken, clean, RN, Flutter, and demo fixtures
    ├── ios.test.ts
    ├── android.test.ts
    └── report-and-mcp.test.ts
```

---

## Development

```bash
npm install
npm run build
npm test
```

## License

MIT

---

## Built & Maintained By

Built by [Matthew Alden](https://maportfolio.dev/) at [M.A. Studio](https://maportfolio.dev/) — UK custom web, iOS, and Android app development.

- [StoreVet Case Study](https://maportfolio.dev/work/storevet/)
- [Free Browser App Store & Google Play Rejection Risk Checker](https://maportfolio.dev/tools/app-store-rejection-checker/)
- [Interactive App Store & Google Play Launch Tracker](https://maportfolio.dev/tools/app-launch-checklist/)
