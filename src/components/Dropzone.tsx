import React, { useCallback, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';

interface DropzoneProps {
  onFilesSelected: (files: File[]) => void;
  compact?: boolean;
  disabled?: boolean;
}

const SUPPORTED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.doc',
  '.rtf',
  '.odt',
  '.pptx',
  '.ppt',
  '.md',
  '.markdown',
  '.txt',
];

function isSupportedFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type === 'application/pdf' ||
    SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
  );
}

export const Dropzone: React.FC<DropzoneProps> = ({
  onFilesSelected,
  compact = false,
  disabled = false,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || disabled) return;
      const supported = Array.from(fileList).filter(isSupportedFile);
      if (supported.length > 0) {
        onFilesSelected(supported);
      }
    },
    [disabled, onFilesSelected]
  );

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const openPicker = () => {
    if (!disabled) {
      inputRef.current?.click();
    }
  };

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={openPicker}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') openPicker();
      }}
      className={`group flex flex-col items-center justify-center rounded-xl border border-dashed text-center transition-all cursor-pointer ${
        compact ? 'px-6 py-8' : 'px-6 py-12'
      } ${
        isDragging
          ? 'border-[#1E3A2F] bg-[#EDF3F0]/50'
          : 'border-[#D6D5CE] bg-white hover:border-[#1E3A2F]/50 hover:bg-[#FAF9F6]/60'
      } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.doc,.rtf,.odt,.pptx,.ppt,.md,.markdown,.txt,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#F2F1EC] text-[#4A4A45] group-hover:bg-[#1E3A2F] group-hover:text-white transition-colors">
        <FileUp className="h-5 w-5" />
      </div>

      <p className="text-sm font-semibold text-[#1A1A1A]">
        Drop documents here or browse
      </p>
      <p className="mt-1 max-w-md text-xs text-[#666660]">
        Supports PDF (text &amp; scanned OCR), DOCX, RTF, ODT, PPTX, and Markdown. Files never leave your device.
      </p>
    </div>
  );
};
