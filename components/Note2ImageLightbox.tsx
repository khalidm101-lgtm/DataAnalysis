import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { isValidNote2ImageDataUrl, type Note2ImageItem } from '../utils/note2Media';

interface Note2ImageLightboxProps {
  images: Note2ImageItem[];
  activeIndex: number;
  onChangeIndex: (index: number) => void;
  onClose: () => void;
}

export function Note2ImageLightbox({
  images,
  activeIndex,
  onChangeIndex,
  onClose,
}: Note2ImageLightboxProps) {
  const safeImages = images.filter((img) => isValidNote2ImageDataUrl(img.dataUrl));
  const boundedIndex =
    safeImages.length > 0 ? Math.min(Math.max(0, activeIndex), safeImages.length - 1) : 0;
  const current = safeImages[boundedIndex];

  useEffect(() => {
    if (!current) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && safeImages.length > 1) {
        onChangeIndex((boundedIndex - 1 + safeImages.length) % safeImages.length);
      } else if (e.key === 'ArrowRight' && safeImages.length > 1) {
        onChangeIndex((boundedIndex + 1) % safeImages.length);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [current, boundedIndex, safeImages.length, onChangeIndex, onClose]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Note 2 image preview"
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-2.5 text-slate-200">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-white">{current.name}</p>
            <p className="text-[11px] text-slate-400">
              Image {boundedIndex + 1} of {safeImages.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative flex flex-1 items-center justify-center overflow-auto bg-slate-950 p-4">
          <img
            src={current.dataUrl}
            alt={current.name}
            className="max-h-[72vh] max-w-full rounded-lg object-contain"
          />

          {safeImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  onChangeIndex((boundedIndex - 1 + safeImages.length) % safeImages.length)
                }
                aria-label="Previous image"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/85 p-2 text-white transition-colors hover:bg-slate-800"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => onChangeIndex((boundedIndex + 1) % safeImages.length)}
                aria-label="Next image"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/85 p-2 text-white transition-colors hover:bg-slate-800"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
