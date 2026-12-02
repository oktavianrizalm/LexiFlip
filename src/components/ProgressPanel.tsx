import React from 'react';
import {
  BookOpen,
  Download,
  FileText,
  Play,
  ScanText,
} from 'lucide-react';
import type { BatchItem, ConvertStage } from '../types';

interface ProgressPanelProps {
  items: BatchItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConvertOne: (id: string) => void;
  onCancelOne: (id: string) => void;
  onRemoveOne: (id: string) => void;
  onPreview: (id: string) => void;
  onDownloadOne: (id: string) => void;
}

function isBusy(stage: ConvertStage): boolean {
  return (
    stage === 'parsing' ||
    stage === 'ocr' ||
    stage === 'extracting-images' ||
    stage === 'building-epub'
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ProgressPanel: React.FC<ProgressPanelProps> = ({
  items,
  selectedId,
  onSelect,
  onConvertOne,
  onCancelOne,
  onRemoveOne,
  onPreview,
  onDownloadOne,
}) => {
  if (items.length === 0) return null;

  const readyCount = items.filter((i) => i.progress.stage === 'done').length;

  return (
    <div className="space-y-3">
      {/* Queue header */}
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[#1A1A1A]">Conversion Queue</h2>
          <span className="text-[#666660]">
            {items.length} {items.length === 1 ? 'file' : 'files'} · {readyCount} ready
          </span>
        </div>
        <span className="text-[11px] text-[#666660]">
          Target: EPUB 3.0 Reflowable
        </span>
      </div>

      {/* Cards */}
      <div className="space-y-3">
        {items.map((item) => {
          const busy = isBusy(item.progress.stage);
          const selected = item.id === selectedId;
          const isDone = item.progress.stage === 'done';
          const isError = item.progress.stage === 'error';
          const isOcr = item.result?.usedOcr || item.progress.stage === 'ocr';

          const statusWord = isDone
            ? 'Ready'
            : busy
            ? 'Processing'
            : isError
            ? 'Error'
            : 'Queued';

          const subMeta = [
            formatBytes(item.file.size),
            item.result?.pageCount ? `${item.result.pageCount} pages` : null,
            item.result
              ? item.result.usedOcr
                ? 'Scanned PDF'
                : 'Text layer detected'
              : item.progress.stage === 'ocr'
              ? 'Scanned PDF'
              : 'PDF document',
          ]
            .filter(Boolean)
            .join(' · ');

          const progressLabel = isError
            ? item.error || item.progress.message
            : isDone
            ? item.result?.usedOcr
              ? 'Ready · Grayscale E-Ink optimized'
              : `Ready · ${item.result?.chapters.length ?? 0} chapters indexed`
            : item.progress.currentPage && item.progress.totalPages
            ? `${item.progress.message || 'Extracting text'} · Page ${item.progress.currentPage}/${item.progress.totalPages}`
            : item.progress.message || 'Ready to convert';

          return (
            <div
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`rounded-xl border bg-white p-4 transition-all cursor-pointer ${
                selected
                  ? 'border-[#1E3A2F] shadow-xs'
                  : 'border-[#E5E5E0] hover:border-[#C8C7C0]'
              }`}
            >
              {/* Top row */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F5F4F0] text-[#4A4A45] border border-[#EAE9E4]">
                    {isOcr ? (
                      <ScanText className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-[#1A1A1A]">
                        {item.file.name}
                      </h3>
                      {selected && (
                        <span className="inline-flex items-center rounded bg-[#EDF3F0] px-2 py-0.5 text-[11px] font-medium text-[#1E3A2F]">
                          Editing Metadata
                        </span>
                      )}
                      {isOcr && (
                        <span className="inline-flex items-center rounded bg-[#F2F1EC] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#5C5C56]">
                          OCR
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[#666660]">{subMeta}</p>
                  </div>
                </div>

                <span
                  className={`shrink-0 text-xs font-medium ${
                    isError
                      ? 'text-red-600'
                      : isDone
                      ? 'text-[#1E3A2F]'
                      : 'text-[#666660]'
                  }`}
                >
                  {statusWord}
                </span>
              </div>

              {/* Progress bar */}
              <div className="mt-3.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#ECEBE6]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isError ? 'bg-red-500' : 'bg-[#1E3A2F]'
                    }`}
                    style={{
                      width: `${Math.min(100, Math.max(0, item.progress.percent))}%`,
                    }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`truncate ${
                      isError ? 'text-red-600 font-medium' : 'text-[#666660]'
                    }`}
                  >
                    {progressLabel}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[#666660]">
                    {Math.round(item.progress.percent)}%
                  </span>
                </div>
              </div>

              {/* Bottom action row */}
              <div
                className="mt-3 flex items-center justify-between border-t border-[#F0EFEA] pt-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div>
                  {!busy && (
                    <button
                      type="button"
                      onClick={() => onRemoveOne(item.id)}
                      className="text-xs font-medium text-[#666660] hover:text-[#1A1A1A] transition-colors cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {item.progress.stage === 'idle' && (
                    <button
                      type="button"
                      onClick={() => onConvertOne(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A2F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162B23] transition-colors cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Convert
                    </button>
                  )}

                  {busy && (
                    <button
                      type="button"
                      onClick={() => onCancelOne(item.id)}
                      className="inline-flex items-center rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}

                  {isError && (
                    <button
                      type="button"
                      onClick={() => onConvertOne(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}

                  {isDone && (
                    <>
                      <button
                        type="button"
                        onClick={() => onPreview(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E0] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadOne(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A2F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162B23] transition-colors cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download .epub
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
