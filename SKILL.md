---
name: storevet
description: Audits iOS (Swift, React Native, Flutter) and Android mobile projects for Apple App Store and Google Play Store rejection traps before submission. Use when preparing an iOS or Android release, reviewing Info.plist, PrivacyInfo.xcprivacy, AndroidManifest.xml, build.gradle, StoreKit/IAP flows, or diagnosing App Review and Play Console rejections.
---

# StoreVet — App Store & Google Play Preflight Auditor

Use this skill to catch high-frequency Apple App Store and Google Play rejection traps before submitting a build. It combines deterministic local static scanning (via MCP tools or CLI fallback) with targeted subjective guideline review.

## Workflow

### Step 1: Run Automated Preflight Scan

Prefer the `storevet` MCP server tools if connected:

- **Full auto-detected audit:** call `preflight_report` with `{ "projectPath": "<repo-root>" }`.
- **iOS-only audit:** call `scan_ios` with `{ "projectPath": "<repo-root>" }`.
- **Android-only audit:** call `scan_android` with `{ "projectPath": "<repo-root>" }`.

Pass `"format": "json"` if you need structured findings for programmatic triage, or leave the default `"markdown"` for human-readable output.

**CLI Fallback** (if the MCP server is not configured):

```bash
npx storevet .
# Platform-specific or JSON output:
npx storevet . --platform ios
npx storevet . --platform android
npx storevet . --json
```

### Step 2: Load Platform Guideline References

Based on the detected platforms in Step 1, read the corresponding lookup table before interpreting warnings or performing manual checks:

- **iOS / React Native / Flutter:** read `references/apple-guidelines.md`
- **Android / React Native / Flutter:** read `references/play-policies.md`

### Step 3: Cross-Check Subjective Rejection Risks

Static scanners catch config, manifest, and API traps, but App Review and Play Review also reject on UX and policy substance. Inspect the relevant screens and flows in the codebase to verify:

#### Apple App Store Subjective Checks
1. **Guideline 2.1 (App Completeness):** Does login require credentials? Confirm a working demo account (username/password + 2FA bypass if needed) is documented for App Review Notes. Verify no dead buttons, broken links, or empty states.
2. **Guideline 3.1.1 & 3.1.2 (Subscriptions & IAP):** For auto-renewable subscriptions, confirm the paywall visibly displays billed price, billing period, auto-renewal disclosure, Terms of Use (EULA) link, and Privacy Policy link—plus a working **Restore Purchases** button.
3. **Guideline 4.2 (Minimum Functionality):** If the app wraps a web view (`WKWebView`, `WebView`, Capacitor/Cordova), verify it provides genuine native functionality beyond a repackaged mobile website.
4. **Guideline 4.8 (Sign in with Apple):** If third-party social login (Google, Facebook, GitHub, X) is offered as a primary sign-in option, confirm **Sign in with Apple** is also offered with equivalent prominence.
5. **Guideline 5.1.1(v) (Account Deletion):** Confirm the detected account deletion flow actually initiates permanent deletion (not merely logout or an instruction to email support) and revokes Sign in with Apple tokens if used.
6. **Guideline 5.1.2 (ATT Prompt Timing):** If `ATTrackingManager` is used, confirm the app does not gate functionality behind granting tracking permission and only accesses IDFA after authorization.

#### Google Play Subjective Checks
1. **Data Safety Form Alignment:** Verify all SDKs (analytics, crash reporting, ads, auth) match what will be declared in the Play Console Data Safety form, including encryption in transit and user data deletion URLs.
2. **Prominent Disclosure for Sensitive Permissions:** If location (especially background location), contacts, camera, or accessibility permissions are declared, confirm an in-app disclosure modal explains *what* data is collected and *why* before triggering the runtime permission dialog.
3. **Account Deletion Policy:** If users can create accounts in the app, confirm both an in-app deletion path and an external web deletion URL exist for the Play Console listing.
4. **Target Audience & Content Rating:** If the app targets children under 13, verify ad SDKs are Families Policy compliant and no behavioral tracking is enabled.

### Step 4: Output Actionable Fixes

Present findings ordered strictly by severity:

1. **BLOCKER** — Guaranteed or near-guaranteed binary rejection (ITMS errors, Play upload failures, hard guideline violations). Provide exact `file:line`, guideline reference, and a copy-paste code/XML/Gradle patch.
2. **WARNING** — High-risk policy traps, missing recommended config (`ITSAppUsesNonExemptEncryption`, R8 minification, sensitive permissions), or subjective guideline risks discovered in Step 3.
3. **PASS** — Briefly summarize verified checks so the developer knows what is already compliant.

Offer to apply the safe, deterministic config fixes directly (`Info.plist`, `PrivacyInfo.xcprivacy`, `AndroidManifest.xml`, `build.gradle`) after presenting the report.
