import type { UploadedAsset } from "../types";
import { fileBadge, formatBytes } from "../utils/files";

/** A file the person picked: it starts uploading right away, so "send" is instant. */
export interface Draft {
  id: string;
  file: File;
  previewUrl: string | null;
  status: "preparing" | "uploading" | "ready" | "error";
  progress: number; // 0–100
  size: number; // bytes that are really uploaded (photos are compressed first)
  asset?: UploadedAsset;
  error?: string;
}

interface Props {
  draft: Draft;
  onRemove: () => void;
  onRetry: () => void;
}

const AttachmentDraftStrip = ({ draft, onRemove, onRetry }: Props) => {
  const badge = fileBadge(draft.file.name);
  const busy = draft.status === "preparing" || draft.status === "uploading";

  const statusText =
    draft.status === "preparing"
      ? "Preparing…"
      : draft.status === "uploading"
        ? `Uploading… ${draft.progress}%`
        : draft.status === "ready"
          ? `${formatBytes(draft.size)} · Ready to send`
          : draft.error;

  return (
    <div className="flex items-center gap-2 px-4 pt-2.5">
      <div className="flex-1 min-w-0 flex items-center gap-3 rounded-xl bg-panel border border-line p-2">
        {draft.previewUrl ? (
          <img src={draft.previewUrl} alt="" className="w-12 h-12 rounded-lg object-cover flex-shrink-0 bg-wash" />
        ) : (
          <span className={`w-12 h-12 rounded-lg flex items-center justify-center text-white text-xs font-bold flex-shrink-0 ${badge.className}`}>
            {badge.label}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink truncate">{draft.file.name}</p>
          <p className={`text-xs ${draft.status === "error" ? "text-red-700 dark:text-red-300" : "text-ink-2"}`} role={draft.status === "error" ? "alert" : "status"}>
            {statusText}
          </p>
          {busy && (
            <div className="h-1.5 mt-1.5 rounded-full bg-wash overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={draft.progress}>
              <div className="h-full bg-brand transition-[width] duration-200" style={{ width: `${Math.max(draft.progress, 4)}%` }} />
            </div>
          )}
        </div>

        {draft.status === "error" && (
          <button onClick={onRetry} className="text-[13px] font-medium px-3 py-1.5 rounded-full bg-brand hover:bg-brand-hover text-white flex-shrink-0">
            Retry
          </button>
        )}
      </div>

      <button onClick={onRemove} aria-label="Remove attachment" className="p-2 rounded-full text-ink-3 hover:bg-wash flex-shrink-0">
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

export default AttachmentDraftStrip;
