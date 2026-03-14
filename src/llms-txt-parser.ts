/**
 * llms.txt parser
 *
 * Parses the llms.txt format as defined at https://llmstxt.org
 *
 * Format:
 *   - H1: project name (required)
 *   - Blockquote: short summary
 *   - Body paragraphs: detailed info
 *   - H2 sections: named groups of links
 *     - Each link: `- [title](url): optional description`
 *   - "Optional" H2 section: links that can be skipped for shorter context
 */

export interface LlmsTxtLink {
  title: string;
  url: string;
  description?: string;
}

export interface LlmsTxtSection {
  name: string;
  links: LlmsTxtLink[];
}

export interface LlmsTxtFile {
  /** The project/site name from the H1 */
  projectName: string;
  /** Short summary from the blockquote */
  summary?: string;
  /** Free-form detail paragraphs between summary and first H2 */
  details: string[];
  /** Named sections with their links */
  sections: LlmsTxtSection[];
  /** The raw source URL or path */
  sourceUrl: string;
}

/**
 * Parse an llms.txt markdown string into a structured object.
 */
export function parseLlmsTxt(content: string, sourceUrl: string): LlmsTxtFile {
  const lines = content.split("\n");

  let projectName = "";
  let summary: string | undefined;
  const details: string[] = [];
  const sections: LlmsTxtSection[] = [];

  let currentSection: LlmsTxtSection | null = null;
  let inDetails = false;
  let foundH1 = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // H1 — project name
    if (trimmed.startsWith("# ") && !trimmed.startsWith("## ")) {
      projectName = trimmed.slice(2).trim();
      foundH1 = true;
      inDetails = true;
      continue;
    }

    if (!foundH1) continue;

    // H2 — section header
    if (trimmed.startsWith("## ")) {
      inDetails = false;
      currentSection = {
        name: trimmed.slice(3).trim(),
        links: [],
      };
      sections.push(currentSection);
      continue;
    }

    // Blockquote — summary (only before first H2)
    if (trimmed.startsWith("> ") && !currentSection && !summary) {
      // Collect multi-line blockquote
      const quoteParts: string[] = [trimmed.slice(2).trim()];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("> ")) {
        i++;
        quoteParts.push(lines[i].trim().slice(2).trim());
      }
      summary = quoteParts.join(" ");
      continue;
    }

    // Link list item: - [title](url): description
    if (currentSection && trimmed.startsWith("- ")) {
      const linkMatch = trimmed.match(
        /^-\s+\[([^\]]+)\]\(([^)]+)\)(?:\s*:\s*(.+))?$/
      );
      if (linkMatch) {
        currentSection.links.push({
          title: linkMatch[1],
          url: linkMatch[2],
          description: linkMatch[3]?.trim(),
        });
        continue;
      }
    }

    // Detail paragraphs (between summary and first H2)
    if (inDetails && trimmed.length > 0 && !currentSection) {
      details.push(trimmed);
    }
  }

  return {
    projectName,
    summary,
    details,
    sections,
    sourceUrl,
  };
}

/**
 * Fetch and parse an llms.txt file from a URL.
 */
export async function fetchLlmsTxt(url: string): Promise<LlmsTxtFile> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "mcp-simple-docs/1.0",
      Accept: "text/plain, text/markdown, */*",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch llms.txt from ${url}: ${response.status} ${response.statusText}`
    );
  }

  const content = await response.text();
  return parseLlmsTxt(content, url);
}

/**
 * Collect all URLs from an llms.txt file, optionally excluding the "Optional" section.
 */
export function collectUrls(
  llmsTxt: LlmsTxtFile,
  includeOptional = true
): LlmsTxtLink[] {
  const links: LlmsTxtLink[] = [];
  for (const section of llmsTxt.sections) {
    if (!includeOptional && section.name.toLowerCase() === "optional") {
      continue;
    }
    links.push(...section.links);
  }
  return links;
}
