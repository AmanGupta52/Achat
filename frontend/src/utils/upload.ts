import api, { getErrorMessage } from "../api";
import type { UploadedAsset } from "../types";

interface UploadTicket {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  publicId: string;
  resourceType: "image" | "raw";
  uploadUrl: string;
  maxBytes: number;
  assetFolder?: string; // the single Cloudinary folder ("Achat")
}

interface CloudinaryReply {
  public_id?: string;
  error?: { message?: string };
}

/** Cloudinary's own limit (10 MB on the free plan) can be lower than ours (9 MB) → say so clearly. */
const friendlyError = (message: string | undefined): string => {
  const limit = /maximum is (\d+)/i.exec(message ?? "")?.[1];
  if (limit) {
    const mb = Math.round(Number(limit) / (1024 * 1024));
    return `Your Cloudinary plan only accepts files up to ${mb} MB. Send a smaller file or upgrade the plan.`;
  }
  return message ? `Upload failed: ${message}` : "Upload failed. Please try again.";
};

/**
 * Upload ONE file straight from the browser to Cloudinary (no detour through our server = fast).
 * 1) ask our backend for a signed ticket (it checks size, type and that you may message this person)
 * 2) POST the file to Cloudinary with live progress (0–100)
 * Rejects with an Error whose message is safe to show; rejects with `signal.reason`-style abort when cancelled.
 */
export const uploadToCloudinary = async (
  file: File,
  receiverId: string,
  onProgress: (percent: number) => void,
  signal: AbortSignal
): Promise<UploadedAsset> => {
  let ticket: UploadTicket;
  try {
    ({ data: ticket } = await api.post<UploadTicket>(
      "/api/chat/upload-signature",
      { receiverId, fileName: file.name, size: file.size },
      { signal }
    ));
  } catch (err) {
    if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
    throw new Error(getErrorMessage(err, "Could not start the upload."));
  }

  return new Promise<UploadedAsset>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    const done = () => signal.removeEventListener("abort", abort);

    const form = new FormData();
    form.append("api_key", ticket.apiKey);
    form.append("timestamp", String(ticket.timestamp));
    form.append("public_id", ticket.publicId);
    if (ticket.assetFolder) form.append("asset_folder", ticket.assetFolder); // part of the signature
    form.append("signature", ticket.signature);
    form.append("file", file); // the file goes last

    xhr.open("POST", ticket.uploadUrl);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      done();
      let body: CloudinaryReply | null = null;
      try {
        body = JSON.parse(xhr.responseText) as CloudinaryReply;
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.public_id) {
        onProgress(100);
        resolve({ publicId: body.public_id, resourceType: ticket.resourceType, name: file.name, mimeType: file.type });
      } else {
        reject(new Error(friendlyError(body?.error?.message)));
      }
    };
    xhr.onerror = () => {
      done();
      reject(new Error("Upload failed. Check your connection and try again."));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException("Upload cancelled", "AbortError"));
    };
    xhr.send(form);
  });
};
