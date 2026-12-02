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
  parsePdfToMarkdown,
  PdfParseError,
  renderCoverImage,
  renderPageForOcr,
  type ImageOptimizeOptions,
} from '../core/pdf';
import { createOcrEngine, type OcrEngine } from '../core/ocr';

let cancelled = false;
let cachedOcrEngine: OcrEngine | null = null;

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
  ): Promise<ConversionResult> {
    cancelled = false;
    let pdfDoc: PDFDocumentProxy | null = null;

    const imageOptions: ImageOptimizeOptions = {
      maxWidth: metadata.maxImageWidth || 1200,
      grayscale: Boolean(metadata.grayscaleImages),
      quality: 0.82,
      format: 'image/jpeg',
    };

    try {
      await reportProgress(onProgress, {
        stage: 'parsing',
        message: 'Menganalisis dan mengekstrak teks PDF secara lokal...',
        percent: 5,
      });

      let markdown = '';
      let usedOcr = false;

      try {
        markdown = await parsePdfToMarkdown(fileBytes);
        ensureNotCancelled();
      } catch (err) {
        if (err instanceof PdfParseError && err.code === 'NeedsOcr') {
          usedOcr = true;
          ensureNotCancelled();

          pdfDoc = await loadPdfDocument(fileBytes);
          const totalPages = pdfDoc.numPages;

          await reportProgress(onProgress, {
            stage: 'ocr',
            message: `PDF hasil scan terdeteksi (${totalPages} halaman). Menyiapkan OCR lokal (${metadata.ocrLanguage || 'eng'})...`,
            percent: 10,
            currentPage: 0,
            totalPages,
          });

          const ocrEngine = getOcrEngine();
          await ocrEngine.init(metadata.ocrLanguage || 'eng');
          ensureNotCancelled();

          const pageMarkdowns: string[] = [];

          for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
            ensureNotCancelled();

            await reportProgress(onProgress, {
              stage: 'ocr',
              message: `Menjalankan OCR lokal pada halaman ${pageNum} dari ${totalPages}...`,
              percent: Math.round(12 + ((pageNum - 1) / totalPages) * 58),
              currentPage: pageNum,
              totalPages,
            });

            const pageBlob = await renderPageForOcr(pdfDoc, pageNum, 2.0);
            ensureNotCancelled();

            const pageText = await ocrEngine.recognizePage(
              pageBlob,
              pageNum,
              totalPages,
              (ocrProg) => {
                const pageBase = 12 + ((pageNum - 1) / totalPages) * 58;
                const pageSpan = 58 / totalPages;
                const percent = Math.min(
                  70,
                  Math.round(pageBase + ocrProg.progress * pageSpan),
                );
                void reportProgress(onProgress, {
                  stage: 'ocr',
                  message: `OCR halaman ${pageNum}/${totalPages} (${Math.round(ocrProg.progress * 100)}%)...`,
                  percent,
                  currentPage: pageNum,
                  totalPages,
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
                : 'Gagal memproses file PDF.';
          await reportProgress(onProgress, {
            stage: 'error',
            message,
            percent: 0,
          });
          throw new Error(message);
        }
      }

      ensureNotCancelled();

      if (!pdfDoc) {
        pdfDoc = await loadPdfDocument(fileBytes);
      }

      const pageCount = pdfDoc.numPages;

      await reportProgress(onProgress, {
        stage: 'extracting-images',
        message: 'Merender cover halaman pertama & mengoptimasi gambar untuk E-Ink...',
        percent: 72,
        currentPage: 1,
        totalPages: pageCount,
      });

      let cover: ExtractedImage | undefined;
      try {
        cover = await renderCoverImage(pdfDoc, imageOptions);
      } catch {
        // Cover rendering is best-effort; continue if page 1 fails to render
        cover = undefined;
      }

      ensureNotCancelled();

      // For text PDFs, extract embedded images. For scanned PDFs, every page is an image already OCR'd.
      let images: ExtractedImage[] = [];
      if (!usedOcr) {
        images = await extractEmbeddedImages(
          pdfDoc,
          imageOptions,
          (currentPage, totalPages) => {
            const percent = Math.min(
              92,
              Math.round(75 + (currentPage / Math.max(1, totalPages)) * 17),
            );
            void reportProgress(onProgress, {
              stage: 'extracting-images',
              message: `Mengekstrak gambar halaman ${currentPage} dari ${totalPages}...`,
              percent,
              currentPage,
              totalPages,
            });
          },
          () => cancelled,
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
