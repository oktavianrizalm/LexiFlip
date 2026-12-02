import JSZip from 'jszip';
import type { BookMetadata, Chapter, ExtractedImage } from '../../types';
import { escapeXml, wrapChapterXhtml } from '../markdown';

export { parseEpubFile, EpubParseError } from './reader';
export type { ParsedEpub } from './reader';

export interface BuildEpubOptions {
  /** Book metadata (title, author, language, optional coverBlob). */
  metadata: BookMetadata;
  /** Ordered list of chapters to include in the EPUB spine and TOC. */
  chapters: Chapter[];
  /** Extracted embedded images referenced by chapters. */
  images?: ExtractedImage[];
  /** Optional cover image (falls back to metadata.coverBlob if not provided). */
  cover?: ExtractedImage;
}

/**
 * Clean, adaptive E-Ink friendly stylesheet.
 * Intentionally avoids hardcoded body colors, backgrounds, and font-sizes
 * so e-readers (Kindle, Kobo, Boox, Apple Books) retain full user control.
 */
export const EBOOK_CSS = `/* Adaptive E-Ink Friendly EPUB 3 Stylesheet */
body {
  margin: 0;
  padding: 0;
  line-height: 1.6;
  text-align: left;
  widows: 2;
  orphans: 2;
}

h1, h2, h3, h4, h5, h6 {
  line-height: 1.25;
  margin-top: 1.4em;
  margin-bottom: 0.6em;
  page-break-after: avoid;
  break-after: avoid;
}

p {
  margin-top: 0;
  margin-bottom: 0.85em;
}

img {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 1em auto;
}

figure.ebook-figure {
  margin: 1.2em 0;
  padding: 0;
  text-align: center;
  page-break-inside: avoid;
  break-inside: avoid;
}

figcaption {
  font-size: 0.9em;
  margin-top: 0.4em;
}

blockquote {
  margin: 1em 0;
  padding-left: 1em;
  border-left: 2px solid currentColor;
  font-style: italic;
}

pre, code {
  font-family: monospace;
  font-size: 0.9em;
}

pre {
  white-space: pre-wrap;
  word-wrap: break-word;
  padding: 0.75em;
  border: 1px solid currentColor;
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  margin: 1em 0;
  font-size: 0.92em;
}

th, td {
  border: 1px solid currentColor;
  padding: 0.4em 0.6em;
  text-align: left;
  vertical-align: top;
}

hr {
  border: 0;
  border-top: 1px solid currentColor;
  margin: 1.5em 0;
}

.cover-page {
  text-align: center;
  margin: 0;
  padding: 0;
}

.cover-page img {
  max-height: 95vh;
  max-width: 100%;
  margin: 0 auto;
}
`;

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatModifiedTimestamp(date: Date): string {
  // EPUB 3 requires CCYY-MM-DDThh:mm:ssZ (no fractional seconds)
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function extensionFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('svg')) return 'svg';
  return 'jpg';
}

function sanitizeManifestId(raw: string, fallbackPrefix: string, index: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned || !/^[a-zA-Z_]/.test(cleaned)) {
    return `${fallbackPrefix}-${index + 1}`;
  }
  return cleaned;
}

function buildCoverXhtml(title: string, coverFilename: string, language: string): string {
  const safeTitle = escapeXml(title);
  const safeLang = escapeXml(language || 'en');
  const src = `../images/${encodeURIComponent(coverFilename)}`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    `  <title>${safeTitle} - Cover</title>`,
    '  <link rel="stylesheet" type="text/css" href="../styles/ebook.css"/>',
    '</head>',
    '<body>',
    '  <section epub:type="cover" class="cover-page">',
    `    <img src="${src}" alt="${safeTitle}"/>`,
    '  </section>',
    '</body>',
    '</html>',
  ].join('\n');
}

function buildNavXhtml(title: string, language: string, chapters: Chapter[]): string {
  const safeTitle = escapeXml(title);
  const safeLang = escapeXml(language || 'en');

  const items = chapters
    .map(
      (ch) =>
        `        <li><a href="chapters/${encodeURIComponent(ch.id)}.xhtml">${escapeXml(ch.title)}</a></li>`
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    `  <title>${safeTitle} - Table of Contents</title>`,
    '  <link rel="stylesheet" type="text/css" href="styles/ebook.css"/>',
    '</head>',
    '<body>',
    '  <nav epub:type="toc" id="toc">',
    '    <h1>Table of Contents</h1>',
    '    <ol>',
    items,
    '    </ol>',
    '  </nav>',
    '</body>',
    '</html>',
  ].join('\n');
}

