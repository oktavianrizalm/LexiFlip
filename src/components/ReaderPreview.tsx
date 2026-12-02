import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  BookOpen,
  Minus,
  Plus,
  ArrowLeft,
  ArrowRight,
  List,
  Search,
} from 'lucide-react';
import type { Chapter, ExtractedImage } from '../types';

type ReaderTheme = 'eink' | 'sepia' | 'dark';

export interface ReaderBook {
  title: string;
  author?: string;
  chapters: Chapter[];
  images: ExtractedImage[];
  cover?: ExtractedImage;
}

interface ReaderPreviewProps {
  book: ReaderBook;
  onClose: () => void;
  onDownload?: () => void;
}

const THEME_STYLES: Record<
  ReaderTheme,
  { label: string; bg: string; text: string; border: string; muted: string; footerBg: string }
> = {
  eink: {
    label: 'E-Ink',
    bg: 'bg-[#FAF9F6]',
    text: 'text-[#1A1A1A]',
    border: 'border-[#E5E5E0]',
    muted: 'text-[#666660]',
    footerBg: 'bg-white',
  },
  sepia: {
    label: 'Sepia',
    bg: 'bg-[#F4ECD8]',
    text: 'text-[#3D2E1E]',
    border: 'border-[#DFD2B5]',
    muted: 'text-[#7C664A]',
    footerBg: 'bg-[#EFE5CC]',
  },
  dark: {
    label: 'Dark',
    bg: 'bg-[#161618]',
    text: 'text-[#E4E4E7]',
    border: 'border-zinc-800',
    muted: 'text-zinc-400',
    footerBg: 'bg-[#1C1C1F]',
  },
};

function extractBodyHtml(xhtml: string): string {
  const match = xhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return match ? match[1] : xhtml;
}

