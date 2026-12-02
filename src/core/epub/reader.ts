import JSZip from 'jszip';
import type { Chapter, ExtractedImage } from '../../types';

export interface ParsedEpub {
  title: string;
  author: string;
  language: string;
  chapters: Chapter[];
  images: ExtractedImage[];
  cover?: ExtractedImage;
}

export class EpubParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EpubParseError';
  }
}

interface ManifestItem {
  id: string;
  href: string;
  fullPath: string;
  mediaType: string;
  properties: string[];
}

function getDirname(zipPath: string): string {
  const idx = zipPath.lastIndexOf('/');
  return idx === -1 ? '' : zipPath.slice(0, idx + 1);
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function stripFragmentAndQuery(href: string): string {
  return href.split('#')[0].split('?')[0];
}

/**
 * Resolve a relative href against a POSIX directory path inside a ZIP archive.
 */
function resolveZipPath(baseDir: string, relativeHref: string): string {
  const cleanHref = safeDecodeUri(stripFragmentAndQuery(relativeHref.trim()));
  if (!cleanHref) return '';

  const combined = cleanHref.startsWith('/') ? cleanHref.slice(1) : `${baseDir}${cleanHref}`;
  const segments = combined.split('/');
  const resolved: string[] = [];

  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }

  return resolved.join('/');
}

function findZipFile(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const direct = zip.file(targetPath);
  if (direct) return direct;

  const decoded = safeDecodeUri(targetPath);
  const byDecoded = zip.file(decoded);
  if (byDecoded) return byDecoded;

  // Case-insensitive fallback for non-compliant archives
  const lowerTarget = decoded.toLowerCase();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir && name.toLowerCase() === lowerTarget) {
      return entry;
    }
  }
  return null;
}

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new EpubParseError('Struktur XML di dalam file EPUB tidak valid atau rusak.');
  }
  return doc;
}

function parseHtmlOrXhtml(content: string): Document {
  const parser = new DOMParser();
  const xhtmlDoc = parser.parseFromString(content, 'application/xhtml+xml');
  if (!xhtmlDoc.querySelector('parsererror') && xhtmlDoc.body) {
    return xhtmlDoc;
  }
  return parser.parseFromString(content, 'text/html');
}

function getMetadataText(metadataEl: Element | null, localName: string): string {
  if (!metadataEl) return '';
  const all = metadataEl.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName) {
      const text = el.textContent?.trim();
      if (text) return text;
    }
  }
  return '';
}

function isFontObfuscationAlgorithm(alg: string): boolean {
  return (
    alg === 'http://www.idpf.org/2008/embedding' ||
    alg === 'http://ns.adobe.com/pdf/enc#RC'
  );
}

async function checkDrmEncryption(zip: JSZip): Promise<void> {
  const encFile = findZipFile(zip, 'META-INF/encryption.xml');
  if (!encFile) return;

  try {
    const xml = await encFile.async('text');
    const doc = parseXml(xml);
    const encDataNodes = doc.getElementsByTagName('*');
    for (let i = 0; i < encDataNodes.length; i++) {
      const node = encDataNodes[i];
      if (node.localName !== 'EncryptedData') continue;

      let alg = '';
      const children = node.getElementsByTagName('*');
      for (let j = 0; j < children.length; j++) {
        if (children[j].localName === 'EncryptionMethod') {
          alg = children[j].getAttribute('Algorithm') ?? '';
          break;
        }
      }

      if (!isFontObfuscationAlgorithm(alg)) {
        throw new EpubParseError(
          'File EPUB ini terenkripsi atau dilindungi DRM sehingga tidak dapat dibaca.'
        );
      }
    }
  } catch (err) {
    if (err instanceof EpubParseError) throw err;
    // Ignore malformed encryption.xml if it doesn't block reading
  }
}

