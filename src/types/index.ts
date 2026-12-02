/**
 * Shared TypeScript interfaces for the client-side PDF to EPUB 3 converter.
 */

export interface BookMetadata {
  /** Book title displayed in e-reader library and EPUB dc:title. */
  title: string;
  /** Book author displayed in e-reader library and EPUB dc:creator. */
  author: string;
  /** BCP-47 language code (e.g., "en", "id"). */
  language: string;
  /** Optional preview data URL for the selected or rendered cover image. */
  coverDataUrl?: string;
  /** Optional binary Blob for the cover image to embed in the EPUB. */
  coverBlob?: Blob;
  /** Convert extracted images to grayscale for E-Ink displays. */
  grayscaleImages: boolean;
  /** Maximum width in pixels for resized images (e.g., 1000 or 1200). */
  maxImageWidth: number;
  /** Tesseract OCR language code(s) (e.g., "eng", "ind", "eng+ind"). */
  ocrLanguage: string;
  /** Split the document into multiple EPUB chapters based on Markdown headings. */
  splitByHeadings: boolean;
  /** Auto-remove repetitive running headers, footers, and standalone page numbers. */
  stripHeadersFooters: boolean;
  /** Export as Kobo KEPUB (.kepub.epub) with koboSpan markup for Kobo e-readers. */
  kepubFormat: boolean;
  /** Optional PDF page range (e.g. "5-240" or "1-10, 15"). Empty string means all pages. */
  pageRange: string;
  /** Local OCR quality mode ('fast' = 1.5x render, 'accurate' = 2.5x high-DPI render). */
  ocrQuality: 'fast' | 'accurate';
}

export interface ExtractedImage {
  /** Unique identifier used in EPUB manifest (e.g., "img-001", "cover-image"). */
  id: string;
  /** Filename inside OEBPS/images/ (e.g., "img-001.jpg", "cover.jpg"). */
  filename: string;
  /** MIME type of the image (e.g., "image/jpeg", "image/png"). */
  mimeType: string;
  /** Raw image bytes ready to be packaged into the EPUB archive. */
  data: Uint8Array;
  /** Optional 1-based PDF page number where this image originated. */
  pageNumber?: number;
}

export interface Chapter {
  /** Unique chapter identifier (e.g., "ch-01"). */
  id: string;
  /** Human-readable chapter title for the Table of Contents (nav.xhtml). */
  title: string;
  /** Source Markdown content for this chapter. */
  markdown: string;
  /** Valid EPUB 3 XHTML document or body content for this chapter. */
  xhtml: string;
}

export type ConvertStage =
  | 'idle'
  | 'parsing'
  | 'ocr'
  | 'extracting-images'
  | 'building-epub'
  | 'done'
  | 'error';

export interface ConvertProgress {
  /** Current pipeline stage. */
  stage: ConvertStage;
  /** Human-readable status message for the UI. */
  message: string;
  /** Overall completion percentage from 0 to 100. */
  percent: number;
  /** Optional 1-based current page being processed (e.g., during OCR or image extraction). */
  currentPage?: number;
  /** Optional total number of pages in the PDF. */
  totalPages?: number;
}

export interface ConversionResult {
  /** Full extracted Markdown text from the PDF. */
  markdown: string;
  /** Parsed and split chapters ready for preview and EPUB packaging. */
  chapters: Chapter[];
  /** Extracted and optimized embedded images. */
  images: ExtractedImage[];
  /** Optional cover image (auto-rendered from page 1 or user-provided). */
  cover?: ExtractedImage;
  /** Whether local OCR fallback was used (e.g., for scanned PDFs). */
  usedOcr: boolean;
  /** Total page count of the source PDF. */
  pageCount: number;
}

export interface BatchItem {
  /** Unique identifier for this batch queue item. */
  id: string;
  /** Original PDF File selected by the user. */
  file: File;
  /** Editable book metadata and conversion options for this item. */
  metadata: BookMetadata;
  /** Live conversion progress state. */
  progress: ConvertProgress;
  /** Conversion output once parsing/OCR/extraction succeeds. */
  result?: ConversionResult;
  /** Final generated EPUB 3 Blob ready for download. */
  epubBlob?: Blob;
  /** Error message if conversion failed. */
  error?: string;
}
