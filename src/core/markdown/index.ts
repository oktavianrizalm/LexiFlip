import MarkdownIt from 'markdown-it';
import type { Chapter, ExtractedImage } from '../../types';

export interface SplitChaptersOptions {
  /** Whether to split Markdown into chapters on H1/H2 headings. Defaults to true. */
  splitByHeadings?: boolean;
  /** Title used when falling back to a single chapter or untitled preamble. */
  fallbackTitle?: string;
  /** Optional extracted images to inject into chapters if not already referenced. */
  images?: ExtractedImage[];
  /** Optional total page count of the source PDF to help map pageNumber -> chapter. */
  totalPages?: number;
  /** Auto-remove repetitive running headers, footers, and standalone page numbers. */
  stripHeadersFooters?: boolean;
}

const md = new MarkdownIt({
  html: false,
  xhtmlOut: true,
  breaks: false,
  linkify: true,
  typographer: true,
});

// Strip invalid XML 1.0 control characters (keep tab \x09, LF \x0A, CR \x0D)
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g;

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const HTML_ENTITY_TO_NUMERIC: Record<string, string> = {
  nbsp: '&#160;',
  copy: '&#169;',
  reg: '&#174;',
  trade: '&#8482;',
  mdash: '&#8212;',
  ndash: '&#8211;',
  hellip: '&#8230;',
  lsquo: '&#8216;',
  rsquo: '&#8217;',
  ldquo: '&#8220;',
  rdquo: '&#8221;',
  bull: '&#8226;',
  middot: '&#183;',
  laquo: '&#171;',
  raquo: '&#187;',
  times: '&#215;',
  divide: '&#247;',
};

/**
 * Escape text or attribute values for safe XML / XHTML serialization.
 */
export function escapeXml(input: string): string {
  return input
    .replace(INVALID_XML_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Strip invalid XML 1.0 control characters from a string.
 */
export function stripInvalidXmlChars(input: string): string {
  return input.replace(INVALID_XML_CHARS_RE, '');
}

/**
 * Ensure an HTML fragment produced by markdown-it is strictly valid XHTML for EPUB 3.
 */
export function sanitizeToXhtml(html: string): string {
  let out = stripInvalidXmlChars(html);

  // Ensure void elements are self-closing (e.g. <br> -> <br/>, <img ...> -> <img .../>)
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*?)?\s*>/g, (match, tag: string, attrs?: string) => {
    const lower = tag.toLowerCase();
    if (!VOID_ELEMENTS.has(lower)) {
      return match;
    }
    if (match.endsWith('/>')) {
      return match;
    }
    const cleanAttrs = attrs ? attrs.replace(/\s*\/$/, '') : '';
    return `<${lower}${cleanAttrs}/>`;
  });

  // Replace common HTML named entities not predefined in XML with numeric character references
  out = out.replace(/&([a-zA-Z]+);/g, (match, entity: string) => {
    if (entity === 'amp' || entity === 'lt' || entity === 'gt' || entity === 'quot' || entity === 'apos') {
      return match;
    }
    return HTML_ENTITY_TO_NUMERIC[entity] ?? match;
  });

  return out.trim();
}

/**
 * Restore well-formed, safe inline HTML tags (such as <u>, <sup>, <sub>, <mark>, <br/>)
 * emitted by PDF/document parsers like anydoc, while keeping all other HTML safely escaped.
 */
function restoreSafeInlineTags(html: string): string {
  let out = html.replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
  out = out.replace(
    /&lt;(u|sup|sub|mark|del|ins)&gt;([\s\S]*?)&lt;\/\1&gt;/gi,
    (_match, tag: string, inner: string) => {
      const lower = tag.toLowerCase();
      return `<${lower}>${inner}</${lower}>`;
    }
  );
  return out;
}

/**
 * Convert a Markdown string into a valid EPUB 3 XHTML body fragment.
 */
export function markdownToXhtml(markdown: string): string {
  const cleaned = stripInvalidXmlChars(markdown);
  const rendered = restoreSafeInlineTags(md.render(cleaned));
  return sanitizeToXhtml(rendered);
}

/**
 * Wrap an XHTML body fragment in a complete, valid EPUB 3 XHTML document.
 */
export function wrapChapterXhtml(
  title: string,
  bodyXhtml: string,
  language = 'en',
  stylesheetHref = '../styles/ebook.css'
): string {
  const safeTitle = escapeXml(title);
  const safeLang = escapeXml(language || 'en');
  const safeBody = sanitizeToXhtml(bodyXhtml);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    `  <title>${safeTitle}</title>`,
    `  <link rel="stylesheet" type="text/css" href="${escapeXml(stylesheetHref)}"/>`,
    '</head>',
    '<body>',
    '  <section epub:type="chapter">',
    safeBody,
    '  </section>',
    '</body>',
    '</html>',
  ].join('\n');
}

function formatChapterId(index: number): string {
  return `ch-${String(index + 1).padStart(2, '0')}`;
}

function buildImageFigureXhtml(image: ExtractedImage): string {
  const alt = image.pageNumber
    ? `Illustration from page ${image.pageNumber}`
    : `Embedded image ${image.id}`;
  const src = `../images/${encodeURIComponent(image.filename)}`;
  return `<figure class="ebook-figure"><img src="${src}" alt="${escapeXml(alt)}"/></figure>`;
}