async function parseTocTitles(
  zip: JSZip,
  manifestById: Map<string, ManifestItem>,
  spineTocId: string | null
): Promise<Map<string, string>> {
  const titleMap = new Map<string, string>();

  // 1. Try EPUB 3 nav.xhtml
  let navItem: ManifestItem | undefined;
  for (const item of manifestById.values()) {
    if (item.properties.includes('nav')) {
      navItem = item;
      break;
    }
  }

  if (navItem) {
    const navFile = findZipFile(zip, navItem.fullPath);
    if (navFile) {
      try {
        const navText = await navFile.async('text');
        const navDoc = parseHtmlOrXhtml(navText);
        const navDir = getDirname(navItem.fullPath);

        const navElements = Array.from(navDoc.getElementsByTagName('nav'));
        const tocNav =
          navElements.find((n) => {
            const epubType = n.getAttribute('epub:type') ?? n.getAttribute('type') ?? '';
            return epubType.split(/\s+/).includes('toc');
          }) ?? navElements[0];

        if (tocNav) {
          const links = Array.from(tocNav.getElementsByTagName('a'));
          for (const link of links) {
            const href = link.getAttribute('href');
            const label = link.textContent?.replace(/\s+/g, ' ').trim();
            if (href && label) {
              const resolved = resolveZipPath(navDir, href);
              if (resolved && !titleMap.has(resolved)) {
                titleMap.set(resolved, label);
              }
            }
          }
        }
      } catch {
        // Fallback to NCX or chapter headings
      }
    }
  }

  if (titleMap.size > 0) {
    return titleMap;
  }

  // 2. Try EPUB 2 toc.ncx
  let ncxItem = spineTocId ? manifestById.get(spineTocId) : undefined;
  if (!ncxItem) {
    for (const item of manifestById.values()) {
      if (item.mediaType === 'application/x-dtbncx+xml') {
        ncxItem = item;
        break;
      }
    }
  }

  if (ncxItem) {
    const ncxFile = findZipFile(zip, ncxItem.fullPath);
    if (ncxFile) {
      try {
        const ncxText = await ncxFile.async('text');
        const ncxDoc = parseXml(ncxText);
        const ncxDir = getDirname(ncxItem.fullPath);
        const navPoints = Array.from(ncxDoc.getElementsByTagName('*')).filter(
          (el) => el.localName === 'navPoint'
        );

        for (const np of navPoints) {
          let label = '';
          let src = '';
          const descendants = np.getElementsByTagName('*');
          for (let i = 0; i < descendants.length; i++) {
            const d = descendants[i];
            if (!label && d.localName === 'text') {
              label = d.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            } else if (!src && d.localName === 'content') {
              src = d.getAttribute('src') ?? '';
            }
            if (label && src) break;
          }
          if (label && src) {
            const resolved = resolveZipPath(ncxDir, src);
            if (resolved && !titleMap.has(resolved)) {
              titleMap.set(resolved, label);
            }
          }
        }
      } catch {
        // Fallback to chapter headings
      }
    }
  }

  return titleMap;
}

function getUniqueImageFilename(fullPath: string, usedNames: Set<string>): string {
  const parts = fullPath.split('/');
  const rawBase = parts[parts.length - 1] || 'image.jpg';
  const cleanBase = rawBase.replace(/[^a-zA-Z0-9._-]/g, '_');

  if (!usedNames.has(cleanBase)) {
    usedNames.add(cleanBase);
    return cleanBase;
  }

  const dotIdx = cleanBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? cleanBase.slice(0, dotIdx) : cleanBase;
  const ext = dotIdx > 0 ? cleanBase.slice(dotIdx) : '';

  let counter = 2;
  let candidate = `${stem}_${counter}${ext}`;
  while (usedNames.has(candidate)) {
    counter++;
    candidate = `${stem}_${counter}${ext}`;
  }
  usedNames.add(candidate);
  return candidate;
}

/**
 * Parse an EPUB 2 or EPUB 3 file 100% client-side using JSZip + DOMParser.
 */
