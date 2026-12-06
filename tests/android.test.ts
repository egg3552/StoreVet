import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { scanAndroid } from "../src/scanners/android.js";

const FIXTURES = path.resolve(process.cwd(), "tests", "fixtures");

describe("scan_android", () => {
  it("flags every intentional Google Play rejection trap in android-broken", () => {
    const result = scanAndroid(path.join(FIXTURES, "android-broken"));
    const byId = (id: string) => result.findings.filter((f) => f.id === id);

    // 1. android:debuggable="true"
    assert.equal(byId("AND-MANIFEST-DEBUGGABLE").length, 1);
    assert.equal(byId("AND-MANIFEST-DEBUGGABLE")[0]?.severity, "BLOCKER");

    // 2. android:usesCleartextTraffic="true"
    assert.equal(byId("AND-MANIFEST-CLEARTEXT").length, 1);
    assert.equal(byId("AND-MANIFEST-CLEARTEXT")[0]?.severity, "WARNING");

    // 3. Missing android:exported on activity and receiver with <intent-filter>
    const exportedMissing = byId("AND-MANIFEST-EXPORTED-MISSING");
    assert.equal(exportedMissing.length, 2);
    assert.ok(exportedMissing.some((f) => f.title.includes(".MainActivity")));
    assert.ok(exportedMissing.some((f) => f.title.includes(".BootReceiver")));

    // 4. Sensitive permissions: READ_SMS, QUERY_ALL_PACKAGES, ACCESS_BACKGROUND_LOCATION
    const sensitive = byId("AND-MANIFEST-SENSITIVE-PERM");
    assert.equal(sensitive.length, 3);
    assert.ok(sensitive.some((f) => f.title.includes("READ_SMS")));
    assert.ok(sensitive.some((f) => f.title.includes("QUERY_ALL_PACKAGES")));
    assert.ok(sensitive.some((f) => f.title.includes("ACCESS_BACKGROUND_LOCATION")));

    // 5. Outdated targetSdk (< 35)
    const targetSdk = byId("AND-GRADLE-TARGETSDK-OUTDATED");
    assert.equal(targetSdk.length, 1);
    assert.equal(targetSdk[0]?.severity, "BLOCKER");
    assert.match(targetSdk[0]!.title, /33 < 35/);

    // 6. Missing versionCode and versionName
    const version = byId("AND-GRADLE-VERSION-MISSING");
    assert.equal(version.length, 1);
    assert.equal(version[0]?.severity, "BLOCKER");
    assert.match(version[0]!.title, /versionCode and versionName/);

    // 7. Release minification disabled
    const minify = byId("AND-GRADLE-MINIFY-DISABLED");
    assert.equal(minify.length, 1);
    assert.equal(minify[0]?.severity, "WARNING");

    assert.equal(result.summary.blockers, 5);
    assert.equal(result.summary.warnings, 5);
  });

  it("passes cleanly on android-clean and ignores src/debug/AndroidManifest.xml", () => {
    const result = scanAndroid(path.join(FIXTURES, "android-clean"));

    assert.equal(result.summary.blockers, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.summary.warnings, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.summary.passes, 7);

    const ids = new Set(result.findings.map((f) => f.id));
    assert.ok(ids.has("AND-MANIFEST-DEBUGGABLE-PASS"));
    assert.ok(ids.has("AND-MANIFEST-CLEARTEXT-PASS"));
    assert.ok(ids.has("AND-MANIFEST-EXPORTED-PASS"));
    assert.ok(ids.has("AND-MANIFEST-SENSITIVE-PERM-PASS"));
    assert.ok(ids.has("AND-GRADLE-TARGETSDK-PASS"));
    assert.ok(ids.has("AND-GRADLE-VERSION-PASS"));
    assert.ok(ids.has("AND-GRADLE-MINIFY-PASS"));
  });
});
