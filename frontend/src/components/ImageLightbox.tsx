import { useCallback, useEffect, useRef, useState } from "react";
import { Browser } from "@capacitor/browser";
import type { Attachment } from "../types";
import { IS_NATIVE } from "../config";
import { downloadUrl, formatBytes, thumbUrl, viewUrl } from "../utils/files";
import { registerOverlay } from "../utils/overlay";

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const DISMISS_DISTANCE = 110; // px dragged down/up that closes the viewer
const TAP_SLOP = 10; // finger movement (px) that still counts as a tap
const TAP_MS = 300;
const DOUBLE_TAP_MS = 280;

interface Pt {
  x: number;
  y: number;
}
interface Pinch {
  dist: number;
  scale: number;
  mid: Pt;
  x: number;
  y: number;
}
interface Drag {
  start: Pt;
  x: number;
  y: number;
  t: number;
  moved: boolean;
  mode: "pan" | "dismiss" | "none";
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

const Icon = ({ d }: { d: string }) => (
  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
  </svg>
);
const DOWNLOAD_PATH = "M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0 0l-4-4m4 4l4-4";
const CLOSE_PATH = "M6 18L18 6M6 6l12 12";

/**
 * Full-screen photo viewer, built for phones:
 *  - pinch to zoom, drag to pan, double-tap to zoom in / out
 *  - swipe up / down to close (the backdrop fades as you drag)
 *  - tap the photo to hide / show the top bar, tap the black area (or Back / Esc) to close
 *  - shows the already-loaded chat thumbnail instantly, then fades in the sharp version
 */
const ImageLightbox = ({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) => {
  const thumbSrc = thumbUrl(attachment.url);
  const fullSrc = viewUrl(attachment.url);
  const sameSrc = thumbSrc === fullSrc; // local previews / non-Cloudinary hosts

  const [chrome, setChrome] = useState(true);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const ratio = useRef(attachment.width && attachment.height ? attachment.width / attachment.height : 0);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<Pinch | null>(null);
  const drag = useRef<Drag | null>(null);
  const lastTap = useRef<{ t: number; p: Pt } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const closing = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const requestClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    onCloseRef.current();
  }, []);

