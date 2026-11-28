import type { Attachment, ChatMessage } from "../types";

/** Keep in sync with backend MAX_UPLOAD_MB (the server enforces it too). */
export const MAX_FILE_MB = 9;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const IMAGE_EXT = ["jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp"];
const AUDIO_EXT = ["mp3", "m4a", "wav", "ogg"];
const VIDEO_EXT = ["mp4", "mov", "webm"];
const DOC_EXT = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "txt", "csv", "md", "json", "zip", "rar", "7z"];

/** Value for <input type="file" accept="…"> — photos from the gallery/camera + the allowed documents. */
export const ACCEPT = ["image/*", ...[...IMAGE_EXT, ...DOC_EXT, ...AUDIO_EXT, ...VIDEO_EXT].map((e) => `.${e}`)].join(",");

export const extOf = (name: string): string => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? "").toLowerCase();

export const isImageName = (name: string) => IMAGE_EXT.includes(extOf(name));
export const isSupportedName = (name: string) =>
  [...IMAGE_EXT, ...DOC_EXT, ...AUDIO_EXT, ...VIDEO_EXT].includes(extOf(name));

export const mediaKind = (name: string): "audio" | "video" | null =>
  AUDIO_EXT.includes(extOf(name)) ? "audio" : VIDEO_EXT.includes(extOf(name)) ? "video" : null;

export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
};

/** Coloured badge for a document type (white text on every colour passes contrast). */
export const fileBadge = (name: string): { label: string; className: string } => {
  const ext = extOf(name);
  const label = (ext || "file").toUpperCase().slice(0, 4);
  if (ext === "pdf") return { label, className: "bg-red-600" };
  if (["doc", "docx", "rtf", "odt", "txt", "md"].includes(ext)) return { label, className: "bg-blue-600" };
  if (["xls", "xlsx", "csv", "ods", "json"].includes(ext)) return { label, className: "bg-emerald-700" };
  if (["ppt", "pptx", "odp"].includes(ext)) return { label, className: "bg-orange-700" };
  if (["zip", "rar", "7z"].includes(ext)) return { label, className: "bg-amber-700" };
  if (AUDIO_EXT.includes(ext)) return { label, className: "bg-purple-600" };
  if (VIDEO_EXT.includes(ext)) return { label, className: "bg-pink-600" };
  return { label, className: "bg-slate-600" };
};

/** Same wording the server uses for chat lists, quotes and notifications. */
export const messagePreview = (m: Pick<ChatMessage, "content" | "attachment">): string => {
  const att = m.attachment;
  if (!att) return m.content;
  if (att.kind === "image") return m.content ? `📷 ${m.content}` : "📷 Photo";
  return `📎 ${att.name || "File"}`;
};

// ───────── Cloudinary delivery URLs ─────────
// Stored URL = the original. For display we ask Cloudinary for a smaller, auto-format version.
const transformUrl = (url: string, transformation: string): string =>
  /^https:\/\/res\.cloudinary\.com\/.+\/image\/upload\//.test(url)
    ? url.replace("/image/upload/", `/image/upload/${transformation}/`)
    : url; // blob: previews, other hosts, raw files → unchanged

export const thumbUrl = (url: string, width = 640) => transformUrl(url, `f_auto,q_auto,w_${width},c_limit`);
export const viewUrl = (url: string) => transformUrl(url, "f_auto,q_auto,w_2000,c_limit");
export const downloadUrl = (url: string) => transformUrl(url, "fl_attachment");

// ───────── make photos small BEFORE uploading (this is what makes sending photos feel instant) ─────────
const MAX_SIDE = 2048;

/**
 * Phone photos are often 4–12 MB. Scaling to ≤2048 px and re-encoding as JPEG gives ~300–800 KB
 * that still looks sharp on any screen, so the upload takes a second instead of ten.
 * GIFs (animation) and already-small images are sent untouched; any failure falls back to the original.
 */
export const prepareImage = async (file: File): Promise<File> => {
  if (extOf(file.name) === "gif" || file.type === "image/gif") return file;
  if (file.size < 600 * 1024) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file; // e.g. HEIC in a browser that can't decode it — Cloudinary converts it for us
  }

  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.fillStyle = "#ffffff"; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;

    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
};

/** Local, instant preview of a file that is still uploading (shown in the bubble until the server answers). */
export const localAttachment = (file: File, previewUrl: string | null): Attachment => ({
  url: previewUrl ?? "",
  kind: isImageName(file.name) ? "image" : "file",
  name: file.name,
  mimeType: file.type,
  bytes: file.size,
  width: null,
  height: null,
});
