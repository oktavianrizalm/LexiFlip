import { useCallback, useEffect, useRef, useState } from 'react';
import * as Comlink from 'comlink';
import {
  BookOpen,
  CheckCircle2,
  FolderDown,
  Layers,
  Play,
  ShieldCheck,
} from 'lucide-react';
import type {
  BatchItem,
  BookMetadata,
  Chapter,
  ConvertProgress,
  ExtractedImage,
} from './types';
import type { ConvertWorkerApi } from './workers/convert.worker';
import { splitMarkdownIntoChapters } from './core/markdown';
import { buildEpub, generateEpubFilename } from './core/epub';
import { Dropzone } from './components/Dropzone';
import { ProgressPanel } from './components/ProgressPanel';
import { MetadataForm } from './components/MetadataForm';
import { ReaderPreview } from './components/ReaderPreview';
import { EpubReaderPanel } from './components/EpubReaderPanel';

function stripFileExtension(filename: string): string {
  return (
    filename
      .replace(/\.(pdf|docx|doc|rtf|odt|pptx|ppt|md|markdown|txt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Untitled Book'
  );
}

function createDefaultMetadata(file: File): BookMetadata {
  return {
    title: stripFileExtension(file.name),
    author: '',
    language: 'en',
    grayscaleImages: true,
    maxImageWidth: 1200,
    ocrLanguage: 'eng+ind',
    splitByHeadings: true,
    stripHeadersFooters: true,
    kepubFormat: false,
    pageRange: '',
    ocrQuality: 'fast',
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function resolveCoverImage(
  metadata: BookMetadata,
  autoCover?: ExtractedImage
): Promise<ExtractedImage | undefined> {
  if (metadata.coverBlob) {
    const mimeType = metadata.coverBlob.type || 'image/jpeg';
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const data = new Uint8Array(await metadata.coverBlob.arrayBuffer());
    return {
      id: 'cover-image',
      filename: `cover.${ext}`,
      mimeType,
      data,
    };
  }
  if (metadata.coverDataUrl && autoCover) {
    return autoCover;
  }
  return undefined;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
  const [activeTab, setActiveTab] = useState<'convert' | 'reader'>('convert');
  const [items, setItems] = useState<BatchItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [isRebuilding, setIsRebuilding] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const workerApiRef = useRef<Comlink.Remote<ConvertWorkerApi> | null>(null);
  const cancelledIdsRef = useRef<Set<string>>(new Set());

  const getWorkerApi = useCallback((): Comlink.Remote<ConvertWorkerApi> => {
    if (!workerRef.current || !workerApiRef.current) {
      const worker = new Worker(
        new URL('./workers/convert.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;
      workerApiRef.current = Comlink.wrap<ConvertWorkerApi>(worker);
    }
    return workerApiRef.current;
  }, []);

  useEffect(() => {
    return () => {
      if (workerApiRef.current) {
        void workerApiRef.current.dispose().catch(() => {});
      }
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
        workerApiRef.current = null;
      }
    };
  }, []);

  const updateItem = useCallback(
    (id: string, updater: (item: BatchItem) => BatchItem) => {
      setItems((prev) => prev.map((item) => (item.id === id ? updater(item) : item)));
    },
    []
  );

  const handleFilesSelected = useCallback((files: File[]) => {
    const newItems: BatchItem[] = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      metadata: createDefaultMetadata(file),
      progress: {
        stage: 'idle',
        message: 'Ready to convert',
        percent: 0,
      },
    }));

    setItems((prev) => [...prev, ...newItems]);
    setSelectedId((prev) => prev ?? newItems[0]?.id ?? null);
  }, []);

  const handleMetadataChange = useCallback(
    (id: string, patch: Partial<BookMetadata>) => {
      updateItem(id, (item) => ({
        ...item,
        metadata: { ...item.metadata, ...patch },
      }));
    },
    [updateItem]
  );

  const convertSingleItem = useCallback(
    async (itemSnapshot: BatchItem) => {
      const { id, file, metadata } = itemSnapshot;
      cancelledIdsRef.current.delete(id);

      updateItem(id, (curr) => ({
        ...curr,
        error: undefined,
        progress: {
          stage: 'parsing',
          message: 'Reading PDF file...',
          percent: 2,
        },
      }));

      try {
        const api = getWorkerApi();
        const fileBytes = new Uint8Array(await file.arrayBuffer());

        const onProgress = Comlink.proxy((progress: ConvertProgress) => {
          if (cancelledIdsRef.current.has(id)) return;
          updateItem(id, (curr) => ({
            ...curr,
            progress: {
              ...progress,
              percent: Math.min(89, Math.round(progress.percent * 0.89)),
            },
          }));
        });

        const rawResult = await api.convertPdf(fileBytes, metadata, onProgress, file.name);

        if (cancelledIdsRef.current.has(id)) {
          return;
        }

        let nextMetadata = { ...metadata };
        if (!nextMetadata.coverDataUrl && !nextMetadata.coverBlob && rawResult.cover) {
          const coverBlob = new Blob([rawResult.cover.data as BlobPart], {
            type: rawResult.cover.mimeType,
          });
          nextMetadata.coverDataUrl = await blobToDataUrl(coverBlob);
        }

        updateItem(id, (curr) => ({
          ...curr,
          metadata: nextMetadata,
          progress: {
            stage: 'building-epub',
            message: 'Splitting chapters & packaging EPUB 3...',
            percent: 92,
          },
        }));

        const chapters = splitMarkdownIntoChapters(rawResult.markdown, {
          splitByHeadings: nextMetadata.splitByHeadings,
          fallbackTitle: nextMetadata.title,
          images: rawResult.images,
          totalPages: rawResult.pageCount,
          stripHeadersFooters: nextMetadata.stripHeadersFooters,
        });

        const finalResult = {
          ...rawResult,
          chapters,
        };

        const cover = await resolveCoverImage(nextMetadata, rawResult.cover);

        const epubBlob = await buildEpub({
          metadata: nextMetadata,
          chapters,
          images: finalResult.images,
          cover,
        });

        if (cancelledIdsRef.current.has(id)) {
          return;
        }

        updateItem(id, (curr) => ({
          ...curr,
          metadata: nextMetadata,
          result: finalResult,
          epubBlob,
          error: undefined,
          progress: {
            stage: 'done',
            message: 'EPUB 3 ready to download',
            percent: 100,
          },
        }));
      } catch (err) {
        if (cancelledIdsRef.current.has(id)) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Conversion failed unexpectedly.';
        updateItem(id, (curr) => ({
          ...curr,
          error: message,
          progress: {
            stage: 'error',
            message,
            percent: 0,
          },
        }));
      }
    },
    [getWorkerApi, updateItem]
  );

  const handleConvertOne = useCallback(
    (id: string) => {
      const target = items.find((i) => i.id === id);
      if (target) {
        void convertSingleItem(target);
      }
    },
    [items, convertSingleItem]
  );

  const handleConvertAll = useCallback(async () => {
    const queue = items.filter(
      (i) => i.progress.stage === 'idle' || i.progress.stage === 'error'
    );
    for (const item of queue) {
      await convertSingleItem(item);
    }
  }, [items, convertSingleItem]);

  const handleCancelOne = useCallback(
    (id: string) => {
      cancelledIdsRef.current.add(id);
      if (workerApiRef.current) {
        void workerApiRef.current.cancelConversion().catch(() => {});
      }
      updateItem(id, (curr) => ({
        ...curr,
        progress: {
          stage: 'idle',
          message: 'Cancelled',
          percent: 0,
        },
      }));
    },
    [updateItem]
  );

  const handleRemoveOne = useCallback(
    (id: string) => {
      setItems((prev) => {
        const next = prev.filter((i) => i.id !== id);
        if (selectedId === id) {
          setSelectedId(next[0]?.id ?? null);
        }
        if (previewId === id) {
          setPreviewId(null);
        }
        return next;
      });
    },
    [selectedId, previewId]
  );

  const handleChaptersChange = useCallback(
    (id: string, chapters: Chapter[]) => {
      updateItem(id, (curr) => ({
        ...curr,
        result: curr.result ? { ...curr.result, chapters } : curr.result,
      }));
    },
    [updateItem]
  );

  const handleRebuildEpub = useCallback(
    async (item: BatchItem) => {
      if (!item.result) return;
      setIsRebuilding(true);
      try {
        const chapters =
          item.result.chapters.length > 0
            ? item.result.chapters
            : splitMarkdownIntoChapters(item.result.markdown, {
                splitByHeadings: item.metadata.splitByHeadings,
                fallbackTitle: item.metadata.title,
                images: item.result.images,
                totalPages: item.result.pageCount,
                stripHeadersFooters: item.metadata.stripHeadersFooters,
              });
        const cover = await resolveCoverImage(item.metadata, item.result.cover);
        const epubBlob = await buildEpub({
          metadata: item.metadata,
          chapters,
          images: item.result.images,
          cover,
        });
        updateItem(item.id, (curr) => ({
          ...curr,
          result: curr.result ? { ...curr.result, chapters } : curr.result,
          epubBlob,
        }));
      } finally {
        setIsRebuilding(false);
      }
    },
    [updateItem]
  );

  const handleDownloadOne = useCallback(
    (id: string) => {
      const target = items.find((i) => i.id === id);
      if (!target?.epubBlob) return;
      const filename = generateEpubFilename(
        target.metadata.title || target.file.name,
        target.metadata.kepubFormat
      );
      triggerBlobDownload(target.epubBlob, filename);
    },
    [items]
  );

  const handleDownloadAll = useCallback(() => {
    const completed = items.filter((i) => i.progress.stage === 'done' && i.epubBlob);
    completed.forEach((item, index) => {
      window.setTimeout(() => {
        if (item.epubBlob) {
          const filename = generateEpubFilename(
            item.metadata.title || item.file.name,
            item.metadata.kepubFormat
          );
          triggerBlobDownload(item.epubBlob, filename);
        }
      }, index * 250);
    });
  }, [items]);

  const handleMergeAll = useCallback(async () => {
    const completed = items.filter((i) => i.progress.stage === 'done' && i.result);
    if (completed.length < 2) return;

    const mergedChapters: Chapter[] = [];
    const mergedImages: ExtractedImage[] = [];
    let chCounter = 1;

    for (const item of completed) {
      if (!item.result) continue;
      for (const ch of item.result.chapters) {
        mergedChapters.push({
          ...ch,
          id: `ch-${String(chCounter++).padStart(2, '0')}`,
        });
      }
      for (const img of item.result.images) {
        mergedImages.push(img);
      }
    }

    const first = completed[0];
    const mergedMeta: BookMetadata = {
      ...first.metadata,
      title: `${first.metadata.title || 'Merged Collection'} (Merged)`,
    };
    const cover = await resolveCoverImage(first.metadata, first.result?.cover);
    const mergedBlob = await buildEpub({
      metadata: mergedMeta,
      chapters: mergedChapters,
      images: mergedImages,
      cover,
    });
    const filename = generateEpubFilename(mergedMeta.title, mergedMeta.kepubFormat);
    triggerBlobDownload(mergedBlob, filename);
  }, [items]);

  const selectedItem = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const previewItem = items.find((i) => i.id === previewId) ?? null;

  const hasIdleOrError = items.some(
    (i) => i.progress.stage === 'idle' || i.progress.stage === 'error'
  );
  const completedCount = items.filter(
    (i) => i.progress.stage === 'done' && i.epubBlob
  ).length;
  const anyBusy = items.some(
    (i) =>
      i.progress.stage === 'parsing' ||
      i.progress.stage === 'ocr' ||
      i.progress.stage === 'extracting-images' ||
      i.progress.stage === 'building-epub'
  );

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1A1A1A]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E5E5E0] bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex flex-wrap max-w-[1280px] items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          {/* Left: Brand + Privacy Pill */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1E3A2F] text-white">
                <BookOpen className="h-4 w-4" />
              </div>
              <span className="text-sm font-bold tracking-tight text-[#1A1A1A]">
                LexiFlip
              </span>
            </div>

            <div className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[#EDF3F0] px-2.5 py-1 text-[11px] font-medium text-[#1E3A2F]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>100% Local · Zero Upload</span>
            </div>
          </div>

          {/* Center: Mode Switcher */}
          <nav
            aria-label="App mode"
            className="inline-flex rounded-lg bg-[#F2F1EC] p-1"
          >
            <button
              type="button"
              onClick={() => setActiveTab('convert')}
              className={`rounded-md px-3.5 py-1 text-xs font-medium transition-all cursor-pointer ${
                activeTab === 'convert'
                  ? 'bg-white text-[#1A1A1A] shadow-xs'
                  : 'text-[#666660] hover:text-[#1A1A1A]'
              }`}
            >
              Convert PDF → EPUB
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reader')}
              className={`rounded-md px-3.5 py-1 text-xs font-medium transition-all cursor-pointer ${
                activeTab === 'reader'
                  ? 'bg-white text-[#1A1A1A] shadow-xs'
                  : 'text-[#666660] hover:text-[#1A1A1A]'
              }`}
            >
              Read EPUB
            </button>
          </nav>

          {/* Right: Offline Ready Indicator */}
          <div className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-[#F2F1EC] px-3 py-1 text-[11px] font-medium text-[#5C5C56]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1E3A2F]" />
            <span>Offline Ready</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6">
        {activeTab === 'reader' ? (
          <EpubReaderPanel convertedItems={items} />
        ) : items.length === 0 ? (
          <div className="mx-auto max-w-2xl py-8 space-y-6">
            <Dropzone onFilesSelected={handleFilesSelected} />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
            {/* Left Column: Dropzone + Queue + Batch Bar */}
            <div className="space-y-5 min-w-0">
              <Dropzone onFilesSelected={handleFilesSelected} compact disabled={anyBusy} />

              <ProgressPanel
                items={items}
                selectedId={selectedItem?.id ?? null}
                onSelect={setSelectedId}
                onConvertOne={handleConvertOne}
                onCancelOne={handleCancelOne}
                onRemoveOne={handleRemoveOne}
                onPreview={setPreviewId}
                onDownloadOne={handleDownloadOne}
              />

              {/* Bottom Batch Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E5E0] bg-white px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-[#666660]">
                  <CheckCircle2 className="h-4 w-4 text-[#1E3A2F]" />
                  <span>
                    {completedCount} of {items.length} EPUB{' '}
                    {items.length === 1 ? 'file' : 'files'} ready for transfer to Kindle,
                    Kobo, or Boox
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {hasIdleOrError && (
                    <button
                      type="button"
                      disabled={anyBusy}
                      onClick={() => void handleConvertAll()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-3.5 py-2 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Convert All
                    </button>
                  )}

                  {completedCount >= 2 && (
                    <button
                      type="button"
                      onClick={() => void handleMergeAll()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-3.5 py-2 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Merge into 1 EPUB
                    </button>
                  )}

                  {completedCount > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadAll}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162B23] transition-colors cursor-pointer"
                    >
                      <FolderDown className="h-3.5 w-3.5" />
                      Download All (.epub)
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Book Metadata & Settings */}
            <div className="lg:sticky lg:top-18">
              {selectedItem && (
                <MetadataForm
                  item={selectedItem}
                  onChange={(patch) => handleMetadataChange(selectedItem.id, patch)}
                  onChaptersChange={(chapters) =>
                    handleChaptersChange(selectedItem.id, chapters)
                  }
                  onRebuildEpub={() => void handleRebuildEpub(selectedItem)}
                  isRebuilding={isRebuilding}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Reader Preview Modal */}
      {previewItem && previewItem.result && (
        <ReaderPreview
          book={{
            title: previewItem.metadata.title || previewItem.file.name,
            author: previewItem.metadata.author,
            chapters: previewItem.result.chapters,
            images: previewItem.result.images,
            cover: previewItem.result.cover,
          }}
          onClose={() => setPreviewId(null)}
          onDownload={() => handleDownloadOne(previewItem.id)}
        />
      )}
    </div>
  );
}

export default App;