export async function parseEpubFile(input: File | Uint8Array): Promise<ParsedEpub> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    throw new EpubParseError(
      'File bukan arsip EPUB/ZIP yang valid atau file rusak.'
    );
  }

  // Check for DRM encryption
  await checkDrmEncryption(zip);

  // 1. Read META-INF/container.xml
  const containerFile = findZipFile(zip, 'META-INF/container.xml');
  if (!containerFile) {
    throw new EpubParseError(
      'Struktur EPUB tidak valid: META-INF/container.xml tidak ditemukan.'
    );
  }

  const containerXml = await containerFile.async('text');
  const containerDoc = parseXml(containerXml);
  const rootfiles = Array.from(containerDoc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'rootfile'
  );
  const opfPathRaw = rootfiles[0]?.getAttribute('full-path')?.trim();

  if (!opfPathRaw) {
    throw new EpubParseError(
      'Struktur EPUB tidak valid: lokasi file paket OPF tidak ditemukan di container.xml.'
    );
  }

  const opfPath = resolveZipPath('', opfPathRaw);
  const opfFile = findZipFile(zip, opfPath);
  if (!opfFile) {
    throw new EpubParseError(
      `Struktur EPUB tidak valid: file paket OPF (${opfPath}) tidak ditemukan.`
    );
  }

  const opfDir = getDirname(opfPath);
  const opfXml = await opfFile.async('text');
  const opfDoc = parseXml(opfXml);

  // 2. Parse metadata
  const metadataEl =
    Array.from(opfDoc.getElementsByTagName('*')).find((el) => el.localName === 'metadata') ??
    null;

  const fallbackName =
    input instanceof File ? input.name.replace(/\.epub$/i, '') : 'Tanpa Judul';
  const title = getMetadataText(metadataEl, 'title') || fallbackName;
  const author = getMetadataText(metadataEl, 'creator') || 'Penulis Tidak Diketahui';
  const language = getMetadataText(metadataEl, 'language') || 'en';

  // EPUB 2 cover meta id
  let epub2CoverId: string | null = null;
  if (metadataEl) {
    const metas = Array.from(metadataEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'meta'
    );
    const coverMeta = metas.find((m) => m.getAttribute('name') === 'cover');
    epub2CoverId = coverMeta?.getAttribute('content')?.trim() ?? null;
  }

  // 3. Parse manifest
  const manifestById = new Map<string, ManifestItem>();
  const manifestEl = Array.from(opfDoc.getElementsByTagName('*')).find(
    (el) => el.localName === 'manifest'
  );

  if (manifestEl) {
    const items = Array.from(manifestEl.getElementsByTagName('*')).filter(
      (el) => el.localName === 'item'
    );
    for (const item of items) {
      const id = item.getAttribute('id')?.trim();
      const href = item.getAttribute('href')?.trim();
      const mediaType = item.getAttribute('media-type')?.trim() ?? '';
      const propsAttr = item.getAttribute('properties')?.trim() ?? '';
      if (!id || !href) continue;

      manifestById.set(id, {
        id,
        href,
        fullPath: resolveZipPath(opfDir, href),
        mediaType,
        properties: propsAttr ? propsAttr.split(/\s+/) : [],
      });
    }
  }

  // 4. Extract images & identify cover
  const images: ExtractedImage[] = [];
  const imagePathToFilename = new Map<string, string>();
  const usedFilenames = new Set<string>();
  let cover: ExtractedImage | undefined;

  for (const item of manifestById.values()) {
    if (!item.mediaType.toLowerCase().startsWith('image/')) continue;

    const imgFile = findZipFile(zip, item.fullPath);
    if (!imgFile) continue;

    const data = await imgFile.async('uint8array');
    const filename = getUniqueImageFilename(item.fullPath, usedFilenames);
    const extracted: ExtractedImage = {
      id: item.id,
      filename,
      mimeType: item.mediaType,
      data,
    };

    imagePathToFilename.set(item.fullPath, filename);
    imagePathToFilename.set(item.fullPath.toLowerCase(), filename);

    const isCover =
      item.properties.includes('cover-image') ||
      (epub2CoverId !== null && item.id === epub2CoverId);

    if (isCover && !cover) {
      cover = extracted;
    } else {
      images.push(extracted);
    }
  }

  // 5. Parse spine & TOC titles
  const spineEl = Array.from(opfDoc.getElementsByTagName('*')).find(
    (el) => el.localName === 'spine'
  );
  const spineTocId = spineEl?.getAttribute('toc')?.trim() ?? null;
  const tocTitles = await parseTocTitles(zip, manifestById, spineTocId);

  const spineItemRefs = spineEl
    ? Array.from(spineEl.getElementsByTagName('*')).filter((el) => el.localName === 'itemref')
    : [];

  const chapters: Chapter[] = [];

  for (let i = 0; i < spineItemRefs.length; i++) {
    const idref = spineItemRefs[i].getAttribute('idref')?.trim();
    if (!idref) continue;

    const manifestItem = manifestById.get(idref);
    if (!manifestItem) continue;

    const chapterFile = findZipFile(zip, manifestItem.fullPath);
    if (!chapterFile) continue;

    const rawContent = await chapterFile.async('text');
    const doc = parseHtmlOrXhtml(rawContent);
    const chapterDir = getDirname(manifestItem.fullPath);

    // Strip scripts and styles for safe, clean E-Ink rendering
    doc.querySelectorAll('script, style, link[rel="stylesheet"]').forEach((el) => el.remove());

    // Normalize <img src> and SVG <image href/xlink:href> to ../images/<filename>
    doc.querySelectorAll('img').forEach((imgEl) => {
      const src = imgEl.getAttribute('src');
      if (!src || src.startsWith('data:') || src.startsWith('http://') || src.startsWith('https://')) {
        return;
      }
      const resolved = resolveZipPath(chapterDir, src);
      const mapped =
        imagePathToFilename.get(resolved) ?? imagePathToFilename.get(resolved.toLowerCase());
      if (mapped) {
        imgEl.setAttribute('src', `../images/${mapped}`);
      }
    });

    doc.querySelectorAll('image').forEach((svgImgEl) => {
      const href =
        svgImgEl.getAttribute('href') ?? svgImgEl.getAttribute('xlink:href');
      if (!href || href.startsWith('data:')) return;
      const resolved = resolveZipPath(chapterDir, href);
      const mapped =
        imagePathToFilename.get(resolved) ?? imagePathToFilename.get(resolved.toLowerCase());
      if (mapped) {
        svgImgEl.setAttribute('href', `../images/${mapped}`);
        if (svgImgEl.hasAttribute('xlink:href')) {
          svgImgEl.setAttribute('xlink:href', `../images/${mapped}`);
        }
      }
    });

    const body = doc.body;
    const bodyHtml = body ? body.innerHTML.trim() : rawContent.trim();
    const plainText = body?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

    const headingTitle =
      body?.querySelector('h1, h2, h3')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const docTitle = doc.title?.replace(/\s+/g, ' ').trim() ?? '';
    const tocTitle = tocTitles.get(manifestItem.fullPath) ?? '';

    const chapterTitle =
      tocTitle || headingTitle || docTitle || `Bab ${chapters.length + 1}`;

    chapters.push({
      id: `ch-${String(chapters.length + 1).padStart(2, '0')}`,
      title: chapterTitle,
      markdown: plainText,
      xhtml: bodyHtml,
    });
  }

  if (chapters.length === 0) {
    throw new EpubParseError(
      'Tidak ada konten bab yang dapat dibaca di dalam file EPUB ini.'
    );
  }

  return {
    title,
    author,
    language,
    chapters,
    images,
    cover,
  };
}