function buildContentOpf(params: {
  uuid: string;
  metadata: BookMetadata;
  chapters: Chapter[];
  images: ExtractedImage[];
  cover?: ExtractedImage;
  modified: string;
}): string {
  const { uuid, metadata, chapters, images, cover, modified } = params;
  const title = escapeXml(metadata.title?.trim() || 'Untitled Document');
  const author = escapeXml(metadata.author?.trim() || 'Unknown Author');
  const language = escapeXml(metadata.language?.trim() || 'en');

  const manifestItems: string[] = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="css" href="styles/ebook.css" media-type="text/css"/>',
  ];

  const spineItems: string[] = [];

  if (cover) {
    manifestItems.push(
      `    <item id="cover-image" href="images/${escapeXml(cover.filename)}" media-type="${escapeXml(cover.mimeType)}" properties="cover-image"/>`
    );
    manifestItems.push(
      '    <item id="cover" href="chapters/cover.xhtml" media-type="application/xhtml+xml"/>'
    );
    spineItems.push('    <itemref idref="cover"/>');
  }

  chapters.forEach((ch, idx) => {
    const id = sanitizeManifestId(ch.id, 'ch', idx);
    manifestItems.push(
      `    <item id="${escapeXml(id)}" href="chapters/${escapeXml(ch.id)}.xhtml" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`    <itemref idref="${escapeXml(id)}"/>`);
  });

  const usedIds = new Set<string>(['nav', 'css', 'cover', 'cover-image', ...chapters.map((c) => c.id)]);
  images.forEach((img, idx) => {
    let id = sanitizeManifestId(img.id, 'img', idx);
    while (usedIds.has(id)) {
      id = `${id}_${idx + 1}`;
    }
    usedIds.add(id);
    manifestItems.push(
      `    <item id="${escapeXml(id)}" href="images/${escapeXml(img.filename)}" media-type="${escapeXml(img.mimeType)}"/>`
    );
  });

  const coverMeta = cover ? '\n    <meta name="cover" content="cover-image"/>' : '';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `    <dc:identifier id="bookid">urn:uuid:${escapeXml(uuid)}</dc:identifier>`,
    `    <dc:title>${title}</dc:title>`,
    `    <dc:creator>${author}</dc:creator>`,
    `    <dc:language>${language}</dc:language>`,
    `    <meta property="dcterms:modified">${escapeXml(modified)}</meta>${coverMeta}`,
    '  </metadata>',
    '  <manifest>',
    manifestItems.join('\n'),
    '  </manifest>',
    '  <spine>',
    spineItems.join('\n'),
    '  </spine>',
    '</package>',
  ].join('\n');
}

async function resolveCoverImage(
  metadata: BookMetadata,
  explicitCover?: ExtractedImage
): Promise<ExtractedImage | undefined> {
  if (explicitCover) {
    return explicitCover;
  }
  if (metadata.coverBlob) {
    const buffer = await metadata.coverBlob.arrayBuffer();
    const mimeType = metadata.coverBlob.type || 'image/jpeg';
    const ext = extensionFromMime(mimeType);
    return {
      id: 'cover-image',
      filename: `cover.${ext}`,
      mimeType,
      data: new Uint8Array(buffer),
    };
  }
  return undefined;
}

/**
 * Generate a safe `.epub` (or `.kepub.epub` for Kobo) download filename from a book title.
 */
export function generateEpubFilename(title: string, kepub = false): string {
  const base = (title || 'ebook')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 100);
  return `${base || 'ebook'}${kepub ? '.kepub.epub' : '.epub'}`;
}

/**
 * Wrap block-level text in Kobo `koboSpan` elements for KEPUB reading statistics
 * and enhanced Kobo e-reader pagination.
 */
function applyKoboSpans(bodyXhtml: string): string {
  let paraIdx = 1;
  return bodyXhtml.replace(
    /<(p|li|blockquote)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi,
    (match, tag: string, attrs: string | undefined, inner: string) => {
      if (!inner.trim() || inner.includes('koboSpan')) {
        return match;
      }
      const id = `kobo.${paraIdx++}.1`;
      return `<${tag}${attrs ?? ''}><span class="koboSpan" id="${id}">${inner}</span></${tag}>`;
    }
  );
}

/**
 * Build a valid EPUB 3 archive as a Blob entirely client-side using JSZip.
 */
export async function buildEpub(options: BuildEpubOptions): Promise<Blob> {
  const { metadata, images = [] } = options;
  const title = metadata.title?.trim() || 'Untitled Document';
  const language = metadata.language?.trim() || 'en';

  const chapters: Chapter[] =
    options.chapters.length > 0
      ? options.chapters
      : [
          {
            id: 'ch-01',
            title,
            markdown: '',
            xhtml: '<p></p>',
          },
        ];

  const cover = await resolveCoverImage(metadata, options.cover);
  const uuid = generateUuid();
  const modified = formatModifiedTimestamp(new Date());

  const zip = new JSZip();

  // 1. mimetype MUST be the first entry and stored uncompressed (STORE)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file('META-INF/container.xml', CONTAINER_XML);

  // 3. OEBPS/styles/ebook.css
  zip.file('OEBPS/styles/ebook.css', EBOOK_CSS);

  // 4. OEBPS/nav.xhtml
  zip.file('OEBPS/nav.xhtml', buildNavXhtml(title, language, chapters));

  // 5. OEBPS/content.opf
  zip.file(
    'OEBPS/content.opf',
    buildContentOpf({
      uuid,
      metadata,
      chapters,
      images,
      cover,
      modified,
    })
  );

  // 6. Optional cover image & cover XHTML page
  if (cover) {
    zip.file(`OEBPS/images/${cover.filename}`, cover.data, { binary: true });
    zip.file(
      'OEBPS/chapters/cover.xhtml',
      buildCoverXhtml(title, cover.filename, language)
    );
  }

  // 7. Extracted images
  for (const img of images) {
    zip.file(`OEBPS/images/${img.filename}`, img.data, { binary: true });
  }

  // 8. Chapters (ensure each is a complete valid EPUB 3 XHTML document)
  for (const ch of chapters) {
    const isFullDoc = ch.xhtml.trimStart().startsWith('<?xml');
    const body = metadata.kepubFormat && !isFullDoc ? applyKoboSpans(ch.xhtml) : ch.xhtml;
    const doc = isFullDoc ? ch.xhtml : wrapChapterXhtml(ch.title, body, language);
    zip.file(`OEBPS/chapters/${ch.id}.xhtml`, doc);
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}
