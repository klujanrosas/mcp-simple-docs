/**
 * MCP Simple Docs Server
 *
 * An MCP server that works as a documentation harness.
 * Feed it llms.txt URLs and it provides tools for coding agents to
 * search and retrieve documentation via the Model Context Protocol.
 *
 * Tools:
 *   - list_sources:  List all registered documentation sources
 *   - add_source:    Register a new llms.txt documentation source
 *   - list_links:    List all doc links from a source, grouped by section
 *   - fetch_page:    Fetch a specific documentation page by URL
 *   - search_docs:   Search across all indexed documentation
 *
 * Resources:
 *   - docs://sources  Static resource listing all current sources
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod/v4";
import { DocStore } from "./doc-store.js";

export function createServer(initialSources: string[] = []): {
  server: McpServer;
  store: DocStore;
  init: () => Promise<void>;
} {
  const store = new DocStore();

  const server = new McpServer(
    {
      name: "mcp-simple-docs",
      version: "1.0.0",
    },
    {
      capabilities: {
        logging: {},
      },
    }
  );

  // -------------------------------------------------------------------
  // Tool: list_sources
  // -------------------------------------------------------------------
  server.registerTool(
    "list_sources",
    {
      title: "List Documentation Sources",
      description:
        "List all registered llms.txt documentation sources with their metadata, " +
        "section names, and fetch status. Use this first to discover available documentation.",
    },
    async () => {
      const sources = store.listSources();
      if (sources.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No documentation sources registered. Use add_source to register an llms.txt URL.",
            },
          ],
        };
      }

      const text = sources
        .map(
          (s) =>
            `## ${s.projectName}\n` +
            `- URL: ${s.url}\n` +
            (s.summary ? `- Summary: ${s.summary}\n` : "") +
            `- Sections: ${s.sections.join(", ")}\n` +
            `- Total links: ${s.totalLinks}\n` +
            `- Fetched pages: ${s.fetchedPages}`
        )
        .join("\n\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // -------------------------------------------------------------------
  // Tool: add_source
  // -------------------------------------------------------------------
  server.registerTool(
    "add_source",
    {
      title: "Add Documentation Source",
      description:
        "Register a new documentation source by providing an llms.txt URL. " +
        "This fetches and parses the llms.txt file to discover available documentation. " +
        "Optionally pre-fetches all linked pages for immediate search availability.",
      inputSchema: z.object({
        url: z.string().url().describe("The URL of the llms.txt file to register"),
        prefetch: z
          .boolean()
          .optional()
          .default(false)
          .describe(
            "If true, immediately fetch all linked documentation pages. " +
            "This enables searching but may take a moment for large doc sets."
          ),
      }),
    },
    async ({ url, prefetch }) => {
      try {
        const llmsTxt = await store.addSource(url, { prefetch });
        const links = llmsTxt.sections.flatMap((s) => s.links);

        let text =
          `Successfully registered: ${llmsTxt.projectName}\n` +
          (llmsTxt.summary ? `\n> ${llmsTxt.summary}\n` : "") +
          `\nSections:\n`;

        for (const section of llmsTxt.sections) {
          text += `\n### ${section.name}\n`;
          for (const link of section.links) {
            text += `- [${link.title}](${link.url})`;
            if (link.description) text += `: ${link.description}`;
            text += "\n";
          }
        }

        text += `\nTotal links: ${links.length}`;
        if (prefetch) {
          text += ` (all pages pre-fetched and indexed for search)`;
        } else {
          text += `\n\nTip: Use fetch_page to load specific pages, or search_docs to search (pages are fetched on demand).`;
        }

        return { content: [{ type: "text", text }] };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `Error adding source: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        };
      }
    }
  );

  // -------------------------------------------------------------------
  // Tool: list_links
  // -------------------------------------------------------------------
  server.registerTool(
    "list_links",
    {
      title: "List Documentation Links",
      description:
        "List all documentation page links from a registered source, grouped by section. " +
        "Use this to discover what documentation pages are available before fetching them.",
      inputSchema: z.object({
        source_url: z
          .string()
          .url()
          .describe("The llms.txt URL of the source to list links from"),
      }),
    },
    async ({ source_url }) => {
      const sections = store.listLinks(source_url);
      if (!sections) {
        return {
          content: [
            {
              type: "text",
              text: `Source not found: ${source_url}. Use list_sources to see registered sources.`,
            },
          ],
          isError: true,
        };
      }

      const text = sections
        .map(
          (s) =>
            `## ${s.section}\n` +
            s.links
              .map(
                (l) =>
                  `- [${l.title}](${l.url})${l.description ? `: ${l.description}` : ""}`
              )
              .join("\n")
        )
        .join("\n\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // -------------------------------------------------------------------
  // Tool: fetch_page
  // -------------------------------------------------------------------
  server.registerTool(
    "fetch_page",
    {
      title: "Fetch Documentation Page",
      description:
        "Fetch a specific documentation page by URL and return its content. " +
        "The page is also added to the search index. Use this to read specific " +
        "documentation after discovering available pages with list_links.",
      inputSchema: z.object({
        url: z.string().url().describe("The URL of the documentation page to fetch"),
      }),
    },
    async ({ url }) => {
      try {
        const page = await store.getPage(url);
        if (!page) {
          // Try fetching it directly even if not in a registered source
          const response = await fetch(url, {
            headers: {
              "User-Agent": "mcp-simple-docs/1.0",
              Accept: "text/plain, text/markdown, text/html, */*",
            },
          });
          if (!response.ok) {
            return {
              content: [
                {
                  type: "text",
                  text: `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
                },
              ],
              isError: true,
            };
          }
          const content = await response.text();
          return {
            content: [
              {
                type: "text",
                text: `# ${url}\n\n${content}`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text:
                `# ${page.title}\n` +
                (page.description ? `\n> ${page.description}\n` : "") +
                `\nSource: ${page.url}\nSection: ${page.section}\n\n---\n\n${page.content}`,
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `Error fetching page: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        };
      }
    }
  );

  // -------------------------------------------------------------------
  // Tool: search_docs
  // -------------------------------------------------------------------
  server.registerTool(
    "search_docs",
    {
      title: "Search Documentation",
      description:
        "Search across all indexed documentation pages using keyword matching. " +
        "Returns relevant snippets sorted by relevance score. " +
        "Pages must be fetched first (via fetch_page or add_source with prefetch) " +
        "to appear in search results.",
      inputSchema: z.object({
        query: z
          .string()
          .describe("Search query — space-separated keywords to search for"),
        max_results: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .default(10)
          .describe("Maximum number of results to return (default: 10)"),
      }),
    },
    async ({ query, max_results }) => {
      const results = store.search(query, max_results);

      if (results.length === 0) {
        const sources = store.listSources();
        const totalFetched = sources.reduce(
          (sum, s) => sum + s.fetchedPages,
          0
        );

        let text = `No results found for "${query}".`;
        if (totalFetched === 0) {
          text +=
            "\n\nNo pages have been fetched yet. Use add_source with prefetch=true, " +
            "or fetch_page to load specific pages before searching.";
        } else {
          text += `\n\n${totalFetched} pages are currently indexed.`;
        }

        return { content: [{ type: "text", text }] };
      }

      const text =
        `Found ${results.length} result(s) for "${query}":\n\n` +
        results
          .map(
            (r, i) =>
              `### ${i + 1}. ${r.title} (score: ${r.score})\n` +
              `- URL: ${r.url}\n` +
              `- Section: ${r.section}\n` +
              (r.description ? `- Description: ${r.description}\n` : "") +
              `- Snippet: ${r.snippet}`
          )
          .join("\n\n");

      return { content: [{ type: "text", text }] };
    }
  );

  // -------------------------------------------------------------------
  // Resource: docs://sources
  // -------------------------------------------------------------------
  server.registerResource(
    "doc-sources",
    "docs://sources",
    {
      title: "Documentation Sources",
      description: "List of all registered documentation sources",
      mimeType: "application/json",
    },
    async (uri) => {
      const sources = store.listSources();
      return {
        contents: [
          {
            uri: uri.href,
            text: JSON.stringify(sources, null, 2),
          },
        ],
      };
    }
  );

  // -------------------------------------------------------------------
  // Initialization: load initial sources from config
  // -------------------------------------------------------------------
  const init = async () => {
    for (const url of initialSources) {
      try {
        console.error(`Loading documentation source: ${url}`);
        await store.addSource(url, { prefetch: false });
        console.error(`  Registered: ${url}`);
      } catch (err) {
        console.error(
          `  Failed to load ${url}:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  };

  return { server, store, init };
}
