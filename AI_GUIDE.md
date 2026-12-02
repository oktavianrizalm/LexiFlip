# Panduan Pengembangan AI — WebApp Konverter PDF ke EPUB (100% Client-Side)

Dokumen ini adalah panduan utama (*source of truth*) bagi AI dalam merancang, membangun, dan mengembangkan aplikasi web konverter **PDF ke EPUB** yang ditujukan khusus untuk pengguna **e-reader** (Kindle, Kobo, Boox, Apple Books, dll.).

---

## 1. Visi & Tujuan Utama
* **Tujuan:** Mempermudah pengguna e-reader mengonversi file `.pdf` (baik PDF berbasis teks maupun hasil scan/bergambar) menjadi file `.epub` yang bersih, rapi, dan nyaman dibaca di layar e-reader.
* **Privasi Mutlak (Zero-Upload):** **Tidak ada file pengguna yang boleh diunggah ke server mana pun.** Seluruh proses (parsing PDF, ekstraksi gambar, OCR, hingga pengemasan EPUB) wajib berjalan 100% secara lokal di browser/laptop pengguna.

---

## 2. Prinsip & Batasan Keras (Non-Negotiables)
AI **wajib** mematuhi aturan berikut selama pengembangan:
1. **100% Client-Side Processing:** Jangan membuat endpoint backend untuk memproses file, dan jangan mengaktifkan opsi cloud/hosted OCR (seperti `--ocr hosted` / Firecrawl Parse API) tanpa permintaan eksplisit pengguna.
2. **Non-Blocking UI:** Semua proses berat (`anydoc-wasm`, `pdf.js`, OCR, optimasi gambar, `jszip`) **wajib** berjalan di dalam **Web Worker** agar tab browser tidak *freeze*.
3. **Output EPUB 3 Valid:** File `.epub` yang dihasilkan harus mematuhi spesifikasi EPUB 3 (XHTML valid, `mimetype` disimpan tanpa kompresi di awal arsip ZIP, `container.xml`, `content.opf`, `nav.xhtml` untuk daftar isi, serta CSS yang ramah e-reader).
4. **Ramah E-Reader (E-Ink):** Hindari styling HTML/CSS yang memaksa font/warna kaku sehingga pengguna e-reader tetap bisa mengatur ukuran huruf, margin, dan tema (terang/gelap) di perangkat mereka.
5. **Transparansi Progress:** Karena proses konversi (khususnya OCR) bisa memakan waktu, selalu tampilkan progress bar yang jelas (per tahap dan per halaman) serta tombol batal (*cancel*).

---

## 3. Tech Stack

| Layer | Teknologi | Fungsi |
| :--- | :--- | :--- |
| **Frontend** | **Vite + React + TypeScript** | Build cepat, static-site friendly, type-safe. |
| **Styling** | **Tailwind CSS** | UI modern, minimalis, responsif. |
| **PDF Teks → Markdown** | **`@firecrawl/anydoc-wasm`** | Ekstraksi teks & struktur dokumen (heading, tabel, list, footnote, LaTeX) secara lokal via WebAssembly. |
| **PDF Renderer & Gambar** | **`pdfjs-dist` (PDF.js)** | Render preview PDF, render halaman cover, ekstraksi gambar tertanam, dan render halaman scan menjadi gambar untuk input OCR. |
| **OCR Lokal (Browser)** | **`tesseract.js`** *(MVP)* / **`onnxruntime-web` + PP-OCRv4 ONNX** *(Lanjutan)* | Membaca teks dari halaman PDF hasil scan secara 100% lokal (mendukung bahasa Indonesia & Inggris). |
| **Markdown → XHTML** | **`markdown-it`** | Mengubah Markdown menjadi XHTML yang valid untuk standar EPUB 3. |
| **EPUB Packaging** | **`jszip`** (atau **`fflate`**) | Membungkus XHTML, CSS, metadata, dan gambar menjadi file `.epub`. |
| **Concurrency** | **Web Workers + `comlink`** | Komunikasi bersih antara UI thread dan background worker. |
| **Local Caching** | **Cache API / IndexedDB** | Menyimpan cache bobot model OCR di browser agar tidak diunduh berulang kali. |
| **Offline / PWA** | **`vite-plugin-pwa`** *(Opsional - Fase 4)* | Memungkinkan aplikasi di-install dan dipakai 100% offline. |

---

## 4. Arsitektur & Pipeline Konversi

```text
[File PDF] (Drag & Drop di Browser)
     │
     ▼
[Web Worker: Pipeline Orchestrator]
     │
     ├─► 1. Jalankan `@firecrawl/anydoc-wasm`
     │        ├─► Berhasil (PDF Teks) ──────────────────────────┐
     │        └─► Error `NeedsOcr` (PDF Scan / Gambar)          │
     │              └─► `pdfjs-dist` (render halaman → Canvas)  │
     │                    └─► OCR Lokal (Tesseract / ONNX) ─────┤
     │                                                          │
     ├─► 2. Ekstraksi Cover & Gambar (`pdfjs-dist`)             │
     │        └─► Optimasi via `OffscreenCanvas`                │
     │            (resize max 1200px, opsi grayscale E-Ink)     │
     │                                                          ▼
     └─► 3. Preview & Metadata Editor (UI)
              (Edit Judul, Penulis, Bahasa, Cover, & Daftar Bab)
              │
              ▼
         4. EPUB Builder (`markdown-it` → XHTML → `jszip`)
              │
              ▼
         [Download file .epub]
```

