import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { scanIos } from "../src/scanners/ios.js";

const FIXTURES = path.resolve(process.cwd(), "tests", "fixtures");

describe("scan_ios", () => {
  it("flags every intentional App Store rejection trap in ios-broken", () => {
    const result = scanIos(path.join(FIXTURES, "ios-broken"));
    const byId = (id: string) => result.findings.filter((f) => f.id === id);

    // 1. Missing & vague NS*UsageDescription keys
    assert.equal(byId("IOS-PLIST-CAMERA-MISSING").length, 1);
    assert.equal(byId("IOS-PLIST-MICROPHONE-MISSING").length, 1);
    assert.equal(byId("IOS-PLIST-LOCATION-MISSING").length, 1);
    assert.equal(byId("IOS-PLIST-TRACKING-MISSING").length, 1);
    assert.equal(byId("IOS-PLIST-PHOTOS-VAGUE").length, 1);
    assert.equal(byId("IOS-PLIST-PHOTOS-VAGUE")[0]?.severity, "BLOCKER");

    // 2. Missing PrivacyInfo.xcprivacy with all 4 Required Reason APIs mentioned
    const privacy = byId("IOS-PRIVACY-MISSING");
    assert.equal(privacy.length, 1);
    assert.equal(privacy[0]?.severity, "BLOCKER");
    assert.match(privacy[0]!.message, /UserDefaults/);
    assert.match(privacy[0]!.message, /File Timestamp/);
    assert.match(privacy[0]!.message, /System Boot Time/);
    assert.match(privacy[0]!.message, /Disk Space/);

    // 3. Missing ITSAppUsesNonExemptEncryption
    assert.equal(byId("IOS-EXPORT-COMPLIANCE-MISSING").length, 1);
    assert.equal(byId("IOS-EXPORT-COMPLIANCE-MISSING")[0]?.severity, "WARNING");

    // 4. StoreKit without Restore Purchases + External Stripe link (3.1.1)
    assert.equal(byId("IOS-IAP-RESTORE-MISSING").length, 1);
    assert.equal(byId("IOS-IAP-RESTORE-MISSING")[0]?.severity, "BLOCKER");
    assert.equal(byId("IOS-IAP-EXTERNAL-LINK").length, 1);
    assert.match(byId("IOS-IAP-EXTERNAL-LINK")[0]!.guideline, /3\.1\.1/);

    // 5. Sign-up flow without account deletion (5.1.1(v))
    assert.equal(byId("IOS-ACCOUNT-DELETION-MISSING").length, 1);
    assert.match(byId("IOS-ACCOUNT-DELETION-MISSING")[0]!.guideline, /5\.1\.1\(v\)/);

    // 6. Third-party social login without Sign in with Apple (4.8)
    assert.equal(byId("IOS-AUTH-SIWA-MISSING").length, 1);
    assert.equal(byId("IOS-AUTH-SIWA-MISSING")[0]?.severity, "BLOCKER");
    assert.match(byId("IOS-AUTH-SIWA-MISSING")[0]!.guideline, /4\.8/);

    // 7. App Transport Security globally disabled (NSAllowsArbitraryLoads = true)
    assert.equal(byId("IOS-PLIST-ATS-ARBITRARY-LOADS").length, 1);
    assert.equal(byId("IOS-PLIST-ATS-ARBITRARY-LOADS")[0]?.severity, "WARNING");

    // 8. Localhost URL, test API key, and placeholder copy (2.1)
    const localhostHits = byId("DEV-LOCALHOST-001");
    assert.equal(localhostHits.length, 1, "Should flag AppFeatures.swift localhost and ignore Pods/");
    assert.equal(localhostHits[0]?.file, "MyApp/AppFeatures.swift");
    assert.equal(localhostHits[0]?.line, 9);

    const testKeyHits = byId("DEV-TESTKEY-001");
    assert.equal(testKeyHits.length, 1, "Should flag pk_test_ in AppFeatures.swift and ignore Pods/");
    assert.equal(testKeyHits[0]?.file, "MyApp/AppFeatures.swift");

    const placeholderHits = byId("DEV-PLACEHOLDER-001");
    assert.equal(placeholderHits.length, 3, "Should detect Lorem ipsum, TBD, and Test Account");

    // Confirm Pods/ was ignored
    assert.ok(
      result.findings.every((f) => !(f.file ?? "").startsWith("Pods/")),
      "Pods directory must be ignored",
    );

    assert.ok(result.summary.blockers >= 10);
    assert.ok(result.summary.warnings >= 4);
  });

  it("detects incomplete PrivacyInfo.xcprivacy (missing category + empty reasons)", () => {
    const result = scanIos(path.join(FIXTURES, "ios-incomplete-privacy"));
    const ids = result.findings.map((f) => f.id);

    assert.ok(ids.includes("IOS-PRIVACY-EMPTY-REASON-USERDEFAULTS"));
    assert.ok(ids.includes("IOS-PRIVACY-INCOMPLETE-SYSTEMBOOTTIME"));
    assert.ok(ids.includes("IOS-EXPORT-COMPLIANCE-PASS"));
    assert.equal(result.summary.blockers, 2);
  });

  it("passes cleanly with zero blockers and zero warnings on ios-clean", () => {
    const result = scanIos(path.join(FIXTURES, "ios-clean"));

    assert.equal(result.summary.blockers, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.summary.warnings, 0, JSON.stringify(result.findings, null, 2));
    assert.ok(result.summary.passes >= 6);

    const ids = new Set(result.findings.map((f) => f.id));
    assert.ok(ids.has("IOS-PLIST-USAGE-PASS"));
    assert.ok(ids.has("IOS-PRIVACY-PASS"));
    assert.ok(ids.has("IOS-EXPORT-COMPLIANCE-PASS"));
    assert.ok(ids.has("IOS-IAP-RESTORE-PASS"));
    assert.ok(ids.has("IOS-IAP-EXTERNAL-PASS"));
    assert.ok(ids.has("IOS-ACCOUNT-DELETION-PASS"));
    assert.ok(ids.has("IOS-AUTH-SIWA-PASS"));
    assert.ok(ids.has("IOS-PLIST-ATS-PASS"));
    assert.ok(ids.has("DEV-CLEAN-001"));
  });
});
