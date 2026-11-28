/**
 * Tiny Cloudinary client (signed uploads + admin lookups) built on `fetch` and `crypto`,
 * so there is NO extra npm package to install.
 *
 * How uploads work (fast path):
 *   1. the app asks   POST /api/chat/upload-signature   → we return a signed, per-user upload ticket
 *   2. the browser uploads the file DIRECTLY to Cloudinary (never through this server)
 *   3. the app sends the chat message with the asset's public id; the server asks Cloudinary
 *      for the real size/type of that asset, then stores the URL in MongoDB
 *
 * Needs CLOUDINARY_CLOUD_NAME + CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET  (or one CLOUDINARY_URL).
 */
const crypto = require("crypto");

const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) > 0 ? Number(process.env.MAX_UPLOAD_MB) : 9;
const MAX_BYTES = Math.round(MAX_UPLOAD_MB * 1024 * 1024);

/**
 * Everything is stored in ONE Cloudinary folder (default "Achat"), nothing anywhere else.
 * Single level on purpose: letters, digits, "_" and "-" only.
 */
const FOLDER = String(process.env.CLOUDINARY_FOLDER || "Achat").replace(/[^\w-]/g, "") || "Achat";

/**
 * New Cloudinary accounts (since June 2024) use "dynamic folder mode": the path inside a public ID does
 * NOT put the asset into a Media Library folder — `asset_folder` does. We send both, so the files show up
 * in the "Achat" folder in either mode. (If an old fixed-mode account ever rejects it, set
 * CLOUDINARY_SEND_ASSET_FOLDER=false; there the public ID path already decides the folder.)
 */
const sendAssetFolder = () => String(process.env.CLOUDINARY_SEND_ASSET_FOLDER).toLowerCase() !== "false";

/** Read at call time (not at start-up) so the keys can change without reloading modules. */
const config = () => {
    let cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    let apiKey = process.env.CLOUDINARY_API_KEY;
    let apiSecret = process.env.CLOUDINARY_API_SECRET;

    if ((!cloudName || !apiKey || !apiSecret) && process.env.CLOUDINARY_URL) {
        // cloudinary://<api_key>:<api_secret>@<cloud_name>
        const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(process.env.CLOUDINARY_URL.trim());
        if (m) [, apiKey, apiSecret, cloudName] = m;
    }
    return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
};

const isConfigured = () => !!config();

const apiBase = () => (process.env.CLOUDINARY_API_BASE || "https://api.cloudinary.com/v1_1").replace(/\/$/, "");

/** Cloudinary signature: sort params, join as k=v&k=v, append the secret, SHA-1. */
const sign = (params, apiSecret) => {
    const toSign = Object.keys(params)
        .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
        .sort()
        .map((k) => `${k}=${params[k]}`)
        .join("&");
    return crypto.createHash("sha1").update(toSign + apiSecret).digest("hex");
};

/** Signed ticket the browser needs to upload ONE file with exactly this public id. */
const createUploadTicket = ({ publicId, resourceType }) => {
    const cfg = config();
    const timestamp = Math.round(Date.now() / 1000);
    return {
        cloudName: cfg.cloudName,
        apiKey: cfg.apiKey,
        timestamp,
        publicId,
        resourceType,
        assetFolder: sendAssetFolder() ? FOLDER : undefined,
        signature: sign({ public_id: publicId, timestamp, asset_folder: sendAssetFolder() ? FOLDER : undefined }, cfg.apiSecret),
        uploadUrl: `${apiBase()}/${cfg.cloudName}/${resourceType}/upload`,
        maxBytes: MAX_BYTES,
    };
};

const encodePath = (publicId) => publicId.split("/").map(encodeURIComponent).join("/");

/**
 * What Cloudinary REALLY stored for this public id (never trust the client's claims).
 * → { bytes, secureUrl, width, height, format }  |  null when it doesn't exist
 * Throws on network / rate-limit / auth problems.
 */
const getAsset = async (publicId, resourceType) => {
    const cfg = config();
    const res = await fetch(`${apiBase()}/${cfg.cloudName}/resources/${resourceType}/upload/${encodePath(publicId)}`, {
        headers: { Authorization: `Basic ${Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString("base64")}` },
        signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
        const err = new Error(`Cloudinary lookup failed (${res.status})`);
        err.status = res.status;
        throw err;
    }
    const data = await res.json();
    return {
        bytes: Number(data.bytes) || 0,
        secureUrl: data.secure_url,
        width: data.width || undefined,
        height: data.height || undefined,
        format: data.format,
    };
};

/** Delete an asset (best effort — callers don't wait for it or fail because of it). */
const destroyAsset = async (publicId, resourceType = "image") => {
    try {
        const cfg = config();
        if (!cfg || !publicId) return false;

        const timestamp = Math.round(Date.now() / 1000);
        const body = new URLSearchParams({
            public_id: publicId,
            timestamp: String(timestamp),
            invalidate: "true",
            api_key: cfg.apiKey,
            signature: sign({ public_id: publicId, timestamp, invalidate: "true" }, cfg.apiSecret),
        });
        const res = await fetch(`${apiBase()}/${cfg.cloudName}/${resourceType}/destroy`, {
            method: "POST",
            body,
            signal: AbortSignal.timeout(10000),
        });
        return res.ok;
    } catch (err) {
        console.error("CLOUDINARY DESTROY ERROR:", err.message);
        return false;
    }
};

module.exports = { FOLDER, MAX_BYTES, MAX_UPLOAD_MB, isConfigured, createUploadTicket, getAsset, destroyAsset, sign };
