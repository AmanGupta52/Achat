const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const cloud = require("../utils/cloudinary");
const { classify, slugName, cleanName, cleanMime } = require("../utils/attachments");

const NOT_CONFIGURED = "File sharing isn't set up on the server yet (Cloudinary keys are missing).";

/**
 * All files live in the single Cloudinary folder (default "Achat"). The owner's id is the start of the file
 * name — `Achat/<userId>_<unique>[-name.pdf]` — so ownership can be verified from the public id alone.
 */
const prefixFor = (userId) => `${cloud.FOLDER}/${userId}_`;

/** Exactly one level deep (no sub-folders, no "..") and starting with the user's own prefix. */
const ownsPublicId = (publicId, userId) =>
    publicId.startsWith(prefixFor(userId)) && publicId.split("/").length === 2 && !publicId.includes("..");

/**
 * 🎫 POST /api/chat/upload-signature   { receiverId, fileName, size }
 * Returns a short-lived, signed ticket so the browser can upload ONE file straight to Cloudinary.
 * Size and type are checked here, before a single byte is uploaded.
 */
exports.getUploadSignature = async (req, res) => {
    try {
        if (!cloud.isConfigured()) return res.status(503).json({ message: NOT_CONFIGURED });

        const userId = req.user._id;
        const { receiverId } = req.body;
        const fileName = typeof req.body.fileName === "string" ? req.body.fileName : "";
        const size = Number(req.body.size);

        if (!receiverId || !mongoose.isValidObjectId(receiverId)) {
            return res.status(400).json({ message: "Receiver is required" });
        }
        if (!(await User.exists({ _id: userId, connections: receiverId }))) {
            return res.status(403).json({ message: "You can only share files with your connections" });
        }

        const type = classify(fileName);
        if (!type) {
            return res.status(400).json({
                message: "This file type isn't supported. Send images, PDF, Office documents, text, audio, video or ZIP files.",
            });
        }
        if (!Number.isFinite(size) || size <= 0) {
            return res.status(400).json({ message: "Empty files can't be sent" });
        }
        if (size > cloud.MAX_BYTES) {
            return res.status(413).json({ message: `File is too large (max ${cloud.MAX_UPLOAD_MB} MB)` });
        }

        // unique, unguessable id. Documents keep their name (and extension) at the end so downloads are named properly.
        const unique = `${Date.now().toString(36)}${crypto.randomBytes(5).toString("hex")}`;
        const publicId =
            type.resourceType === "image"
                ? `${prefixFor(userId)}${unique}`
                : `${prefixFor(userId)}${unique}-${slugName(fileName)}`;

        return res.json(cloud.createUploadTicket({ publicId, resourceType: type.resourceType }));
    } catch (err) {
        console.error("UPLOAD SIGNATURE ERROR:", err);
        return res.status(500).json({ message: "Could not prepare the upload" });
    }
};

/**
 * Turn what the client claims (publicId + name) into a trusted attachment record, using what
 * Cloudinary itself reports about the file. Used by sendMessage.
 * → { attachment } or { error: { status, message } }
 */
exports.resolveAttachment = async (input, userId) => {
    if (!cloud.isConfigured()) return { error: { status: 503, message: NOT_CONFIGURED } };
    if (!input || typeof input !== "object") return { error: { status: 400, message: "Invalid attachment" } };

    const publicId = typeof input.publicId === "string" ? input.publicId : "";
    const resourceType = input.resourceType;
    const name = cleanName(input.name);
    const type = classify(name);

    if (
        !ownsPublicId(publicId, userId) ||
        !["image", "raw"].includes(resourceType) ||
        !type ||
        type.resourceType !== resourceType
    ) {
        return { error: { status: 400, message: "Invalid attachment" } };
    }

    let asset;
    try {
        asset = await cloud.getAsset(publicId, resourceType);
    } catch (err) {
        console.error("CLOUDINARY LOOKUP ERROR:", err.message);
        return { error: { status: 503, message: "The file service is busy. Please try again in a moment." } };
    }
    if (!asset) return { error: { status: 400, message: "The uploaded file was not found. Please upload it again." } };

    if (asset.bytes > cloud.MAX_BYTES) {
        cloud.destroyAsset(publicId, resourceType); // don't keep what we refuse
        return { error: { status: 413, message: `File is too large (max ${cloud.MAX_UPLOAD_MB} MB)` } };
    }

    return {
        attachment: {
            url: asset.secureUrl,
            publicId,
            resourceType,
            kind: type.kind,
            name,
            mimeType: cleanMime(input.mimeType),
            bytes: asset.bytes,
            width: asset.width,
            height: asset.height,
        },
    };
};
