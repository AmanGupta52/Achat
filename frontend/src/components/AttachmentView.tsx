import { useCallback, useState } from "react";
import type { Attachment } from "../types";
import { fileBadge, formatBytes, mediaKind, thumbUrl } from "../utils/files";

interface Props {
  attachment: Attachment;
  pending: boolean;
  onOpenImage: (attachment: Attachment) => void;
}

const DownloadIcon = () => (
  <svg className="w-5 h-5 flex-shrink-0 text-ink-2" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0 0l-4-4m4 4l4-4" />
  </svg>
);

/** The photo / file / audio / video inside a message bubble. */
const AttachmentView = ({ attachment: a, pending, onOpenImage }: Props) => {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // a photo that is already cached never fires onLoad again, so check it when it mounts
  const imgRef = useCallback((el: HTMLImageElement | null) => {
    if (el?.complete && el.naturalWidth > 0) setLoaded(true);
  }, []);

  // ───────── photo ─────────
  if (a.kind === "image") {
    if (broken) {
      return (
        <div className="w-[min(68vw,18rem)] rounded-xl bg-wash text-ink-2 text-sm px-3 py-6 text-center">
          🖼️ Photo unavailable
        </div>
      );
    }
    const ratio = a.width && a.height ? Math.min(Math.max(a.width / a.height, 0.6), 2) : undefined;
    return (
      <button
        type="button"
        onClick={() => onOpenImage(a)}
        disabled={!a.url}
        aria-label={`Open photo ${a.name}`}
        className="relative block w-[min(68vw,18rem)] overflow-hidden rounded-xl bg-wash active:brightness-90 transition"
        style={ratio ? { aspectRatio: String(ratio) } : undefined}
      >
        <img
          ref={imgRef}
          src={thumbUrl(a.url)}
          alt={a.name}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={`w-full ${ratio ? "h-full" : "max-h-80"} object-cover select-none transition-opacity duration-200 ${
            pending ? "opacity-70" : loaded ? "opacity-100" : "opacity-0"
          }`}
        />
        {pending && (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </span>
        )}
      </button>
    );
  }

  const media = a.url ? mediaKind(a.name) : null;

  // ───────── audio / video players ─────────
  if (media === "audio") {
    return (
      <div className="w-64 max-w-full">
        <audio controls preload="none" src={a.url} className="w-full" />
        <p className="text-xs text-ink-2 truncate mt-1">{a.name} · {formatBytes(a.bytes)}</p>
      </div>
    );
  }
  if (media === "video") {
    return (
      <div className="w-64 max-w-full">
        <video controls preload="metadata" src={a.url} className="w-full max-h-64 rounded-lg bg-black" />
        <p className="text-xs text-ink-2 truncate mt-1">{a.name} · {formatBytes(a.bytes)}</p>
      </div>
    );
  }

  // ───────── document card ─────────
  const badge = fileBadge(a.name);
  const body = (
    <>
      <span className={`w-11 h-11 rounded-lg flex items-center justify-center text-white text-xs font-bold tracking-wide flex-shrink-0 ${badge.className}`}>
        {badge.label}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[15px] font-medium text-ink truncate">{a.name}</span>
        <span className="block text-xs text-ink-2">{formatBytes(a.bytes)} · {badge.label}</span>
      </span>
      {a.url && <DownloadIcon />}
    </>
  );
  const cls = "flex items-center gap-3 w-64 max-w-full rounded-xl bg-black/5 dark:bg-white/10 px-2.5 py-2 transition-colors";

  return a.url ? (
    <a href={a.url} target="_blank" rel="noopener noreferrer" download={a.name} className={`${cls} hover:bg-black/10 dark:hover:bg-white/15`}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
};

export default AttachmentView;
