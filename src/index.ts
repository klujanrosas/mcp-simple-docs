#!/usr/bin/env node

/**
 * mcp-simple-docs — MCP Documentation Server
 *
 * A simple MCP server that serves documentation from llms.txt files.
 * Feed it llms.txt URLs and it provides search tools for coding agents.
 *
 * Usage:
 *   mcp-simple-docs [llms-txt-url ...]
 *
 * Examples:
 *   # Start with no pre-loaded sources (add them via the add_source tool)
 *   mcp-simple-docs
 *
 *   # Pre-load documentation sources
 *   mcp-simple-docs https://docs.example.com/llms.txt https://api.example.com/llms.txt
 *
 * Environment variables:
 *   MCP_DOC_SOURCES  Comma-separated list of llms.txt URLs to load on startup
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

async function main() {
  // Collect initial sources from CLI args and environment
  const sources: string[] = [];

  // From CLI arguments
  const args = process.argv.slice(2);
  for (const arg of args) {
    if (arg.startsWith("http://") || arg.startsWith("https://")) {
      sources.push(arg);
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else {
      console.error(`Warning: Ignoring unrecognized argument: ${arg}`);
    }
  }

  // From environment variable
  const envSources = process.env.MCP_DOC_SOURCES;
  if (envSources) {
    for (const url of envSources.split(",").map((s) => s.trim())) {
      if (url) sources.push(url);
    }
  }

  const { server, init } = createServer(sources);

  // Connect via stdio
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Load initial sources after transport is connected
  // (so we can log progress to stderr without interfering with MCP protocol on stdout)
  await init();

  console.error("mcp-simple-docs server running on stdio");
  if (sources.length > 0) {
    console.error(`Loaded ${sources.length} documentation source(s)`);
  }
}

function printUsage() {
  console.log(`
mcp-simple-docs — MCP Documentation Server

A simple MCP server that serves documentation from llms.txt files.
Feed it llms.txt URLs and it provides search tools for coding agents.

USAGE:
  mcp-simple-docs [options] [llms-txt-url ...]

OPTIONS:
  -h, --help    Show this help message

ARGUMENTS:
  llms-txt-url  One or more llms.txt URLs to load on startup

ENVIRONMENT:
  MCP_DOC_SOURCES  Comma-separated list of llms.txt URLs to load on startup

TOOLS PROVIDED:
  list_sources   List all registered documentation sources
  add_source     Register a new llms.txt documentation source
  list_links     List all doc links from a source by section
  fetch_page     Fetch and return a specific documentation page
  search_docs    Search across all indexed documentation

EXAMPLES:
  # Start server with no pre-loaded sources
  mcp-simple-docs

  # Pre-load a documentation source
  mcp-simple-docs https://docs.example.com/llms.txt

  # Use environment variable
  MCP_DOC_SOURCES=https://docs.example.com/llms.txt mcp-simple-docs

MCP CLIENT CONFIGURATION (e.g. for Claude Desktop, OpenCode, etc.):
  {
    "mcpServers": {
      "docs": {
        "command": "node",
        "args": ["/path/to/mcp-simple-docs/dist/index.js", "https://docs.example.com/llms.txt"]
      }
    }
  }
`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