export const ReaderPreview: React.FC<ReaderPreviewProps> = ({
  book,
  onClose,
  onDownload,
}) => {
  const chapters = book.chapters;
  const storageKey = `lexiflip:lastChapter:${book.title || 'untitled'}`;
  const [activeIndex, setActiveIndex] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isInteger(saved) && saved >= 0 && saved < chapters.length) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 0;
  });
  const [theme, setTheme] = useState<ReaderTheme>('eink');
  const [fontSize, setFontSize] = useState(17);
  const [showMobileToc, setShowMobileToc] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Persist last read chapter in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(activeIndex));
    } catch {
      // ignore storage errors
    }
  }, [storageKey, activeIndex]);

  // Keyboard shortcuts: Left/Right arrows for chapter navigation, Escape to close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        setActiveIndex((i) => Math.min(chapters.length - 1, i + 1));
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chapters.length, onClose]);

  const filteredChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return chapters.map((ch, idx) => ({ ch, idx }));
    }
    return chapters
      .map((ch, idx) => ({ ch, idx }))
      .filter(
        ({ ch }) =>
          ch.title.toLowerCase().includes(q) ||
          ch.markdown.toLowerCase().includes(q) ||
          ch.xhtml.toLowerCase().includes(q)
      );
  }, [chapters, searchQuery]);

  // Create object URLs inside useEffect (React 19 StrictMode-safe) so cleanup
  // never revokes URLs still cached in useMemo.
  const [imageUrlMap, setImageUrlMap] = useState<Map<string, string>>(
    () => new Map()
  );

  useEffect(() => {
    const map = new Map<string, string>();
    const allImages = [
      ...book.images,
      ...(book.cover ? [book.cover] : []),
    ];
    for (const img of allImages) {
      const blob = new Blob([img.data as BlobPart], { type: img.mimeType });
      map.set(img.filename, URL.createObjectURL(blob));
    }
    setImageUrlMap(map);

    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [book.images, book.cover]);

  const activeChapter = chapters[activeIndex];

  const renderedHtml = useMemo(() => {
    if (!activeChapter) return '';
    let html = extractBodyHtml(activeChapter.xhtml);
    for (const [filename, blobUrl] of imageUrlMap.entries()) {
      const encoded = encodeURIComponent(filename);
      const candidates = [
        `../images/${filename}`,
        `./images/${filename}`,
        `/images/${filename}`,
        `images/${filename}`,
      ];
      if (encoded !== filename) {
        candidates.push(
          `../images/${encoded}`,
          `./images/${encoded}`,
          `/images/${encoded}`,
          `images/${encoded}`
        );
      }
      for (const target of candidates) {
        html = html.split(target).join(blobUrl);
      }
    }
    return html;
  }, [activeChapter, imageUrlMap]);

  const themeStyle = THEME_STYLES[theme];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#FAF9F6]">
      {/* Top bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E5E0] bg-white px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setShowMobileToc((v) => !v)}
            className="md:hidden rounded-lg p-1.5 text-[#4A4A45] hover:bg-[#F2F1EC] cursor-pointer"
            title="Table of Contents"
          >
            <List className="h-4 w-4" />
          </button>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1E3A2F] text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-[#1A1A1A]">
              {book.title || 'Untitled Book'}
            </h2>
            <p className="truncate text-[11px] text-[#666660]">
              {book.author ? `${book.author} · ` : ''}
              {chapters.length} {chapters.length === 1 ? 'chapter' : 'chapters'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Theme selector */}
          <div className="inline-flex rounded-lg bg-[#F2F1EC] p-0.5">
            {(['eink', 'sepia', 'dark'] as ReaderTheme[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  theme === t
                    ? 'bg-white text-[#1A1A1A] shadow-xs'
                    : 'text-[#666660] hover:text-[#1A1A1A]'
                }`}
              >
                {THEME_STYLES[t].label}
              </button>
            ))}
          </div>

          {/* Font size stepper */}
          <div className="inline-flex items-center rounded-lg border border-[#E5E5E0] bg-white">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(13, s - 1))}
              className="px-2 py-1.5 text-[#666660] hover:text-[#1A1A1A] cursor-pointer"
              title="Decrease font size"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="px-1.5 text-xs font-mono text-[#1A1A1A]">
              {fontSize}px
            </span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(26, s + 1))}
              className="px-2 py-1.5 text-[#666660] hover:text-[#1A1A1A] cursor-pointer"
              title="Increase font size"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {onDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A2F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162B23] transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download .epub
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E5E0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            Close
          </button>
        </div>
      </header>

      {/* Body: Sidebar TOC + Reading pane */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Chapters sidebar */}
        <aside
          className={`${
            showMobileToc
              ? 'absolute inset-y-0 left-0 z-20 flex w-64 shadow-xl'
              : 'hidden md:flex w-64'
          } shrink-0 flex-col border-r border-[#E5E5E0] bg-white overflow-y-auto`}
        >
          <div className="flex items-center justify-between border-b border-[#F0EFEA] px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#666660]">
            <span>Table of Contents</span>
            <span className="font-mono font-normal">{chapters.length}</span>
          </div>
          <div className="border-b border-[#F0EFEA] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9A9A92]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chapters..."
                className="w-full rounded-lg border border-[#E5E5E0] bg-[#FAF9F6] py-1.5 pl-8 pr-2.5 text-xs text-[#1A1A1A] focus:border-[#1E3A2F] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
          <nav className="space-y-0.5 p-2.5">
            {filteredChapters.map(({ ch, idx }) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setActiveIndex(idx);
                  setShowMobileToc(false);
                }}
                className={`w-full rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  idx === activeIndex
                    ? 'bg-[#1E3A2F] font-medium text-white'
                    : 'text-[#4A4A45] hover:bg-[#F5F4F0] hover:text-[#1A1A1A]'
                }`}
              >
                <span className="line-clamp-2">{ch.title || `Chapter ${idx + 1}`}</span>
              </button>
            ))}
            {filteredChapters.length === 0 && (
              <p className="px-3 py-4 text-center text-xs text-[#666660]">
                No matching chapters.
              </p>
            )}
          </nav>
        </aside>

        {/* Main reading pane */}
        <div
          className={`flex-1 overflow-y-auto px-6 py-10 sm:px-14 transition-colors ${themeStyle.bg} ${themeStyle.text}`}
        >
          <article
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.75 }}
            className="mx-auto max-w-[680px] font-serif [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:pb-3 [&_h1]:mb-6 [&_h1]:border-b [&_h1]:border-current/10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-8 [&_h2]:mb-3 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-6 [&_h3]:mb-2 [&_p]:mb-5 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-5 [&_blockquote]:border-l-2 [&_blockquote]:border-[#1E3A2F]/40 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:opacity-85 [&_img]:max-w-full [&_img]:h-auto [&_img]:my-6 [&_img]:rounded-lg [&_figure]:my-6 [&_figcaption]:mt-2 [&_figcaption]:text-center [&_figcaption]:text-xs [&_figcaption]:font-sans [&_figcaption]:opacity-65 [&_pre]:overflow-x-auto [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:bg-black/5 [&_pre]:text-sm [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:p-2 [&_td]:border [&_td]:p-2"
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        </div>
      </div>

      {/* Footer chapter navigation */}
      <footer
        className={`flex items-center justify-between border-t px-4 py-2.5 sm:px-6 text-xs ${themeStyle.footerBg} ${themeStyle.border} ${themeStyle.muted}`}
      >
        <button
          type="button"
          disabled={activeIndex === 0}
          onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-current/15 px-3 py-1.5 font-medium hover:bg-black/5 disabled:opacity-35 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Previous
        </button>
        <span className="font-medium">
          Chapter {activeIndex + 1} of {chapters.length}
        </span>
        <button
          type="button"
          disabled={activeIndex >= chapters.length - 1}
          onClick={() => setActiveIndex((i) => Math.min(chapters.length - 1, i + 1))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-current/15 px-3 py-1.5 font-medium hover:bg-black/5 disabled:opacity-35 cursor-pointer"
        >
          Next
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </footer>
    </div>
  );
};