function injectImagesIntoChapters(
  chapters: Chapter[],
  images: ExtractedImage[],
  totalPages?: number
): Chapter[] {
  if (images.length === 0 || chapters.length === 0) {
    return chapters;
  }

  // Filter out images already referenced in any chapter's markdown/xhtml
  const unreferenced = images.filter(
    (img) =>
      !chapters.some(
        (ch) => ch.markdown.includes(img.filename) || ch.xhtml.includes(img.filename)
      )
  );

  if (unreferenced.length === 0) {
    return chapters;
  }

  const chapterImages = new Map<number, ExtractedImage[]>();
  const maxPage =
    totalPages && totalPages > 0
      ? totalPages
      : Math.max(...unreferenced.map((img) => img.pageNumber ?? 1), 1);

  for (const img of unreferenced) {
    let targetIndex = chapters.length - 1;
    if (img.pageNumber !== undefined && chapters.length > 1) {
      const ratio = Math.max(0, Math.min(0.9999, (img.pageNumber - 1) / Math.max(1, maxPage)));
      targetIndex = Math.min(chapters.length - 1, Math.floor(ratio * chapters.length));
    } else if (chapters.length === 1) {
      targetIndex = 0;
    }

    const bucket = chapterImages.get(targetIndex) ?? [];
    bucket.push(img);
    chapterImages.set(targetIndex, bucket);
  }

  return chapters.map((ch, idx) => {
    const imgs = chapterImages.get(idx);
    if (!imgs || imgs.length === 0) {
      return ch;
    }
    const figuresXhtml = imgs.map(buildImageFigureXhtml).join('\n');
    const figuresMd = imgs
      .map((img) => {
        const alt = img.pageNumber ? `Page ${img.pageNumber}` : img.id;
        return `![${alt}](../images/${img.filename})`;
      })
      .join('\n\n');

    return {
      ...ch,
      markdown: `${ch.markdown}\n\n${figuresMd}`.trim(),
      xhtml: `${ch.xhtml}\n${figuresXhtml}`.trim(),
    };
  });
}

/**
 * Remove repetitive running headers/footers (short non-heading lines repeated >= 3 times)
 * and standalone page numbers (e.g., "12", "- 12 -", "Page 12", "Halaman 12").
 */
export function cleanRunningHeadersFooters(markdown: string): string {
  const lines = markdown.split('\n');
  const freq = new Map<string, number>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.length > 80) continue;
    const normalized = trimmed.replace(/\d+/g, '#').toLowerCase();
    freq.set(normalized, (freq.get(normalized) ?? 0) + 1);
  }

  const standalonePageNumRe =
    /^(?:[-—–•|]\s*)?(?:(?:page|pg\.?|p\.?|halaman|hal\.?)\s*)?\d{1,5}(?:\s*(?:of|\/)\s*\d{1,5})?(?:\s*[-—–•|])?$/i;

  const filtered = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (standalonePageNumRe.test(trimmed)) return false;
    if (!trimmed.startsWith('#') && trimmed.length <= 80) {
      const normalized = trimmed.replace(/\d+/g, '#').toLowerCase();
      if ((freq.get(normalized) ?? 0) >= 3) {
        return false;
      }
    }
    return true;
  });

  return filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Split a Markdown document into EPUB Chapter[] objects based on H1/H2 headings,
 * with a fallback to a single chapter if no headings exist or splitting is disabled.
 */
export function splitMarkdownIntoChapters(
  markdown: string,
  options: SplitChaptersOptions = {}
): Chapter[] {
  const {
    splitByHeadings = true,
    fallbackTitle = 'Chapter 1',
    images = [],
    totalPages,
    stripHeadersFooters = false,
  } = options;

  let cleaned = stripInvalidXmlChars(markdown).replace(/\r\n/g, '\n').trim();
  if (stripHeadersFooters) {
    cleaned = cleanRunningHeadersFooters(cleaned);
  }

  if (!cleaned) {
    const emptyChapter: Chapter = {
      id: formatChapterId(0),
      title: fallbackTitle,
      markdown: '',
      xhtml: `<p></p>`,
    };
    return injectImagesIntoChapters([emptyChapter], images, totalPages);
  }

  if (!splitByHeadings) {
    const single: Chapter = {
      id: formatChapterId(0),
      title: fallbackTitle,
      markdown: cleaned,
      xhtml: markdownToXhtml(cleaned),
    };
    return injectImagesIntoChapters([single], images, totalPages);
  }

  const lines = cleaned.split('\n');
  const sections: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } | null = null;
  let inCodeFence = false;
  let fenceMarker = '';

  for (const line of lines) {
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[2][0];
      if (!inCodeFence) {
        inCodeFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inCodeFence = false;
        fenceMarker = '';
      }
    }

    const headingMatch = !inCodeFence ? line.match(/^(#{1,2})\s+(.+?)\s*#*$/) : null;
    if (headingMatch) {
      if (current) {
        sections.push(current);
      }
      const headingTitle = headingMatch[2].trim();
      current = {
        title: headingTitle || `Chapter ${sections.length + 1}`,
        lines: [line],
      };
    } else {
      if (!current) {
        current = {
          title: fallbackTitle,
          lines: [line],
        };
      } else {
        current.lines.push(line);
      }
    }
  }

  if (current) {
    sections.push(current);
  }

  // Filter out completely empty preamble sections
  const nonEmptySections = sections.filter((s) => s.lines.join('\n').trim().length > 0);

  if (nonEmptySections.length === 0) {
    const single: Chapter = {
      id: formatChapterId(0),
      title: fallbackTitle,
      markdown: cleaned,
      xhtml: markdownToXhtml(cleaned),
    };
    return injectImagesIntoChapters([single], images, totalPages);
  }

  const chapters: Chapter[] = nonEmptySections.map((section, index) => {
    const chapterMd = section.lines.join('\n').trim();
    return {
      id: formatChapterId(index),
      title: section.title,
      markdown: chapterMd,
      xhtml: markdownToXhtml(chapterMd),
    };
  });

  return injectImagesIntoChapters(chapters, images, totalPages);
}
