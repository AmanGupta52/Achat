import { useEffect } from "react";
import type { Attachment } from "../types";
import { downloadUrl, formatBytes, viewUrl } from "../utils/files";

/** Full-screen photo viewer: Esc / tap outside to close, download button. */
const ImageLightbox = ({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photo ${attachment.name}`}
      className="fixed inset-0 z-[60] bg-black/90 flex flex-col"
      onClick={onClose}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 pt-safe text-white" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <p className="font-medium truncate">{attachment.name}</p>
          <p className="text-sm text-white/70">{formatBytes(attachment.bytes)}</p>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <a
            href={downloadUrl(attachment.url)}
            download={attachment.name}
            aria-label="Download photo"
            className="p-2.5 rounded-full hover:bg-white/15 transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0 0l-4-4m4 4l4-4" />
            </svg>
          </a>
          <button onClick={onClose} aria-label="Close" className="p-2.5 rounded-full hover:bg-white/15 transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center p-3 pb-safe">
        <img
          src={viewUrl(attachment.url)}
          alt={attachment.name}
          onClick={(e) => e.stopPropagation()}
          className="max-w-full max-h-full object-contain rounded-lg"
        />
      </div>
    </div>
  );
};

export default ImageLightbox;
