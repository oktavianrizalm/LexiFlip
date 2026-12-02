import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';

export type OcrLanguage = 'eng' | 'ind' | 'eng+ind' | string;

export interface OcrPageProgress {
  pageNumber: number;
  totalPages: number;
  status: string;
  /** Progress for the current page from 0 to 1. */
  progress: number;
}

/**
 * Clean abstraction for local browser OCR engines.
 * Allows swapping or adding ONNX Runtime Web + PP-OCRv4 in the future without changing the worker pipeline.
 */
export interface OcrEngine {
  readonly name: string;
  init(language: OcrLanguage): Promise<void>;
  recognizePage(
    image: Blob | Uint8Array | OffscreenCanvas,
    pageNumber: number,
    totalPages: number,
    onProgress?: (progress: OcrPageProgress) => void,
  ): Promise<string>;
  terminate(): Promise<void>;
}

/**
 * Local OCR engine powered by Tesseract.js (100% in-browser, caches language data in IndexedDB).
 */
export class TesseractOcrEngine implements OcrEngine {
  readonly name = 'tesseract.js';

  private worker: TesseractWorker | null = null;
  private activeLanguage: string | null = null;
  private activeProgressCb: ((progress: OcrPageProgress) => void) | null = null;
  private activePage = 1;
  private activeTotalPages = 1;

  async init(language: OcrLanguage): Promise<void> {
    const normalizedLang = (language || 'eng').trim() || 'eng';

    if (this.worker && this.activeLanguage === normalizedLang) {
      return;
    }

    if (this.worker) {
      await this.worker.reinitialize(normalizedLang);
      this.activeLanguage = normalizedLang;
      return;
    }

    this.worker = await createWorker(normalizedLang, 1, {
      logger: (msg) => {
        if (!this.activeProgressCb) return;
        this.activeProgressCb({
          pageNumber: this.activePage,
          totalPages: this.activeTotalPages,
          status: msg.status || 'recognizing text',
          progress: typeof msg.progress === 'number' ? msg.progress : 0,
        });
      },
    });

    this.activeLanguage = normalizedLang;
  }

  async recognizePage(
    image: Blob | Uint8Array | OffscreenCanvas,
    pageNumber: number,
    totalPages: number,
    onProgress?: (progress: OcrPageProgress) => void,
  ): Promise<string> {
    if (!this.worker) {
      await this.init(this.activeLanguage ?? 'eng');
    }

    this.activePage = pageNumber;
    this.activeTotalPages = totalPages;
    this.activeProgressCb = onProgress ?? null;

    try {
      let input: Blob | HTMLCanvasElement | OffscreenCanvas;
      if (image instanceof Uint8Array) {
        const copy = new Uint8Array(image.byteLength);
        copy.set(image);
        input = new Blob([copy], { type: 'image/png' });
      } else {
        input = image;
      }

      const result = await this.worker!.recognize(
        input as unknown as Parameters<TesseractWorker['recognize']>[0],
      );
      return (result.data.text || '').trim();
    } finally {
      this.activeProgressCb = null;
    }
  }

  async terminate(): Promise<void> {
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      this.activeLanguage = null;
      this.activeProgressCb = null;
      await w.terminate();
    }
  }
}

export function createOcrEngine(engine: 'tesseract' = 'tesseract'): OcrEngine {
  switch (engine) {
    case 'tesseract':
    default:
      return new TesseractOcrEngine();
  }
}
