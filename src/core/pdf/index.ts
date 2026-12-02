import initAnydocWasm, {
  toMarkdownBytes,
  type ConvertErrorCode,
  type NeedsOcrError,
} from '@firecrawl/anydoc-wasm';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { ExtractedImage } from '../../types';

// Configure PDF.js worker cleanly for Vite (works in both main thread and Web Worker)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export type PdfParseErrorCode =
  | 'NeedsOcr'
  | 'Encrypted'
  | 'Malformed'
  | 'ResourceLimit'
  | 'Unsupported'
  | 'MissingPart'
  | 'Unknown';

export class PdfParseError extends Error {
  readonly code: PdfParseErrorCode;
  readonly userMessage: string;
  readonly pages?: number[];
  readonly pageCount?: number;

  constructor(
    code: PdfParseErrorCode,
    userMessage: string,
    options?: { cause?: unknown; pages?: number[]; pageCount?: number },
  ) {
    super(userMessage);
    this.name = 'PdfParseError';
    this.code = code;
    this.userMessage = userMessage;
    this.pages = options?.pages;
    this.pageCount = options?.pageCount;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

let anydocInitPromise: Promise<unknown> | null = null;

/**
 * Initialize the @firecrawl/anydoc-wasm module once per worker/thread.
 */
export async function initAnydoc(): Promise<void> {
  if (!anydocInitPromise) {
    anydocInitPromise = initAnydocWasm();
  }
  await anydocInitPromise;
}

function mapAnydocError(err: unknown): PdfParseError {
  if (err instanceof PdfParseError) {
    return err;
  }

  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: ConvertErrorCode }).code
      : undefined;

  switch (rawCode) {
    case 'needsOcr': {
      const ocrErr = err as NeedsOcrError;
      return new PdfParseError(
        'NeedsOcr',
        'PDF ini berisi halaman hasil scan/gambar dan memerlukan OCR lokal.',
        {
          cause: err,
          pages: Array.isArray(ocrErr.pages) ? ocrErr.pages : undefined,
          pageCount: typeof ocrErr.pageCount === 'number' ? ocrErr.pageCount : undefined,
        },
      );
    }
    case 'encrypted':
      return new PdfParseError(
        'Encrypted',
        'File PDF dilindungi kata sandi (terenkripsi). Hapus proteksi password terlebih dahulu sebelum mengonversi.',
        { cause: err },
      );
    case 'malformed':
      return new PdfParseError(
        'Malformed',
        'Struktur file PDF rusak atau tidak valid sehingga tidak dapat dibaca.',
        { cause: err },
      );
    case 'resourceLimit':
      return new PdfParseError(
        'ResourceLimit',
        'File PDF terlalu besar atau terlalu kompleks untuk diproses di batas memori aman.',
        { cause: err },
      );
    case 'unsupported':
      return new PdfParseError(
        'Unsupported',
        'Format file tidak didukung. Pastikan Anda mengunggah file .pdf yang valid.',
        { cause: err },
      );
    case 'missingPart':
      return new PdfParseError(
        'MissingPart',
        'File PDF tidak memiliki bagian konten utama yang dapat diekstrak.',
        { cause: err },
      );
    default: {
      const msg = err instanceof Error ? err.message : String(err);
      return new PdfParseError(
        'Unknown',
        `Gagal memproses PDF: ${msg || 'Terjadi kesalahan tidak dikenal.'}`,
        { cause: err },
      );
    }
  }
}

/**
 * Parse a text-based PDF into Markdown locally via @firecrawl/anydoc-wasm.
 * Throws PdfParseError (including code 'NeedsOcr' for scanned PDFs).
 */
export async function parsePdfToMarkdown(bytes: Uint8Array): Promise<string> {
  await initAnydoc();
  try {
    return toMarkdownBytes(bytes, 'pdf');
  } catch (err) {
    throw mapAnydocError(err);
  }
}

