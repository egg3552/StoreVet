# Apple App Store Review Guidelines — Preflight Lookup Table

Concise mapping of the most frequent App Store rejections to exact code/config checks and fixes.

## Automated & Manual Check Matrix

| Guideline / Error | Rejection Trap | Exact Code / Config Check | Scanner Rule | Fix Pattern |
| --- | --- | --- | --- | --- |
| **2.1** (App Completeness) | Hardcoded `localhost` / loopback URLs, test API keys (`pk_test_`, `sk_test_`), or placeholder text (`Lorem ipsum`, `TBD`, `Test Account`). | Scan source/strings/config for `http://localhost`, `127.0.0.1`, `pk_test_`, `sk_test_`, `Lorem ipsum`, `TBD`, `Test Account`. | `DEV-LOCALHOST-001`, `DEV-TESTKEY-001`, `DEV-PLACEHOLDER-001` | Inject production HTTPS URLs and live keys via `.xcconfig` / Release env vars; replace placeholder UI copy; provide demo credentials in App Review Notes. |
| **2.3** (Accurate Metadata) | Screenshots show unshipped features, wrong device frames, or placeholder data; app name/subtitle stuffed with keywords. | Manual review of screenshots, release notes, and preview videos against current UI. | Manual (Step 3) | Capture fresh screenshots from the submitted build with realistic content. |
| **3.1.1** (In-App Purchase) | StoreKit / RevenueCat / IAP SDK used without a visible **Restore Purchases** action. | Detect `StoreKit`, `SKPaymentQueue`, `Product.products`, `Purchases.shared`, `react-native-iap`, `in_app_purchase`; verify `AppStore.sync()`, `restoreCompletedTransactions()`, or `restorePurchases()`. | `IOS-IAP-RESTORE-MISSING` | Add a visible "Restore Purchases" button wired to `AppStore.sync()` (StoreKit 2) or `restorePurchases()`. |
| **3.1.1** (External Payments) | Directing users to Stripe/PayPal/Paddle/Gumroad checkout links for digital goods/subscriptions without an approved entitlement. | Scan source for `checkout.stripe.com`, `buy.stripe.com`, `paypal.com/checkout`, `paddle.com`, `lemonsqueezy.com`, `gumroad.com`. | `IOS-IAP-EXTERNAL-LINK` | Route digital goods/subscriptions through Apple IAP (StoreKit) or use an approved Reader / External Link Account entitlement. |
| **3.1.2** (Subscriptions) | Paywall omits billing cadence, auto-renewal terms, Privacy Policy link, or Terms of Use (EULA) link. | Manual review of paywall screen and App Store Connect metadata. | Manual (Step 3) | Display localized price per period, renewal disclosure, and clickable Terms + Privacy links on the paywall. |
| **4.2** (Minimum Functionality) | App is a thin `WKWebView` wrapper around a mobile website with no native value. | Manual inspection of view hierarchy and native features. | Manual (Step 3) | Add native navigation, offline caching, push notifications, widgets, or native device capabilities. |
| **4.8** (Login Services) | Third-party social login (Google, Facebook, etc.) offered without **Sign in with Apple**. | Manual check of auth providers when social OAuth SDKs exist. | Manual (Step 3) | Add `ASAuthorizationAppleIDProvider` / Sign in with Apple alongside third-party login options. |
| **5.1.1(i)** / **ITMS-90683** | Missing or vague `NS*UsageDescription` in `Info.plist` when Camera, Mic, Photos, Location, or ATT APIs are present. | Detect `AVCaptureDevice`, `AVAudioRecorder`, `PHPhotoLibrary`, `CLLocationManager`, `ATTrackingManager` (plus RN/Flutter plugins); verify non-vague `NS*UsageDescription` in `Info.plist`. | `IOS-PLIST-*-MISSING`, `IOS-PLIST-*-VAGUE` | Add specific purpose strings describing the exact user-facing feature (e.g., "Allow camera access to scan receipts for expense tracking."). |
| **5.1.1(v)** (Account Deletion) | App allows creating an account (`signUp`, `createUser`, Sign in with Apple) with no in-app permanent deletion flow. | Detect account creation/registration flows; verify `deleteAccount` / `deleteUser` / deletion endpoint exists. | `IOS-ACCOUNT-DELETION-MISSING` | Add an in-app "Delete Account" flow in Settings that deletes user data via API and revokes active tokens. |
| **ITMS-91053** (Privacy Manifest) | Missing or incomplete `PrivacyInfo.xcprivacy` when Required Reason APIs (`UserDefaults`, `fileTimestamp`, `systemBootTime`, `diskSpace`) are used. | Detect Required Reason APIs; verify `PrivacyInfo.xcprivacy` includes matching `NSPrivacyAccessedAPICategory*` entries with non-empty `NSPrivacyAccessedAPITypeReasons`. | `IOS-PRIVACY-MISSING`, `IOS-PRIVACY-INCOMPLETE-*`, `IOS-PRIVACY-EMPTY-REASON-*` | Create/update `PrivacyInfo.xcprivacy` and include it in the main app target's Copy Bundle Resources phase. |
| **Export Compliance** | Missing `ITSAppUsesNonExemptEncryption` causes manual compliance prompts on every TestFlight/App Store upload. | Check `Info.plist` (or `app.json` `expo.ios.config.usesNonExemptEncryption`) for `ITSAppUsesNonExemptEncryption`. | `IOS-EXPORT-COMPLIANCE-MISSING` | Add `<key>ITSAppUsesNonExemptEncryption</key><false/>` if the app only uses standard OS HTTPS/TLS encryption. |

## Common Apple Required Reason API Codes

| API Category | Common Reason Code | Meaning |
| --- | --- | --- |
| `NSPrivacyAccessedAPICategoryUserDefaults` | `CA92.1` | Access info only from the same app. |
| `NSPrivacyAccessedAPICategoryFileTimestamp` | `C617.1` | Access timestamps of files inside the app container. |
| `NSPrivacyAccessedAPICategorySystemBootTime` | `35F9.1` | Measure elapsed time between events within the app. |
| `NSPrivacyAccessedAPICategoryDiskSpace` | `E174.1` | Check disk space before writing files. |
