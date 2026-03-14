/**
 * Document store
 *
 * Fetches documentation pages, stores them in memory, and provides
 * keyword-based search across all indexed content.
 */

import {
  LlmsTxtFile,
  LlmsTxtLink,
  collectUrls,
  fetchLlmsTxt,
} from "./llms-txt-parser.js";

export interface DocPage {
  url: string;
  title: string;
  description?: string;
  content: string;
  /** Section name from llms.txt where this link was found */
  section: string;
  /** Timestamp of when the page was fetched */
  fetchedAt: number;
}

export interface SearchResult {
  url: string;
  title: string;
  section: string;
  description?: string;
  /** Matching snippet with surrounding context */
  snippet: string;
  /** Relevance score (higher = better) */
  score: number;
}

export interface DocSource {
  llmsTxt: LlmsTxtFile;
  pages: Map<string, DocPage>;
}

export class DocStore {
  private sources: Map<string, DocSource> = new Map();

  /**
   * Add an llms.txt source and optionally pre-fetch all linked pages.
   */
  async addSource(
    url: string,
    options: { prefetch?: boolean } = {}
  ): Promise<LlmsTxtFile> {
    const llmsTxt = await fetchLlmsTxt(url);
    const source: DocSource = {
      llmsTxt,
      pages: new Map(),
    };
    this.sources.set(url, source);

    if (options.prefetch) {
      const links = collectUrls(llmsTxt);
      await this.fetchPages(url, links);
    }

    return llmsTxt;
  }

  /**
   * Fetch a specific doc page and add it to the index.
   */
  async fetchPage(sourceUrl: string, pageUrl: string): Promise<DocPage | null> {
    const source = this.sources.get(sourceUrl);
    if (!source) {
      throw new Error(`Source not found: ${sourceUrl}`);
    }

    // Find the link metadata
    let linkMeta: { title: string; description?: string; section: string } | undefined;
    for (const section of source.llmsTxt.sections) {
      const link = section.links.find((l) => l.url === pageUrl);
      if (link) {
        linkMeta = {
          title: link.title,
          description: link.description,
          section: section.name,
        };
        break;
      }
    }

    try {
      const response = await fetch(pageUrl, {
        headers: {
          "User-Agent": "mcp-simple-docs/1.0",
          Accept: "text/plain, text/markdown, text/html, */*",
        },
      });

      if (!response.ok) {
        console.error(
          `Failed to fetch ${pageUrl}: ${response.status} ${response.statusText}`
        );
        return null;
      }

      const content = await response.text();
      const page: DocPage = {
        url: pageUrl,
        title: linkMeta?.title ?? extractTitle(content) ?? pageUrl,
        description: linkMeta?.description,
        content,
        section: linkMeta?.section ?? "unknown",
        fetchedAt: Date.now(),
      };

      source.pages.set(pageUrl, page);
      return page;
    } catch (err) {
      console.error(`Error fetching ${pageUrl}:`, err);
      return null;
    }
  }

  /**
   * Fetch a batch of pages concurrently.
   */
  private async fetchPages(
    sourceUrl: string,
    links: LlmsTxtLink[]
  ): Promise<void> {
    const CONCURRENCY = 5;
    for (let i = 0; i < links.length; i += CONCURRENCY) {
      const batch = links.slice(i, i + CONCURRENCY);
      await Promise.allSettled(
        batch.map((link) => this.fetchPage(sourceUrl, link.url))
      );
    }
  }

  /**
   * Get a specific page by URL, fetching it on demand if not in the store.
   */
  async getPage(pageUrl: string): Promise<DocPage | null> {
    // Check all sources
    for (const [sourceUrl, source] of this.sources) {
      if (source.pages.has(pageUrl)) {
        return source.pages.get(pageUrl)!;
      }
      // Check if this URL is in the llms.txt links
      for (const section of source.llmsTxt.sections) {
        if (section.links.some((l) => l.url === pageUrl)) {
          return this.fetchPage(sourceUrl, pageUrl);
        }
      }
    }
    return null;
  }

  /**
   * Search across all indexed pages using keyword matching.
   * Returns results sorted by relevance.
   */
  search(query: string, maxResults = 10): SearchResult[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1);

    if (terms.length === 0) return [];

    const results: SearchResult[] = [];

    for (const source of this.sources.values()) {
      for (const page of source.pages.values()) {
        const contentLower = page.content.toLowerCase();
        const titleLower = page.title.toLowerCase();

        let score = 0;
        let bestSnippetPos = -1;

        for (const term of terms) {
          // Title match (high value)
          if (titleLower.includes(term)) {
            score += 10;
          }

          // Description match
          if (page.description?.toLowerCase().includes(term)) {
            score += 5;
          }

          // Content matches
          let pos = 0;
          let termCount = 0;
          while ((pos = contentLower.indexOf(term, pos)) !== -1) {
            termCount++;
            if (bestSnippetPos === -1) bestSnippetPos = pos;
            pos += term.length;
          }
          score += Math.min(termCount, 10); // Cap per-term content matches
        }

        if (score > 0) {
          const snippet = extractSnippet(
            page.content,
            bestSnippetPos >= 0 ? bestSnippetPos : 0,
            200
          );

          results.push({
            url: page.url,
            title: page.title,
            section: page.section,
            description: page.description,
            snippet,
            score,
          });
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, maxResults);
  }

  /**
   * List all registered sources and their link counts.
   */
  listSources(): Array<{
    url: string;
    projectName: string;
    summary?: string;
    totalLinks: number;
    fetchedPages: number;
    sections: string[];
  }> {
    return Array.from(this.sources.entries()).map(([url, source]) => ({
      url,
      projectName: source.llmsTxt.projectName,
      summary: source.llmsTxt.summary,
      totalLinks: collectUrls(source.llmsTxt).length,
      fetchedPages: source.pages.size,
      sections: source.llmsTxt.sections.map((s) => s.name),
    }));
  }

  /**
   * List all links from a specific source, grouped by section.
   */
  listLinks(
    sourceUrl: string
  ): Array<{ section: string; links: LlmsTxtLink[] }> | null {
    const source = this.sources.get(sourceUrl);
    if (!source) return null;
    return source.llmsTxt.sections.map((s) => ({
      section: s.name,
      links: s.links,
    }));
  }
}

/**
 * Extract a text snippet around a position with some surrounding context.
 */
function extractSnippet(
  content: string,
  position: number,
  length: number
): string {
  const start = Math.max(0, position - 50);
  const end = Math.min(content.length, position + length);
  let snippet = content.slice(start, end).trim();

  // Clean up: collapse whitespace, add ellipsis
  snippet = snippet.replace(/\s+/g, " ");
  if (start > 0) snippet = "..." + snippet;
  if (end < content.length) snippet = snippet + "...";

  return snippet;
}

/**
 * Try to extract a title from markdown content (first H1).
 */
function extractTitle(content: string): string | undefined {
  const match = content.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim();
}
