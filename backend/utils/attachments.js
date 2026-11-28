/**
 * Rules for chat attachments: which files are allowed, how they are named, and how a message
 * with an attachment is summarised in lists / quotes / notifications.
 */
const { decrypt } = require("./crypto");

// Shown inline as pictures (Cloudinary "image" assets)
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp"]);

// Everything else is a downloadable file (Cloudinary "raw" assets).
// An allow-list on purpose: no .exe / .js / .html / .svg … that could run or carry scripts.
const FILE_EXT = new Set([
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "txt", "csv", "md", "json",
    "zip", "rar", "7z", "mp3", "m4a", "wav", "ogg", "mp4", "mov", "webm",
]);

const extOf = (name = "") => {
    const m = /\.([a-z0-9]{1,8})$/i.exec(String(name));
    return m ? m[1].toLowerCase() : "";
};

/** → { kind: "image" | "file", resourceType: "image" | "raw", ext } or null when not allowed */
const classify = (fileName) => {
    const ext = extOf(fileName);
    if (IMAGE_EXT.has(ext)) return { kind: "image", resourceType: "image", ext };
    if (FILE_EXT.has(ext)) return { kind: "file", resourceType: "raw", ext };
    return null;
};

/** Safe display / storage name: no path, no control characters, max 120 chars. */
const cleanName = (name) => {
    const base = String(name || "file").split(/[\\/]/).pop();
    const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim().slice(-120);
    return cleaned || "file";
};

/** URL-safe version used inside the Cloudinary public id (keeps the extension for downloads). */
const slugName = (name) => cleanName(name).replace(/[^\w.\-]+/g, "_").replace(/^\.+/, "").slice(-80) || "file";

const cleanMime = (m) => (/^[\w.+-]+\/[\w.+-]+$/.test(String(m || "")) ? String(m).slice(0, 100) : "");

/** Short text for chat lists, quoted replies and notifications. */
const previewText = (msg) => {
    const text = decrypt(msg.content);
    const att = msg.attachment;
    if (!att || !att.url) return text;
    if (att.kind === "image") return text ? `📷 ${text}` : "📷 Photo";
    return `📎 ${att.name || "File"}`;
};

/** The only attachment fields a client may see. */
const toClientAttachment = (att) =>
    att && att.url
        ? {
              url: att.url,
              kind: att.kind,
              name: att.name,
              mimeType: att.mimeType || "",
              bytes: att.bytes || 0,
              width: att.width || null,
              height: att.height || null,
          }
        : null;

module.exports = { classify, cleanName, slugName, cleanMime, previewText, toClientAttachment, extOf };
