const mongoose = require("mongoose");

// a message needs text unless it has an attachment
function needsText() {
    return !this.attachment || !this.attachment.url;
}

const MessageSchema = new mongoose.Schema(
    {
        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },

        receiver: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },

        // Text (encrypted). Optional only when the message carries an attachment (a photo without caption).
        content: {
            data: { type: String, required: needsText },
            iv: { type: String, required: needsText },
            tag: { type: String, required: needsText },
        },

        // File / image stored in Cloudinary — only its URL and details live in MongoDB
        attachment: {
            url: { type: String },
            publicId: { type: String },
            resourceType: { type: String, enum: ["image", "raw"] },
            kind: { type: String, enum: ["image", "file"] },
            name: { type: String },
            mimeType: { type: String },
            bytes: { type: Number },
            width: { type: Number },
            height: { type: Number },
        },

        // -----------------------------
        // DELIVERY STATUS
        // -----------------------------
        delivered: {
            type: Boolean,
            default: false,
        },

        deliveredAt: {
            type: Date,
        },

        // -----------------------------
        // READ STATUS
        // -----------------------------
        read: {
            type: Boolean,
            default: false,
            index: true,
        },

        readAt: {
            type: Date,
        },

        // -----------------------------
        // REPLY / REACTIONS / EDIT
        // -----------------------------
        replyTo: { type: mongoose.Schema.Types.ObjectId, ref: "Message", default: null },

        // one reaction per person per message
        reactions: [
            {
                _id: false,
                user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
                emoji: { type: String, required: true },
            },
        ],

        editedAt: { type: Date },

        // -----------------------------
        // DELETION
        // -----------------------------
        // "Delete for me": users who removed this message from their own view
        deletedFor: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

        // "Delete for everyone": the text is erased for both people
        deletedForEveryone: { type: Boolean, default: false },
        deletedAt: { type: Date },
    },
    { timestamps: true }
);

/**
 * -----------------------------
 * INDEXES (IMPORTANT)
 * -----------------------------
 */

// Fast chat query (existing)
MessageSchema.index({ sender: 1, receiver: 1, createdAt: 1 });

// Fast unread messages lookup
MessageSchema.index({ receiver: 1, read: 1 });

// Optional: sort conversations faster
MessageSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Message", MessageSchema);