/**
 * Parse any supported document (PDF, DOCX, DOC, RTF, ODT, PPTX, PPT, MD, TXT)
 * into Markdown locally via @firecrawl/anydoc-wasm or UTF-8 decoding.
 */
export async function parseDocumentToMarkdown(
  bytes: Uint8Array,
  filename?: string,
): Promise<string> {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  await initAnydoc();
  try {
    // Let anydoc-wasm auto-detect format from magic bytes (works for PDF, DOCX, DOC, RTF, ODT, PPTX, etc.)
    return toMarkdownBytes(bytes);
  } catch (err) {
    throw mapAnydocError(err);
  }
}

export interface ImageOptimizeOptions {
  /** Maximum width in pixels (e.g., 1000 or 1200). */
  maxWidth: number;
  /** Convert image to E-Ink friendly grayscale. */
  grayscale: boolean;
  /** JPEG/WebP quality (0.0 - 1.0). Defaults to 0.82. */
  quality?: number;
  /** Output MIME type. Defaults to 'image/jpeg'. */
  format?: 'image/jpeg' | 'image/webp';
}

/**
 * Resize and optionally grayscale an OffscreenCanvas for E-Ink e-readers.
 */
export async function optimizeCanvasImage(
  source: OffscreenCanvas,
  options: ImageOptimizeOptions,
): Promise<{ data: Uint8Array; mimeType: string }> {
  const maxWidth = Math.max(200, options.maxWidth || 1200);
  const quality = options.quality ?? 0.82;
  const format = options.format ?? 'image/jpeg';

  let targetWidth = source.width;
  let targetHeight = source.height;

  if (targetWidth > maxWidth) {
    const ratio = maxWidth / targetWidth;
    targetWidth = Math.round(targetWidth * ratio);
    targetHeight = Math.max(1, Math.round(targetHeight * ratio));
  }

  const outCanvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat 2D context pada OffscreenCanvas.');
  }

  // Fill white background for JPEG transparency safety
  if (format === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }

  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

  if (options.grayscale) {
    const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const pixels = imgData.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const lum = Math.round(
        0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2],
      );
      pixels[i] = lum;
      pixels[i + 1] = lum;
      pixels[i + 2] = lum;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  const blob = await outCanvas.convertToBlob({ type: format, quality });
  const buffer = await blob.arrayBuffer();
  return {
    data: new Uint8Array(buffer),
    mimeType: format,
  };
}

/**
 * Load a PDF document via pdfjs-dist. Always call destroyPdfDocument(doc) when done.
 */
export async function loadPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  // Clone bytes so pdf.js worker transfer never detaches the caller's Uint8Array
  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
  });
  return loadingTask.promise;
}

/**
 * Clean up and release all PDF.js document resources and worker memory.
 */
export async function destroyPdfDocument(doc: PDFDocumentProxy): Promise<void> {
  try {
    await doc.cleanup();
  } catch {
    // Ignore cleanup errors during teardown
  }
  const destroyable = doc as unknown as { destroy?: () => Promise<void> };
  if (typeof destroyable.destroy === 'function') {
    await destroyable.destroy();
  }
}

/**
 * Render a single PDF page to an OffscreenCanvas.
 */
export async function renderPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  scale = 1.5,
): Promise<OffscreenCanvas> {
  const page: PDFPageProxy = await doc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.floor(viewport.width));
    const height = Math.max(1, Math.floor(viewport.height));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error(`Gagal membuat 2D context untuk halaman ${pageNumber}.`);
    }

    // White background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    await page.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
      canvas: canvas as unknown as HTMLCanvasElement,
    }).promise;

    return canvas;
  } finally {
    page.cleanup();
  }
}

/**
 * Render page 1 of a PDF as an optimized EPUB cover image.
 */
