import React, { useRef } from 'react';
import { Image as ImageIcon, Sparkles } from 'lucide-react';
import type { BatchItem, BookMetadata } from '../types';

interface MetadataFormProps {
  item: BatchItem;
  onChange: (patch: Partial<BookMetadata>) => void;
  onRebuildEpub?: () => void;
  isRebuilding?: boolean;
}

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'id', label: 'Indonesian' },
  { code: 'ms', label: 'Malay' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Chinese' },
];

const OCR_LANGUAGES = [
  { code: 'eng+ind', label: 'English + Indonesian' },
  { code: 'eng', label: 'English' },
  { code: 'ind', label: 'Indonesian' },
];

const IMAGE_WIDTHS = [
  { value: 800, label: '800px (Compact E-Ink)' },
  { value: 1000, label: '1000px (Kindle Paperwhite)' },
  { value: 1200, label: '1200px (Kobo Sage / Boox Page)' },
  { value: 1600, label: '1600px (High Resolution)' },
];

export const MetadataForm: React.FC<MetadataFormProps> = ({
  item,
  onChange,
  onRebuildEpub,
  isRebuilding = false,
}) => {
  const coverInputRef = useRef<HTMLInputElement>(null);
  const { metadata } = item;
  const isBusy =
    item.progress.stage === 'parsing' ||
    item.progress.stage === 'ocr' ||
    item.progress.stage === 'extracting-images' ||
    item.progress.stage === 'building-epub';

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChange({
          coverDataUrl: reader.result,
          coverBlob: file,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveCover = () => {
    onChange({
      coverDataUrl: undefined,
      coverBlob: undefined,
    });
  };

  return (
    <div className="rounded-xl border border-[#E5E5E0] bg-white p-5 space-y-5">
      {/* Header */}
      <div>
        <h2 className="text-sm font-semibold text-[#1A1A1A]">
          Book Metadata &amp; Settings
        </h2>
        <p className="mt-0.5 truncate text-xs text-[#666660]">{item.file.name}</p>
      </div>

      {/* Cover Preview */}
      <div className="flex items-center gap-4">
        <div className="h-24 w-17 shrink-0 overflow-hidden rounded-md border border-[#E5E5E0] bg-[#F5F4F0] shadow-xs flex items-center justify-center">
          {metadata.coverDataUrl ? (
            <img
              src={metadata.coverDataUrl}
              alt="Book cover preview"
              className="h-full w-full object-cover"
            />
          ) : (
            <ImageIcon className="h-5 w-5 text-[#9A9A92]" />
          )}
        </div>

        <input
          ref={coverInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={handleCoverUpload}
        />

        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#1A1A1A]">Cover Preview</p>
          <p className="mt-0.5 text-xs text-[#666660]">
            {metadata.coverBlob ? 'Custom cover image' : 'Rendered from page 1'}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => coverInputRef.current?.click()}
              className="text-xs font-semibold text-[#1A1A1A] hover:text-[#1E3A2F] disabled:opacity-50 cursor-pointer"
            >
              Replace
            </button>
            {metadata.coverDataUrl && (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRemoveCover}
                className="text-xs font-medium text-[#666660] hover:text-red-600 disabled:opacity-50 cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Core Metadata Inputs */}
      <div className="space-y-3.5">
        <div>
          <label className="block text-xs font-medium text-[#666660] mb-1.5">
            Book Title
          </label>
          <input
            type="text"
            disabled={isBusy}
            value={metadata.title}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Book title"
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:border-[#1E3A2F] focus:outline-none disabled:bg-[#FAF9F6]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#666660] mb-1.5">
            Author
          </label>
          <input
            type="text"
            disabled={isBusy}
            value={metadata.author}
            onChange={(e) => onChange({ author: e.target.value })}
            placeholder="Unknown Author"
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:border-[#1E3A2F] focus:outline-none disabled:bg-[#FAF9F6]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#666660] mb-1.5">
            Language
          </label>
          <select
            disabled={isBusy}
            value={metadata.language}
            onChange={(e) => onChange({ language: e.target.value })}
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:border-[#1E3A2F] focus:outline-none disabled:bg-[#FAF9F6]"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* E-Reader Optimization */}
      <div className="border-t border-[#F0EFEA] pt-4 space-y-3.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#666660]">
          E-Reader Optimization
        </h3>

        {/* Grayscale toggle switch */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#1A1A1A]">
            Grayscale Images (E-Ink)
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={metadata.grayscaleImages}
            disabled={isBusy}
            onClick={() => onChange({ grayscaleImages: !metadata.grayscaleImages })}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
              metadata.grayscaleImages ? 'bg-[#1E3A2F]' : 'bg-[#D6D5CE]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                metadata.grayscaleImages ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Auto-split toggle switch */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#1A1A1A]">
            Auto-split Chapters by Headings
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={metadata.splitByHeadings}
            disabled={isBusy}
            onClick={() => onChange({ splitByHeadings: !metadata.splitByHeadings })}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
              metadata.splitByHeadings ? 'bg-[#1E3A2F]' : 'bg-[#D6D5CE]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                metadata.splitByHeadings ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#666660] mb-1.5">
            Max Image Width
          </label>
          <select
            disabled={isBusy}
            value={metadata.maxImageWidth}
            onChange={(e) => onChange({ maxImageWidth: Number(e.target.value) })}
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:border-[#1E3A2F] focus:outline-none disabled:bg-[#FAF9F6]"
          >
            {IMAGE_WIDTHS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#666660] mb-1.5">
            Local OCR Language
          </label>
          <select
            disabled={isBusy}
            value={metadata.ocrLanguage}
            onChange={(e) => onChange({ ocrLanguage: e.target.value })}
            className="w-full rounded-lg border border-[#E5E5E0] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:border-[#1E3A2F] focus:outline-none disabled:bg-[#FAF9F6]"
          >
            {OCR_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Apply & Rebuild EPUB button */}
      {onRebuildEpub && (
        <button
          type="button"
          disabled={isBusy || isRebuilding || !item.result}
          onClick={onRebuildEpub}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A2F] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#162B23] disabled:opacity-45 transition-colors cursor-pointer"
        >
          <Sparkles className={`h-3.5 w-3.5 ${isRebuilding ? 'animate-spin' : ''}`} />
          {isRebuilding ? 'Rebuilding EPUB...' : 'Apply & Rebuild EPUB'}
        </button>
      )}
    </div>
  );
};
