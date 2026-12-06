#!/usr/bin/env node
import {
  formatReport,
  formatReportTerminal,
  preflightReport,
  type ReportFormat,
} from "./report.js";
import { scanAndroid } from "./scanners/android.js";
import { scanIos } from "./scanners/ios.js";
import { SERVER_VERSION, startStdioServer } from "./server.js";

interface CliOptions {
  projectPath: string;
  platform: "auto" | "ios" | "android";
  format: ReportFormat;
  explicitFormat: boolean;
  ignore: string[];
  colorMode: "auto" | "always" | "never";
  failOnBlocker: boolean;
  mcp: boolean;
  help: boolean;
  version: boolean;
}

function parseIgnoreArg(value: string, target: string[]): void {
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0) target.push(trimmed);
  }
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    projectPath: ".",
    platform: "auto",
    format: "markdown",
    explicitFormat: false,
    ignore: [],
    colorMode: "auto",
    failOnBlocker: true,
    mcp: false,
    help: false,
    version: false,
  };

  let positionalSet = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--version" || arg === "-v") {
      opts.version = true;
    } else if (arg === "--mcp" || arg === "mcp") {
      opts.mcp = true;
    } else if (arg === "--json") {
      opts.format = "json";
      opts.explicitFormat = true;
    } else if (arg === "--sarif") {
      opts.format = "sarif";
      opts.explicitFormat = true;
    } else if (arg === "--color") {
      opts.colorMode = "always";
    } else if (arg === "--no-color") {
      opts.colorMode = "never";
    } else if (arg === "--no-fail") {
      opts.failOnBlocker = false;
    } else if (arg === "--ignore" || arg === "-i") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --ignore");
      parseIgnoreArg(next, opts.ignore);
    } else if (arg.startsWith("--ignore=")) {
      parseIgnoreArg(arg.slice("--ignore=".length), opts.ignore);
    } else if (arg === "--format" || arg === "-f") {
      const next = argv[++i];
      if (next === "json" || next === "markdown" || next === "sarif") {
        opts.format = next;
        opts.explicitFormat = true;
      } else {
        throw new Error(
          `Invalid --format value: "${next ?? ""}". Use "markdown", "json", or "sarif".`,
        );
      }
    } else if (arg.startsWith("--format=")) {
      const val = arg.slice("--format=".length);
      if (val === "json" || val === "markdown" || val === "sarif") {
        opts.format = val;
        opts.explicitFormat = true;
      } else {
        throw new Error(
          `Invalid --format value: "${val}". Use "markdown", "json", or "sarif".`,
        );
      }
    } else if (arg === "--platform" || arg === "-p") {
      const next = argv[++i];
      if (next === "auto" || next === "ios" || next === "android") {
        opts.platform = next;
      } else {
        throw new Error(
          `Invalid --platform value: "${next ?? ""}". Use "auto", "ios", or "android".`,
        );
      }
    } else if (arg.startsWith("--platform=")) {
      const val = arg.slice("--platform=".length);
      if (val === "auto" || val === "ios" || val === "android") {
        opts.platform = val;
      } else {
        throw new Error(
          `Invalid --platform value: "${val}". Use "auto", "ios", or "android".`,
        );
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!positionalSet) {
      opts.projectPath = arg;
      positionalSet = true;
    }
  }

  return opts;
}

function printHelp(): void {
  process.stdout.write(`storevet v${SERVER_VERSION}
Local App Store & Google Play pre-submission auditor (CLI + MCP server)

Usage:
  npx storevet [projectPath] [options]
  npx storevet --mcp

Options:
  -p, --platform <auto|ios|android>    Target platform scanner (default: auto)
  -f, --format <markdown|json|sarif>   Output format (default: colored TTY or markdown)
      --json                           Shorthand for --format json
      --sarif                          Shorthand for --format sarif (GitHub Code Scanning)
  -i, --ignore <RULE_ID[,ID2]>         Suppress specific rule IDs (supports * wildcards)
      --color / --no-color             Force or disable ANSI terminal colors
      --no-fail                        Exit 0 even when BLOCKER findings exist
      --mcp                            Start local MCP server over stdio
  -v, --version                        Print version
  -h, --help                           Show this help message
`);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    process.exit(0);
  }
  if (opts.mcp) {
    await startStdioServer();
    return;
  }

  const scanOptions =
    opts.ignore.length > 0 ? { ignore: opts.ignore } : undefined;

  const result =
    opts.platform === "ios"
      ? scanIos(opts.projectPath, undefined, scanOptions)
      : opts.platform === "android"
        ? scanAndroid(opts.projectPath, undefined, scanOptions)
        : preflightReport(opts.projectPath, scanOptions);

  const title =
    opts.platform === "ios"
      ? "iOS App Store Preflight Report"
      : opts.platform === "android"
        ? "Android Google Play Preflight Report"
        : undefined;

  const useAnsi =
    opts.format === "markdown" &&
    !opts.explicitFormat &&
    (opts.colorMode === "always" ||
      (opts.colorMode === "auto" &&
        Boolean(process.stdout.isTTY) &&
        !process.env.NO_COLOR));

  const output = useAnsi
    ? formatReportTerminal(result, title)
    : formatReport(result, opts.format, title);

  process.stdout.write(`${output}\n`);

  if (opts.failOnBlocker && result.summary.blockers > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  process.stderr.write(
    `[storevet] Error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(2);
});
