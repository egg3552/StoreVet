import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  formatReport,
  formatReportSarif,
  formatReportTerminal,
  preflightReport,
} from "../src/report.js";
import { createPreflightServer } from "../src/server.js";

const FIXTURES = path.resolve(process.cwd(), "tests", "fixtures");
const CLI_PATH = path.resolve(process.cwd(), "dist", "cli.js");

describe("preflight_report cross-platform auto-detection", () => {
  it("auto-detects React Native and combines iOS + Android findings ranked by severity", () => {
    const result = preflightReport(path.join(FIXTURES, "react-native-mixed"));

    assert.ok(result.detectedPlatforms.includes("react-native"));
    assert.ok(result.detectedPlatforms.includes("ios"));
    assert.ok(result.detectedPlatforms.includes("android"));

    const ids = new Set(result.findings.map((f) => f.id));
    assert.ok(ids.has("IOS-PLIST-CAMERA-MISSING"));
    assert.ok(ids.has("IOS-PRIVACY-MISSING"));
    assert.ok(ids.has("IOS-IAP-RESTORE-MISSING"));
    assert.ok(ids.has("DEV-LOCALHOST-001"));
    assert.ok(ids.has("AND-GRADLE-TARGETSDK-OUTDATED"));

    // Verify severity ordering: BLOCKERs before WARNINGs before PASSes
    const rank = { BLOCKER: 0, WARNING: 1, PASS: 2 } as const;
    for (let i = 1; i < result.findings.length; i++) {
      assert.ok(
        rank[result.findings[i - 1]!.severity] <= rank[result.findings[i]!.severity],
        "Findings must be sorted by severity",
      );
    }

    const md = formatReport(result, "markdown");
    assert.match(md, /## Blockers/);
    assert.match(md, /## Warnings/);
    assert.match(md, /## Passed Checks/);
  });

  it("auto-detects Flutter and passes all checks on flutter-mixed", () => {
    const result = preflightReport(path.join(FIXTURES, "flutter-mixed"));

    assert.ok(result.detectedPlatforms.includes("flutter"));
    assert.ok(result.detectedPlatforms.includes("ios"));
    assert.ok(result.detectedPlatforms.includes("android"));
    assert.equal(result.summary.blockers, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.summary.warnings, 0, JSON.stringify(result.findings, null, 2));
  });

  it("catches exactly 3 crisp blockers on the VHS demo-app fixture", () => {
    const result = preflightReport(path.join(FIXTURES, "demo-app"));
    const blockerIds = result.findings
      .filter((f) => f.severity === "BLOCKER")
      .map((f) => f.id)
      .sort();

    assert.deepEqual(blockerIds, [
      "AND-GRADLE-TARGETSDK-OUTDATED",
      "IOS-IAP-RESTORE-MISSING",
      "IOS-PLIST-CAMERA-MISSING",
    ]);
    assert.equal(result.summary.warnings, 0);
  });

  it("respects .storevetrc.json rule and path suppressions", () => {
    const result = preflightReport(path.join(FIXTURES, "suppressed-app"));
    assert.equal(result.summary.blockers, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.summary.warnings, 0, JSON.stringify(result.findings, null, 2));
    assert.equal(result.suppressedFindings, 3);
    assert.deepEqual(result.ignoredRules, [
      "IOS-IAP-EXTERNAL-LINK",
      "AND-MANIFEST-SENSITIVE-PERM",
    ]);
  });

  it("supports wildcard rule suppression, SARIF 2.1.0, and ANSI terminal formatting", () => {
    const raw = preflightReport(path.join(FIXTURES, "demo-app"));
    const suppressed = preflightReport(path.join(FIXTURES, "demo-app"), {
      ignore: ["IOS-*", "AND-GRADLE-TARGETSDK-OUTDATED"],
    });
    assert.equal(suppressed.summary.blockers, 0);
    assert.equal(suppressed.suppressedFindings, 3);

    const sarif = JSON.parse(formatReportSarif(raw)) as {
      version: string;
      runs: Array<{
        tool: { driver: { name: string; rules: Array<{ id: string }> } };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{
            physicalLocation: {
              artifactLocation: { uri: string };
              region?: { startLine: number };
            };
          }>;
        }>;
      }>;
    };
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0]?.tool.driver.name, "storevet");
    assert.equal(sarif.runs[0]?.results.length, 3);
    assert.ok(sarif.runs[0]!.results.every((r) => r.level === "error"));
    assert.ok(
      sarif.runs[0]!.results.some(
        (r) =>
          r.ruleId === "AND-GRADLE-TARGETSDK-OUTDATED" &&
          r.locations[0]?.physicalLocation.region?.startLine === 10,
      ),
    );

    const ansi = formatReportTerminal(raw);
    assert.match(ansi, /\x1b\[/);
    assert.match(ansi, /AND-GRADLE-TARGETSDK-OUTDATED/);
  });
});

describe("MCP server integration", () => {
  it("exposes scan_ios, scan_android, and preflight_report tools over MCP transport", async () => {
    const server = createPreflightServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "preflight_report",
        "scan_android",
        "scan_ios",
      ]);

      const iosRes = await client.callTool({
        name: "scan_ios",
        arguments: {
          projectPath: path.join(FIXTURES, "ios-broken"),
          format: "json",
        },
      });
      const iosContent = iosRes.content as Array<{ type: string; text: string }>;
      const iosJson = JSON.parse(iosContent[0]!.text) as {
        summary: { blockers: number };
      };
      assert.ok(iosJson.summary.blockers >= 10);

      const androidRes = await client.callTool({
        name: "scan_android",
        arguments: {
          projectPath: path.join(FIXTURES, "android-clean"),
          format: "json",
        },
      });
      const androidContent = androidRes.content as Array<{
        type: string;
        text: string;
      }>;
      const androidJson = JSON.parse(androidContent[0]!.text) as {
        summary: { blockers: number; warnings: number };
      };
      assert.equal(androidJson.summary.blockers, 0);
      assert.equal(androidJson.summary.warnings, 0);

      const fullRes = await client.callTool({
        name: "preflight_report",
        arguments: {
          projectPath: path.join(FIXTURES, "react-native-mixed"),
          format: "markdown",
        },
      });
      const fullContent = fullRes.content as Array<{ type: string; text: string }>;
      assert.match(fullContent[0]!.text, /App Store & Google Play Preflight Report/);
      assert.match(fullContent[0]!.text, /AND-GRADLE-TARGETSDK-OUTDATED/);

      const sarifRes = await client.callTool({
        name: "preflight_report",
        arguments: {
          projectPath: path.join(FIXTURES, "demo-app"),
          format: "sarif",
          ignore: ["IOS-IAP-RESTORE-MISSING"],
        },
      });
      const sarifContent = sarifRes.content as Array<{ type: string; text: string }>;
      const sarifJson = JSON.parse(sarifContent[0]!.text) as {
        version: string;
        runs: Array<{ results: Array<{ ruleId: string }> }>;
      };
      assert.equal(sarifJson.version, "2.1.0");
      assert.equal(sarifJson.runs[0]?.results.length, 2);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("CLI fallback", () => {
  it("exits 0 on clean project, supports --ignore/--sarif/--color, and exits 1 on blockers", () => {
    const cleanOutput = execFileSync(
      process.execPath,
      [CLI_PATH, path.join(FIXTURES, "ios-clean"), "--json"],
      { encoding: "utf8" },
    );
    const parsedClean = JSON.parse(cleanOutput) as { summary: { blockers: number } };
    assert.equal(parsedClean.summary.blockers, 0);

    // Ignoring all 3 blockers in demo-app allows CLI to exit 0
    const ignoredSarif = execFileSync(
      process.execPath,
      [
        CLI_PATH,
        path.join(FIXTURES, "demo-app"),
        "--sarif",
        "--ignore",
        "IOS-*,AND-GRADLE-TARGETSDK-OUTDATED",
      ],
      { encoding: "utf8" },
    );
    const parsedSarif = JSON.parse(ignoredSarif) as {
      version: string;
      runs: Array<{ results: unknown[] }>;
    };
    assert.equal(parsedSarif.version, "2.1.0");
    assert.equal(parsedSarif.runs[0]?.results.length, 0);

    // Forced ANSI color output
    const colored = execFileSync(
      process.execPath,
      [CLI_PATH, path.join(FIXTURES, "ios-clean"), "--color"],
      { encoding: "utf8" },
    );
    assert.match(colored, /\x1b\[/);

    let failedWithExit1 = false;
    try {
      execFileSync(
        process.execPath,
        [CLI_PATH, path.join(FIXTURES, "android-broken")],
        { encoding: "utf8" },
      );
    } catch (err) {
      const e = err as { status?: number; stdout?: string };
      assert.equal(e.status, 1);
      assert.match(e.stdout ?? "", /AND-MANIFEST-DEBUGGABLE/);
      failedWithExit1 = true;
    }
    assert.equal(failedWithExit1, true);
  });
});
