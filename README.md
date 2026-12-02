<div align="center">

# LexiFlip

**Private, 100% Client-Side PDF → EPUB 3 Converter & EPUB Reader for E-Readers**

[![100% Client-Side](https://img.shields.io/badge/Privacy-100%25%20Local%20%C2%B7%20Zero%20Upload-1E3A2F?style=flat-square)](#privacy-guarantee)
[![EPUB 3.0](https://img.shields.io/badge/Output-EPUB%203.0%20Reflowable-1E3A2F?style=flat-square)](#epub-3-output-specification)
[![React 19](https://img.shields.io/badge/React-19-1A1A1A?style=flat-square&logo=react&logoColor=white)](https://react.dev)
[![Vite 8](https://img.shields.io/badge/Vite-8-1A1A1A?style=flat-square&logo=vite&logoColor=white)](https://vite.dev)
[![WebAssembly](https://img.shields.io/badge/Engine-WebAssembly%20%2B%20Local%20OCR-1A1A1A?style=flat-square)](#tech-stack)

*Convert text-based and scanned PDFs into clean, reflowable EPUB 3 books—and read any `.epub` file—directly in your browser. Built for Kindle, Kobo, Boox, and Apple Books.*

</div>

---

## Why LexiFlip?

Most online PDF-to-EPUB converters require uploading your personal books and documents to a remote server. **LexiFlip runs completely inside your browser** using WebAssembly, PDF.js, Web Workers, and local OCR. Your files never leave your laptop.

---

## Features

### PDF → EPUB 3 Conversion
* **Fast Local Text Extraction:** Uses `@firecrawl/anydoc-wasm` (Rust compiled to WebAssembly) to extract clean Markdown structure (headings, lists, tables, footnotes, inline formatting) in milliseconds.
* **Automatic Local OCR Fallback:** When a scanned or image-only PDF is detected (`NeedsOcr`), LexiFlip renders pages locally via `pdfjs-dist` and runs browser-based OCR (`tesseract.js`) supporting **English (`eng`)**, **Indonesian (`ind`)**, or **both (`eng+ind`)**.
* **E-Ink Image Optimization:** Automatically extracts embedded images and renders page 1 as the book cover, then optimizes them via `OffscreenCanvas` with configurable **max width** (`800px`–`1600px`) and **Grayscale E-Ink mode** for smaller files and sharper contrast.
* **Metadata & Chapter Control:** Edit Book Title, Author, Language, and Cover (replace/remove), toggle automatic chapter splitting by headings, and click **Apply & Rebuild EPUB** without re-parsing the PDF.
* **Single & Batch Queue:** Drop multiple PDFs at once, track per-file & per-page progress, cancel/retry individual jobs, and download individually or all at once.

### Built-in EPUB Reader
* **Open Any Local `.epub`:** Supports both **EPUB 2** (`toc.ncx`, `<meta name="cover">`) and **EPUB 3** (`nav.xhtml`, `cover-image`) completely client-side.
* **E-Reader Comfort:** Distraction-free reading pane with **E-Ink**, **Sepia**, and **Dark** themes, adjustable serif font size (`13px`–`26px`), Table of Contents sidebar, and chapter navigation.
* **Session Integration:** Preview converted books immediately before downloading or reopen any converted book from the **Read EPUB** tab.

### Offline & Non-Blocking
* **Web Worker Pipeline:** Heavy parsing, OCR, and image optimization run off the main thread via `comlink` so the UI stays responsive.
* **Offline-Ready PWA:** Configured with `vite-plugin-pwa` to precache app assets, workers, and WASM binaries for offline use.

---

## Architecture

```text
[User drops PDF / EPUB in Browser]
        │
        ├──► Convert Mode (Web Worker via Comlink)
        │      ├─► 1. @firecrawl/anydoc-wasm (PDF text → Markdown)
        │      │        └─► On NeedsOcr → pdfjs-dist (render) → tesseract.js (local OCR)
        │      ├─► 2. pdfjs-dist + OffscreenCanvas (cover + embedded images → resize/grayscale)
        │      ├─► 3. markdown-it (Markdown → valid EPUB 3 XHTML + chapter splitting)
        │      └─► 4. JSZip (package valid EPUB 3.0 archive) → Download .epub
        │
        └──► Read EPUB Mode (100% Local)
               └─► JSZip + DOMParser (container.xml → OPF → TOC + spine + images) → Reader UI
```

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework & UI** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons | Editorial E-Ink inspired interface |
| **Build & PWA** | Vite 8, `vite-plugin-pwa` | Fast bundling, ES workers, offline caching |
| **PDF Text Parser** | `@firecrawl/anydoc-wasm` | Pure-Rust WASM document-to-Markdown engine |
| **PDF Rendering & Images** | `pdfjs-dist` | Cover rendering, embedded image extraction, OCR page rendering |
| **Local OCR** | `tesseract.js` | Client-side OCR (`eng`, `ind`, `eng+ind`) behind an extensible `OcrEngine` interface |
| **Markdown → XHTML** | `markdown-it` | Strict XHTML serialization & safe inline tag preservation |
| **EPUB Packaging & Parsing** | `jszip` | EPUB 3.0 builder & EPUB 2/3 reader |
| **Concurrency** | Web Workers + `comlink` | Off-main-thread conversion with cancellation |

---

## Project Structure

```text
src/
├── components/
│   ├── Dropzone.tsx          # Drag-and-drop PDF uploader (single & batch)
│   ├── ProgressPanel.tsx     # Conversion queue, per-page progress & actions
│   ├── MetadataForm.tsx      # Cover preview, metadata & E-Ink optimization settings
│   ├── ReaderPreview.tsx     # Full-screen EPUB reader (TOC, E-Ink/Sepia/Dark themes)
│   └── EpubReaderPanel.tsx   # Dedicated "Read EPUB" tab for local .epub files
├── core/
│   ├── epub/
│   │   ├── index.ts          # EPUB 3.0 packager (mimetype STORE, OPF, nav.xhtml, CSS)
│   │   └── reader.ts         # Client-side EPUB 2 & EPUB 3 parser
│   ├── markdown/
│   │   └── index.ts          # Markdown → XHTML sanitizer & heading-based chapter splitter
│   ├── ocr/
│   │   └── index.ts          # OcrEngine abstraction & TesseractOcrEngine implementation
│   └── pdf/
│       └── index.ts          # anydoc-wasm wrapper, pdfjs-dist helpers & OffscreenCanvas optimizer
├── workers/
│   └── convert.worker.ts     # Comlink Web Worker orchestrating the PDF conversion pipeline
├── types/
│   └── index.ts              # Shared TypeScript interfaces
├── App.tsx                   # Main application shell & state orchestration
├── index.css                 # Tailwind CSS entry & base typography
└── main.tsx                  # React root mount
```

---

## Getting Started

### Prerequisites
* **Node.js** 18+ and **npm**

### Installation & Development

```bash
# 1. Install dependencies
npm install

# 2. Start the development server
npm run dev
```

### Production Build & Preview

```bash
# Typecheck and build for production (includes PWA service worker)
npm run build

# Preview the production build locally
npm run preview
```

---

## EPUB 3 Output Specification

Every generated `.epub` file follows the EPUB 3.0 standard for maximum compatibility with Kindle, Kobo, Boox, and Apple Books:

```text
book.epub
├── mimetype                  # "application/epub+zip" (first entry, uncompressed STORE)
├── META-INF/
│   └── container.xml         # Points to OEBPS/content.opf
└── OEBPS/
    ├── content.opf           # Metadata, manifest (including cover-image), spine
    ├── nav.xhtml             # EPUB 3 Table of Contents
    ├── styles/ebook.css      # Adaptive, e-reader-friendly stylesheet
    ├── images/               # Cover & E-Ink optimized embedded images
    └── chapters/             # Valid XHTML chapter documents (ch-01.xhtml, ...)
```

---

## Privacy Guarantee

LexiFlip performs **zero server uploads** and **zero external API calls** for your documents. All PDF parsing, OCR, image processing, EPUB packaging, and EPUB reading happen strictly inside your browser's local memory and Web Workers.