  // Esc, and the Android back button (see utils/overlay.ts)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && requestClose();
    window.addEventListener("keydown", onKey);
    const unregister = registerOverlay(requestClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      unregister();
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(closeTimer.current);
    };
  }, [requestClose]);

  // ───────── geometry helpers ─────────
  const stageSize = () => {
    const r = stageRef.current?.getBoundingClientRect();
    return { w: r?.width ?? window.innerWidth, h: r?.height ?? window.innerHeight };
  };

  /** Size of the photo as drawn at scale 1 (object-contain inside the stage). */
  const contentSize = () => {
    const { w: sw, h: sh } = stageSize();
    const r = ratio.current || sw / sh;
    const w = Math.min(sw, sh * r);
    return { sw, sh, w, h: w / r };
  };

  const limits = (scale: number) => {
    const c = contentSize();
    return { mx: Math.max(0, (c.w * scale - c.sw) / 2), my: Math.max(0, (c.h * scale - c.sh) / 2) };
  };

  /** Pointer position relative to the centre of the stage. */
  const toLocal = (e: { clientX: number; clientY: number }): Pt => {
    const r = stageRef.current?.getBoundingClientRect();
    return r ? { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) } : { x: 0, y: 0 };
  };

  const apply = (animate = false) => {
    const el = panelRef.current;
    if (!el) return;
    const { scale, x, y } = view.current;
    el.style.transition = animate ? "transform 200ms ease-out" : "none";
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  };

  const setBackdrop = (opacity: number, animate = false) => {
    const el = rootRef.current;
    if (!el) return;
    el.style.transition = animate ? "background-color 200ms ease-out" : "none";
    el.style.backgroundColor = `rgba(0, 0, 0, ${0.94 * opacity})`;
  };

  /** Put scale / position back inside the allowed range (after a pinch or a zoom). */
  const settle = () => {
    const v = view.current;
    v.scale = clamp(v.scale, 1, MAX_SCALE);
    const { mx, my } = limits(v.scale);
    v.x = v.scale === 1 ? 0 : clamp(v.x, -mx, mx);
    v.y = v.scale === 1 ? 0 : clamp(v.y, -my, my);
    apply(true);
    setBackdrop(1, true);
  };

  /** Zoom to `next`, keeping the point `focus` under the finger. */
  const zoomTo = (next: number, focus: Pt, animate: boolean) => {
    const v = view.current;
    const s = clamp(next, 1, MAX_SCALE);
    const cx = (focus.x - v.x) / v.scale;
    const cy = (focus.y - v.y) / v.scale;
    const { mx, my } = limits(s);
    v.scale = s;
    v.x = s === 1 ? 0 : clamp(focus.x - s * cx, -mx, mx);
    v.y = s === 1 ? 0 : clamp(focus.y - s * cy, -my, my);
    apply(animate);
  };

  const dismissWith = (direction: number) => {
    if (closing.current) return;
    closing.current = true;
    view.current.y = direction * stageSize().h;
    apply(true);
    setBackdrop(0, true);
    closeTimer.current = window.setTimeout(() => onCloseRef.current(), 180);
  };

  // ───────── taps ─────────
  const singleTap = (p: Pt) => {
    const c = contentSize();
    const v = view.current;
    const inside = Math.abs(p.x - v.x) <= (c.w * v.scale) / 2 && Math.abs(p.y - v.y) <= (c.h * v.scale) / 2;
    if (!inside && v.scale === 1) requestClose(); // tap on the black area closes
    else setChrome((shown) => !shown);
  };

  const handleTap = (p: Pt) => {
    const now = performance.now();
    const last = lastTap.current;
    if (last && now - last.t < DOUBLE_TAP_MS && dist(last.p, p) < 30) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = null;
      zoomTo(view.current.scale > 1.01 ? 1 : DOUBLE_TAP_SCALE, p, true);
      return;
    }
    lastTap.current = { t: now, p };
    tapTimer.current = window.setTimeout(() => {
      lastTap.current = null;
      singleTap(p);
    }, DOUBLE_TAP_MS - 20);
  };

  // ───────── pointer gestures (one finger = pan / swipe-to-close, two fingers = pinch) ─────────
  const onPointerDown = (e: React.PointerEvent) => {
    if (closing.current) return;
    try {
      stageRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* not fatal */
    }
    const p = toLocal(e);
    pointers.current.set(e.pointerId, p);

    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        dist: dist(a, b) || 1,
        scale: view.current.scale,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        x: view.current.x,
        y: view.current.y,
      };
      drag.current = null;
      window.clearTimeout(tapTimer.current);
      lastTap.current = null;
    } else if (pointers.current.size === 1) {
      drag.current = { start: p, x: view.current.x, y: view.current.y, t: performance.now(), moved: false, mode: "none" };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = toLocal(e);
    pointers.current.set(e.pointerId, p);
    const v = view.current;

    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = clamp(pinch.current.scale * (dist(a, b) / pinch.current.dist), 0.6, MAX_SCALE * 1.2);
      // keep the photo point that started under the fingers' midpoint under them as they move
      const cx = (pinch.current.mid.x - pinch.current.x) / pinch.current.scale;
      const cy = (pinch.current.mid.y - pinch.current.y) / pinch.current.scale;
      v.scale = s;
      v.x = mid.x - s * cx;
      v.y = mid.y - s * cy;
      apply();
      return;
    }

    const d = drag.current;
    if (!d) return;
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;

    if (!d.moved && Math.hypot(dx, dy) > TAP_SLOP) {
      d.moved = true;
      d.mode = v.scale > 1.01 ? "pan" : Math.abs(dy) > Math.abs(dx) ? "dismiss" : "none";
      window.clearTimeout(tapTimer.current);
    }
    if (d.mode === "pan") {
      const { mx, my } = limits(v.scale);
      v.x = clamp(d.x + dx, -mx, mx);
      v.y = clamp(d.y + dy, -my, my);
      apply();
    } else if (d.mode === "dismiss") {
      v.y = d.y + dy;
      apply();
      setBackdrop(1 - Math.min(Math.abs(v.y) / (stageSize().h * 0.5), 1) * 0.85);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = toLocal(e);
    pointers.current.delete(e.pointerId);

    if (pinch.current) {
      if (pointers.current.size < 2) {
        pinch.current = null;
        settle();
        const rest = [...pointers.current.values()][0];
        // one finger stays down → carry on panning with it (and never treat it as a tap)
        drag.current = rest
          ? { start: rest, x: view.current.x, y: view.current.y, t: performance.now(), moved: true, mode: view.current.scale > 1.01 ? "pan" : "none" }
          : null;
      }
      return;
    }

    const d = drag.current;
    drag.current = null;
    if (!d || e.type === "pointercancel") {
      if (d?.mode === "dismiss") settle();
      return;
    }

    if (!d.moved && performance.now() - d.t < TAP_MS) handleTap(p);
    else if (d.mode === "dismiss") {
      if (Math.abs(view.current.y) > DISMISS_DISTANCE) dismissWith(view.current.y > 0 ? 1 : -1);
      else {
        view.current.y = 0;
        apply(true);
        setBackdrop(1, true);
      }
    }
  };

  // mouse wheel / trackpad zoom (desktop browsers)
  const onWheel = (e: React.WheelEvent) => {
    zoomTo(view.current.scale * Math.exp(-e.deltaY * 0.002), toLocal(e), false);
  };

  // ───────── download ─────────
  const canDownload = !!attachment.url && !attachment.url.startsWith("blob:");
  const openInBrowser = () => {
    // <a download> does nothing inside the Android WebView, so hand the file to the system browser
    Browser.open({ url: downloadUrl(attachment.url) }).catch(() => {});
  };

  const failed = sameSrc ? thumbFailed : thumbFailed && fullFailed;
  const sharp = sameSrc ? thumbLoaded : fullLoaded;
  const rememberRatio = (img: HTMLImageElement) => {
    if (!attachment.width && img.naturalWidth && img.naturalHeight) ratio.current = img.naturalWidth / img.naturalHeight;
  };

  const photoClass = "absolute inset-0 w-full h-full object-contain pointer-events-none select-none";

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Photo ${attachment.name}`}
      className="lightbox-in fixed inset-0 z-[60] overflow-hidden select-none"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.94)" }}
    >
      {/* photo + gestures (fills the whole screen so the photo can use all of it) */}
      <div
        ref={stageRef}
        className="absolute inset-0 touch-none overscroll-contain"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      >
        <div ref={panelRef} className="absolute inset-0 will-change-transform">
          {!thumbFailed && (
            <img
              src={thumbSrc}
              alt={sameSrc ? attachment.name : ""}
              draggable={false}
              className={photoClass}
              onLoad={(e) => {
                rememberRatio(e.currentTarget);
                setThumbLoaded(true);
              }}
              onError={() => setThumbFailed(true)}
            />
          )}
          {!sameSrc && !fullFailed && (
            <img
              src={fullSrc}
              alt={attachment.name}
              draggable={false}
              className={`${photoClass} transition-opacity duration-200 ${fullLoaded ? "opacity-100" : "opacity-0"}`}
              onLoad={(e) => {
                rememberRatio(e.currentTarget);
                setFullLoaded(true);
              }}
              onError={() => setFullFailed(true)}
            />
          )}
        </div>

        {!sharp && !failed && (
          <span className="absolute left-1/2 bottom-24 -translate-x-1/2 pointer-events-none" role="status" aria-label="Loading photo">
            <span className="block w-7 h-7 border-2 border-white/80 border-t-transparent rounded-full animate-spin" />
          </span>
        )}
        {failed && (
          <p className="absolute inset-0 flex items-center justify-center text-white/80 text-sm pointer-events-none">🖼️ Photo unavailable</p>
        )}
      </div>

      {/* top bar — tap the photo to hide / show it */}
      <div
        className={`absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 px-4 py-3 pt-safe text-white
          bg-gradient-to-b from-black/70 to-transparent transition-opacity duration-200
          ${chrome ? "opacity-100" : "opacity-0 pointer-events-none"}`}
      >
        <div className="min-w-0">
          <p className="font-medium truncate">{attachment.name}</p>
          <p className="text-sm text-white/70">{formatBytes(attachment.bytes)}</p>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {canDownload &&
            (IS_NATIVE ? (
              <button type="button" onClick={openInBrowser} aria-label="Download photo" className="p-3 rounded-full active:bg-white/20 hover:bg-white/15 transition-colors">
                <Icon d={DOWNLOAD_PATH} />
              </button>
            ) : (
              <a
                href={downloadUrl(attachment.url)}
                download={attachment.name}
                aria-label="Download photo"
                className="p-3 rounded-full active:bg-white/20 hover:bg-white/15 transition-colors"
              >
                <Icon d={DOWNLOAD_PATH} />
              </a>
            ))}
          <button type="button" onClick={requestClose} aria-label="Close" className="p-3 rounded-full active:bg-white/20 hover:bg-white/15 transition-colors">
            <Icon d={CLOSE_PATH} />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ImageLightbox;
