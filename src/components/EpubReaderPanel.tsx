import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileUp,
  Loader2,
  Image as ImageIcon,
} from 'lucide-react';
import type { BatchItem } from '../types';
import { parseEpubFile, type ParsedEpub } from '../core/epub';
import { ReaderPreview } from './ReaderPreview';

interface EpubReaderPanelProps {
  convertedItems: BatchItem[];
}

export const EpubReaderPanel: React.FC<EpubReaderPanelProps> = ({
  convertedItems,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedBook, setParsedBook] = useState<ParsedEpub | null>(null);
  const [isReaderOpen, setIsReaderOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!parsedBook?.cover) {
      setCoverUrl(null);
      return;
    }
    const blob = new Blob([parsedBook.cover.data as BlobPart], {
      type: parsedBook.cover.mimeType,
    });
    const url = URL.createObjectURL(blob);
    setCoverUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [parsedBook]);

  const loadEpub = useCallback(async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.epub') && file.type !== 'application/epub+zip') {
      setError('Unsupported file format. Please choose a valid .epub file.');
      return;
    }

    setIsLoading(true);
    try {
      const book = await parseEpubFile(file);
      setParsedBook(book);
      setIsReaderOpen(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to open EPUB file. Make sure it is not corrupted or DRM-encrypted.';
      setError(msg);
      setParsedBook(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const openConvertedItem = useCallback((item: BatchItem) => {
    if (!item.result) return;
    setError(null);
    setParsedBook({
      title: item.metadata.title || item.file.name,
      author: item.metadata.author || '',
      language: item.metadata.language || 'en',
      chapters: item.result.chapters,
      images: item.result.images,
      cover: item.result.cover,
    });
    setIsReaderOpen(true);
  }, []);

  const handleFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      void loadEpub(fileList[0]);
    },
    [loadEpub]
  );

  const readyConverted = convertedItems.filter(
    (i) => i.progress.stage === 'done' && i.result
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Dropzone for .epub */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
        }}
        className={`group flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center transition-all cursor-pointer ${
          isDragging
            ? 'border-[#1E3A2F] bg-[#EDF3F0]/50'
            : 'border-[#D6D5CE] bg-white hover:border-[#1E3A2F]/50 hover:bg-[#FAF9F6]/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".epub,application/epub+zip"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-[#F2F1EC] text-[#4A4A45] group-hover:bg-[#1E3A2F] group-hover:text-white transition-colors">
          {isLoading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <FileUp className="h-5 w-5" />
          )}
        </div>

        <p className="text-sm font-semibold text-[#1A1A1A]">
          {isLoading ? 'Opening EPUB file...' : 'Drop an .epub file here or browse'}
        </p>
        <p className="mt-1 max-w-md text-xs text-[#666660]">
          Supports EPUB 2 &amp; EPUB 3 with Table of Contents, embedded images, and E-Ink / Sepia / Dark themes.
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
          <div>
            <p className="font-semibold text-xs">Unable to open EPUB</p>
            <p className="mt-0.5 text-xs text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* Currently loaded book summary card */}
      {parsedBook && (
        <div className="flex flex-col sm:flex-row items-center gap-5 rounded-xl border border-[#E5E5E0] bg-white p-5">
          <div className="h-32 w-22 shrink-0 overflow-hidden rounded-md border border-[#E5E5E0] bg-[#F5F4F0] flex items-center justify-center">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={parsedBook.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon className="h-6 w-6 text-[#9A9A92]" />
            )}
          </div>

          <div className="flex-1 text-center sm:text-left min-w-0">
            <h3 className="truncate text-base font-semibold text-[#1A1A1A]">
              {parsedBook.title}
            </h3>
            <p className="text-xs text-[#666660] mt-0.5">
              {parsedBook.author || 'Unknown Author'} · {parsedBook.chapters.length} chapters
            </p>
            <div className="mt-4 flex flex-wrap justify-center sm:justify-start gap-2">
              <button
                type="button"
                onClick={() => setIsReaderOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162B23] transition-colors cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Continue Reading
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick-open already-converted EPUBs from this session */}
      {readyConverted.length > 0 && (
        <div className="rounded-xl border border-[#E5E5E0] bg-white p-5 space-y-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#666660]">
            Converted in This Session ({readyConverted.length})
          </h3>
          <div className="divide-y divide-[#F0EFEA]">
            {readyConverted.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#1A1A1A]">
                    {item.metadata.title || item.file.name}
                  </p>
                  <p className="text-xs text-[#666660]">
                    {item.result?.chapters.length ?? 0} chapters
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openConvertedItem(item)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Read
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {isReaderOpen && parsedBook && (
        <ReaderPreview
          book={parsedBook}
          onClose={() => setIsReaderOpen(false)}
        />
      )}
    </div>
  );
};
