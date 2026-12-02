import * as Comlink from 'comlink';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  BookMetadata,
  ConversionResult,
  ConvertProgress,
  ExtractedImage,
} from '../types';
import {
  destroyPdfDocument,
  extractEmbeddedImages,
  loadPdfDocument,
  parseDocumentToMarkdown,
  PdfParseError,
  renderCoverImage,
  renderPageForOcr,
  type ImageOptimizeOptions,
} from '../core/pdf';
import { createOcrEngine, type OcrEngine } from '../core/ocr';

let cancelled = false;
let cachedOcrEngine: OcrEngine | null = null;

/**
 * Parse a 1-based page range string like "5-240" or "1-10, 15, 20-25" into sorted unique page numbers.
 * Returns all pages [1..totalPages] if empty or invalid.
 */
function parsePageRange(rangeStr: string | undefined, totalPages: number): number[] {
  const trimmed = (rangeStr || '').trim();
  if (!trimmed) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>();
  for (const part of trimmed.split(',')) {
    const segment = part.trim();
    if (!segment) continue;
    const dashMatch = segment.match(/^(\d+)\s*-\s*(\d+)$/);
    if (dashMatch) {
      const start = Math.max(1, Math.min(totalPages, Number(dashMatch[1])));
      const end = Math.max(1, Math.min(totalPages, Number(dashMatch[2])));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let p = lo; p <= hi; p++) pages.add(p);
    } else if (/^\d+$/.test(segment)) {
      const p = Number(segment);
      if (p >= 1 && p <= totalPages) pages.add(p);
    }
  }
  if (pages.size === 0) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  return Array.from(pages).sort((a, b) => a - b);
}

