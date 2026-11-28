const express = require("express");
const router = express.Router();

const auth = require("../middleware/authMiddleware");
const c = require("../controllers/chatController");
const upload = require("../controllers/uploadController");
const rateLimit = require("../utils/rateLimit");

// signing is cheap but talks to Cloudinary later → at most 60 tickets / minute / user
const uploadLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, name: "upload", key: (req) => String(req.user._id) });

router.use(auth);

router.post("/upload-signature", uploadLimiter, upload.getUploadSignature); // ticket for a direct Cloudinary upload
router.post("/send", c.sendMessage);                      // send ({ content?, attachment?, replyToId? })
router.put("/read/:userId", c.markAsRead);                // mark conversation as read

router.put("/message/:id/reaction", c.reactToMessage);    // { emoji } (null removes)
router.put("/message/:id", c.editMessage);                // { content }
router.delete("/message/:id", c.deleteMessage);           // ?scope=me | everyone

router.get("/:userId/search", c.searchMessages);          // ?q=
router.get("/:userId", c.getMessages);                    // ?limit=&before=

module.exports = router;
