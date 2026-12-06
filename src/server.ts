import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { formatReport, preflightReport } from "./report.js";
import { scanAndroid } from "./scanners/android.js";
import { scanIos } from "./scanners/ios.js";

export const SERVER_NAME = "storevet";
export const SERVER_VERSION = "1.0.0";

const scanInputSchema = {
  projectPath: z
    .string()
    .min(1)
    .describe("Absolute or relative path to the mobile project directory to scan."),
  format: z
    .enum(["markdown", "json"])
    .optional()
    .default("markdown")
    .describe("Output format: 'markdown' (default) or 'json'."),
};

export function createPreflightServer(): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  server.registerTool(
    "scan_ios",
    {
      title: "Scan iOS Project for App Store Rejection Traps",
      description:
        "Audits an iOS (Swift, Obj-C, React Native, Flutter) project for App Store rejection traps: missing/vague Info.plist NS*UsageDescription keys, missing/incomplete PrivacyInfo.xcprivacy for Required Reason APIs, missing ITSAppUsesNonExemptEncryption, StoreKit/IAP without Restore Purchases or external payment links (Guideline 3.1.1), sign-up flows without account deletion (Guideline 5.1.1(v)), and hardcoded localhost URLs, test API keys, or placeholder text (Guideline 2.1).",
      inputSchema: scanInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ projectPath, format }) => {
      try {
        const result = scanIos(projectPath);
        const text = formatReport(
          result,
          format ?? "markdown",
          "iOS App Store Preflight Report",
        );
        return {
          content: [{ type: "text", text }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: "text", text: `Error scanning iOS project: ${message}` }],
        };
      }
    },
  );

  server.registerTool(
    "scan_android",
    {
      title: "Scan Android Project for Google Play Rejection Traps",
      description:
        "Audits an Android (Kotlin, Java, React Native, Flutter) project for Google Play rejection traps: AndroidManifest.xml debuggable/cleartext flags, missing android:exported on components with intent-filters, restricted sensitive permissions (READ_SMS, QUERY_ALL_PACKAGES, ACCESS_BACKGROUND_LOCATION), and Gradle targetSdk (< 35), missing versionCode/versionName, or disabled release R8 minification.",
      inputSchema: scanInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ projectPath, format }) => {
      try {
        const result = scanAndroid(projectPath);
        const text = formatReport(
          result,
          format ?? "markdown",
          "Android Google Play Preflight Report",
        );
        return {
          content: [{ type: "text", text }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [
            { type: "text", text: `Error scanning Android project: ${message}` },
          ],
        };
      }
    },
  );

  server.registerTool(
    "preflight_report",
    {
      title: "Run Full App Store & Google Play Preflight Audit",
      description:
        "Auto-detects iOS, Android, React Native, or Flutter in projectPath, runs all relevant App Store and Google Play checks, and returns a severity-ranked report (BLOCKER, WARNING, PASS) with exact file paths, line numbers, guideline references, and copy-paste fix snippets.",
      inputSchema: scanInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ projectPath, format }) => {
      try {
        const result = preflightReport(projectPath);
        const text = formatReport(result, format ?? "markdown");
        return {
          content: [{ type: "text", text }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [
            { type: "text", text: `Error generating preflight report: ${message}` },
          ],
        };
      }
    },
  );

  return server;
}

export async function startStdioServer(): Promise<void> {
  const server = createPreflightServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
