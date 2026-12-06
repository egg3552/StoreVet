#!/usr/bin/env node
import { startStdioServer } from "./server.js";

startStdioServer().catch((err) => {
  process.stderr.write(
    `[storevet] Fatal MCP server error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