function isPdfBytes(bytes: Uint8Array, filename?: string): boolean {
  if ((filename || '').toLowerCase().endsWith('.pdf')) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function ensureNotCancelled(): void {
  if (cancelled) {
    throw new Error('Konversi dibatalkan oleh pengguna.');
  }
}

function getOcrEngine(): OcrEngine {
  if (!cachedOcrEngine) {
    cachedOcrEngine = createOcrEngine('tesseract');
  }
  return cachedOcrEngine;
}

async function reportProgress(
  onProgress: ((p: ConvertProgress) => void) | undefined,
  progress: ConvertProgress,
): Promise<void> {
  if (!onProgress) return;
  await onProgress(progress);
}

const workerApi = {
  /**
   * Request cancellation of the currently running conversion.
   */
  cancelConversion(): void {
    cancelled = true;
  },

  /**
   * Release cached OCR worker resources.
   */
  async dispose(): Promise<void> {
    if (cachedOcrEngine) {
      await cachedOcrEngine.terminate();
      cachedOcrEngine = null;
    }
  },

  /**
   * 100% client-side PDF conversion pipeline:
   * 1. Try fast text extraction via @firecrawl/anydoc-wasm.
   * 2. On NeedsOcr, fall back to pdfjs-dist page rendering + local Tesseract OCR.
   * 3. Render cover (page 1) and extract/optimize embedded images for E-Ink.
   */
  async convertPdf(
    fileBytes: Uint8Array,
    metadata: BookMetadata,
    onProgress?: (p: ConvertProgress) => void,
    filename?: string,
  ): Promise<ConversionResult> {
    cancelled = false;
    let pdfDoc: PDFDocumentProxy | null = null;
    const isPdf = isPdfBytes(fileBytes, filename);

    const imageOptions: ImageOptimizeOptions = {
      maxWidth: metadata.maxImageWidth || 1200,
      grayscale: Boolean(metadata.grayscaleImages),
      quality: 0.82,
      format: 'image/jpeg',
    };

    try {
      await reportProgress(onProgress, {
        stage: 'parsing',
        message: isPdf
          ? 'Extracting PDF text locally...'
          : 'Converting document to Markdown locally...',
        percent: 5,
      });

      let markdown = '';
      let usedOcr = false;

      try {
        markdown = await parseDocumentToMarkdown(fileBytes, filename);
        ensureNotCancelled();
      } catch (err) {
        if (isPdf && err instanceof PdfParseError && err.code === 'NeedsOcr') {
          usedOcr = true;
          ensureNotCancelled();

          pdfDoc = await loadPdfDocument(fileBytes);
          const totalPages = pdfDoc.numPages;
          const targetPages = parsePageRange(metadata.pageRange, totalPages);
          const ocrScale = metadata.ocrQuality === 'accurate' ? 2.5 : 1.5;

          await reportProgress(onProgress, {
            stage: 'ocr',
            message: `Scanned PDF detected (${targetPages.length}/${totalPages} pages). Initializing local OCR (${metadata.ocrLanguage || 'eng'})...`,
            percent: 10,
            currentPage: 0,
            totalPages: targetPages.length,
          });

          const ocrEngine = getOcrEngine();
          await ocrEngine.init(metadata.ocrLanguage || 'eng');
          ensureNotCancelled();

          const pageMarkdowns: string[] = [];

          for (let idx = 0; idx < targetPages.length; idx++) {
            const pageNum = targetPages[idx];
            ensureNotCancelled();

            await reportProgress(onProgress, {
              stage: 'ocr',
              message: `Running local OCR (${metadata.ocrQuality || 'fast'}) on page ${pageNum}...`,
              percent: Math.round(12 + (idx / Math.max(1, targetPages.length)) * 58),
              currentPage: idx + 1,
              totalPages: targetPages.length,
            });

            const pageBlob = await renderPageForOcr(pdfDoc, pageNum, ocrScale);
            ensureNotCancelled();

            const pageText = await ocrEngine.recognizePage(
              pageBlob,
              pageNum,
              totalPages,
              (ocrProg) => {
                const pageBase = 12 + (idx / Math.max(1, targetPages.length)) * 58;
                const pageSpan = 58 / Math.max(1, targetPages.length);
                const percent = Math.min(
                  70,
                  Math.round(pageBase + ocrProg.progress * pageSpan),
                );
                void reportProgress(onProgress, {
                  stage: 'ocr',
                  message: `OCR page ${pageNum} (${Math.round(ocrProg.progress * 100)}%)...`,
                  percent,
                  currentPage: idx + 1,
                  totalPages: targetPages.length,
                });
              },
            );

            if (pageText) {
              pageMarkdowns.push(pageText);
            }
          }

          markdown = pageMarkdowns.join('\n\n');
        } else {
          const message =
            err instanceof PdfParseError
              ? err.userMessage
              : err instanceof Error
                ? err.message
                : 'Failed to process document.';
          await reportProgress(onProgress, {
            stage: 'error',
            message,
            percent: 0,
          });
          throw new Error(message);
        }
      }

      ensureNotCancelled();

      if (!isPdf) {
        await reportProgress(onProgress, {
          stage: 'building-epub',
          message: 'Document extracted, building EPUB 3...',
          percent: 95,
        });
        return {
          markdown,
          chapters: [],
          images: [],
          cover: undefined,
          usedOcr: false,
          pageCount: 1,
        };
      }

      if (!pdfDoc) {
        pdfDoc = await loadPdfDocument(fileBytes);
      }

      const pageCount = pdfDoc.numPages;
      const allowedPages = new Set(parsePageRange(metadata.pageRange, pageCount));

      await reportProgress(onProgress, {
        stage: 'extracting-images',
        message: 'Rendering page 1 cover & optimizing images for E-Ink...',
        percent: 72,
        currentPage: 1,
        totalPages: pageCount,
      });

      let cover: ExtractedImage | undefined;
      try {
        cover = await renderCoverImage(pdfDoc, imageOptions);
      } catch {
        cover = undefined;
      }

      ensureNotCancelled();

      let images: ExtractedImage[] = [];
      if (!usedOcr) {
        const extracted = await extractEmbeddedImages(
          pdfDoc,
          imageOptions,
          (currentPage, totalPages) => {
            const percent = Math.min(
              92,
              Math.round(75 + (currentPage / Math.max(1, totalPages)) * 17),
            );
            void reportProgress(onProgress, {
              stage: 'extracting-images',
              message: `Extracting images · page ${currentPage}/${totalPages}...`,
              percent,
              currentPage,
              totalPages,
            });
          },
          () => cancelled,
        );
        images = extracted.filter(
          (img) => img.pageNumber === undefined || allowedPages.has(img.pageNumber),
        );
      }

      ensureNotCancelled();

      await reportProgress(onProgress, {
        stage: 'building-epub',
        message: 'Ekstraksi PDF selesai, menyiapkan bab dan kemasan EPUB...',
        percent: 95,
        currentPage: pageCount,
        totalPages: pageCount,
      });

      return {
        markdown,
        chapters: [],
        images,
        cover,
        usedOcr,
        pageCount,
      };
    } catch (err) {
      const message =
        err instanceof PdfParseError
          ? err.userMessage
          : err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat mengonversi PDF.';
      await reportProgress(onProgress, {
        stage: 'error',
        message,
        percent: 0,
      });
      throw err;
    } finally {
      if (pdfDoc) {
        await destroyPdfDocument(pdfDoc);
        pdfDoc = null;
      }
    }
  },
};

export type ConvertWorkerApi = typeof workerApi;

Comlink.expose(workerApi);