export async function renderCoverImage(
  doc: PDFDocumentProxy,
  options: ImageOptimizeOptions,
): Promise<ExtractedImage> {
  const canvas = await renderPageToCanvas(doc, 1, 1.5);
  const { data, mimeType } = await optimizeCanvasImage(canvas, options);
  const ext = mimeType === 'image/webp' ? 'webp' : 'jpg';
  return {
    id: 'cover-image',
    filename: `cover.${ext}`,
    mimeType,
    data,
    pageNumber: 1,
  };
}

/**
 * Render a scanned PDF page to a high-resolution PNG Blob suitable for local OCR.
 */
export async function renderPageForOcr(
  doc: PDFDocumentProxy,
  pageNumber: number,
  scale = 2.0,
): Promise<Blob> {
  const canvas = await renderPageToCanvas(doc, pageNumber, scale);
  return canvas.convertToBlob({ type: 'image/png' });
}

interface PdfJsImageObject {
  width: number;
  height: number;
  data?: Uint8ClampedArray | Uint8Array;
  bitmap?: ImageBitmap;
  kind?: number;
}

function getPageObjectSafe(
  page: PDFPageProxy,
  name: string,
  timeoutMs = 1500,
): Promise<PdfJsImageObject | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      page.objs.get(name, (obj: unknown) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve((obj as PdfJsImageObject) ?? null);
        }
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

function pdfImageToCanvas(imgObj: PdfJsImageObject): OffscreenCanvas | null {
  const { width, height, bitmap, data } = imgObj;
  if (!width || !height || width < 48 || height < 48) {
    return null;
  }

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (bitmap) {
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas;
  }

  if (!data) return null;

  const pixelCount = width * height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);

  if (data.length === pixelCount * 4) {
    rgba.set(data);
  } else if (data.length === pixelCount * 3) {
    for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
      rgba[j] = data[i];
      rgba[j + 1] = data[i + 1];
      rgba[j + 2] = data[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (data.length === pixelCount) {
    for (let i = 0, j = 0; i < data.length; i += 1, j += 4) {
      const v = data[i];
      rgba[j] = v;
      rgba[j + 1] = v;
      rgba[j + 2] = v;
      rgba[j + 3] = 255;
    }
  } else {
    return null;
  }

  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  return canvas;
}

/**
 * Extract embedded raster images from all PDF pages and optimize them for E-Ink.
 */
export async function extractEmbeddedImages(
  doc: PDFDocumentProxy,
  options: ImageOptimizeOptions,
  onProgress?: (currentPage: number, totalPages: number) => void,
  isCancelled?: () => boolean,
): Promise<ExtractedImage[]> {
  const extracted: ExtractedImage[] = [];
  const seenNames = new Set<string>();
  const totalPages = doc.numPages;
  let imageCounter = 1;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    if (isCancelled?.()) {
      break;
    }
    onProgress?.(pageNum, totalPages);

    const page = await doc.getPage(pageNum);
    try {
      const opList = await page.getOperatorList();
      const pageImageNames: string[] = [];

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        if (fn === pdfjsLib.OPS.paintImageXObject) {
          const imgName = opList.argsArray[i]?.[0];
          if (typeof imgName === 'string' && !seenNames.has(imgName)) {
            seenNames.add(imgName);
            pageImageNames.push(imgName);
          }
        }
      }

      for (const imgName of pageImageNames) {
        if (isCancelled?.()) break;
        const imgObj = await getPageObjectSafe(page, imgName);
        if (!imgObj) continue;

        const canvas = pdfImageToCanvas(imgObj);
        if (!canvas) continue;

        const { data, mimeType } = await optimizeCanvasImage(canvas, options);
        const ext = mimeType === 'image/webp' ? 'webp' : 'jpg';
        const padded = String(imageCounter).padStart(3, '0');
        extracted.push({
          id: `img-${padded}`,
          filename: `img-${padded}.${ext}`,
          mimeType,
          data,
          pageNumber: pageNum,
        });
        imageCounter++;
      }
    } finally {
      page.cleanup();
    }
  }

  return extracted;
}