---

## 5. Spesifikasi Output EPUB 3

Struktur internal arsip `.epub` yang dihasilkan oleh `JSZip` harus mengikuti format standar:

```text
book.epub (ZIP)
├── mimetype                  # Isi: "application/epub+zip" (STORE / tanpa kompresi, harus entry pertama)
├── META-INF/
│   └── container.xml         # Menunjuk ke OEBPS/content.opf
└── OEBPS/
    ├── content.opf           # Metadata (dc:title, dc:creator, dc:language), manifest, spine
    ├── nav.xhtml             # Daftar isi (Table of Contents) standar EPUB 3
    ├── styles/
    │   └── ebook.css         # CSS bersih & adaptif untuk e-reader
    ├── images/
    │   ├── cover.jpg         # Cover buku (opsional, dari halaman 1 atau upload user)
    │   └── img-*.jpg         # Gambar yang diekstrak & dioptimasi
    └── chapters/
        ├── ch-01.xhtml       # Bab / bagian dokumen (XHTML valid)
        └── ...
```

---

## 6. Penanganan Gambar & Optimasi E-Reader
1. **Cover Otomatis:** Secara default, tawarkan halaman pertama PDF yang dirender via `pdfjs-dist` sebagai gambar cover EPUB (pengguna tetap bisa mengganti atau menghapusnya).
2. **Ekstraksi Gambar Tertanam:** Gunakan `pdfjs-dist` untuk mengambil objek gambar dari halaman PDF, lalu masukkan ke `OEBPS/images/` dan referensikan di XHTML.
3. **Optimasi E-Ink (Opsional di Pengaturan):**
   * **Resize:** Maksimal lebar `1000px–1200px` agar ukuran EPUB ringan.
   * **Grayscale Mode:** Konversi gambar ke hitam-putih via `OffscreenCanvas` untuk menghemat ukuran file dan meningkatkan kontras di layar E-Ink.

---

## 7. Roadmap Pengembangan Bertahap

AI harus membangun proyek ini secara inkremental per fase agar setiap tahap dapat diuji langsung:

* **Fase 1 — MVP (PDF Teks → EPUB):**
  * Setup Vite + React + TypeScript + Tailwind CSS.
  * Integrasi `@firecrawl/anydoc-wasm` di dalam Web Worker.
  * Konversi Markdown → XHTML (`markdown-it`) → `.epub` (`jszip`) dengan struktur EPUB 3 valid.
  * UI Drag & Drop PDF, tampilan status/progress, dan tombol download `.epub`.
* **Fase 2 — Metadata, Cover, & Gambar:**
  * Integrasi `pdfjs-dist` untuk render cover otomatis (halaman 1) dan ekstraksi gambar tertanam.
  * Form edit metadata (Judul, Penulis, Bahasa, Cover) & pemisahan bab otomatis berdasarkan heading (`#` / `##`).
  * Optimasi gambar (`OffscreenCanvas`: resize & opsi grayscale).
* **Fase 3 — OCR Lokal untuk PDF Scan:**
  * Tangani error `NeedsOcr` dari `anydoc-wasm`.
  * Render halaman scan ke gambar via `pdfjs-dist` di Web Worker.
  * Jalankan OCR lokal (`tesseract.js` sebagai implementasi awal, dengan abstraksi engine agar mudah di-upgrade ke `onnxruntime-web` + PP-OCRv4).
  * Tambahkan indikator progress per halaman & caching model OCR di browser.
* **Fase 4 — Polish & Offline PWA:**
  * Preview hasil bacaan sebelum download.
  * Dukungan konversi batch (banyak PDF sekaligus).
  * Konfigurasi PWA agar berjalan 100% offline.

---

## 8. Struktur Direktori yang Disarankan

```text
src/
├── components/          # Komponen UI (Dropzone, ProgressBar, MetadataForm, Preview)
├── core/
│   ├── epub/            # EPUB 3 builder (content.opf, nav.xhtml, container.xml, css)
│   ├── markdown/        # Markdown → XHTML sanitizer & chapter splitter
│   ├── ocr/             # Abstraksi OCR engine (Tesseract / ONNX PaddleOCR)
│   └── pdf/             # Wrapper anydoc-wasm & ekstraktor gambar pdf.js
├── workers/
│   └── convert.worker.ts # Web Worker utama untuk seluruh pipeline konversi
├── types/               # Definisi tipe TypeScript (BookMetadata, ConvertProgress, dll.)
├── App.tsx
└── main.tsx
```

---

## 9. Pedoman Kerja untuk AI
* **Pisahkan Logika dari UI:** Semua logika parsing, OCR, dan pembuatan EPUB harus berada di `src/core/` dan `src/workers/`, bukan di dalam komponen React.
* **Manajemen Memori:** File PDF besar dan canvas gambar memakan RAM browser. Selalu bebaskan resource (`URL.revokeObjectURL`, tutup dokumen `pdf.js`, bersihkan array buffer) setelah konversi selesai atau dibatalkan.
* **Error Handling Jelas:** Tangani seluruh varian error `anydoc` (`Encrypted`, `Malformed`, `NeedsOcr`, `ResourceLimit`, `Unsupported`) dengan pesan yang mudah dipahami pengguna awam.
* **Verifikasi:** Setiap selesai satu fase, pastikan `npm run build` berjalan tanpa error TypeScript/bundling dan file `.epub` yang dihasilkan valid.
