const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { startServer, registerUser, connectUsers } = require("./helpers");

const MB = 1024 * 1024;

describe("photos, files and documents (Cloudinary)", () => {
    let t, alice, bob, carol, cloud, assets, destroyed;

    before(async () => {
        assets = new Map(); // `${resourceType}/${publicId}` → what the fake Cloudinary "stored"
        destroyed = [];

        // fake Cloudinary Admin API: GET /<cloud>/resources/<type>/upload/<public id>, POST /<cloud>/<type>/destroy
        cloud = http.createServer((req, res) => {
            const url = decodeURIComponent(req.url);
            const get = /^\/demo\/resources\/(image|raw)\/upload\/(.+)$/.exec(url);
            const del = /^\/demo\/(image|raw)\/destroy$/.exec(url);
            res.setHeader("Content-Type", "application/json");

            if (req.method === "GET" && get) {
                const a = assets.get(`${get[1]}/${get[2]}`);
                if (!a) return res.writeHead(404).end(JSON.stringify({ error: { message: "not found" } }));
                return res.end(JSON.stringify({ ...a, public_id: get[2], resource_type: get[1] }));
            }
            if (req.method === "POST" && del) {
                let raw = "";
                req.on("data", (c) => (raw += c));
                return req.on("end", () => {
                    destroyed.push(new URLSearchParams(raw).get("public_id"));
                    res.end(JSON.stringify({ result: "ok" }));
                });
            }
            res.writeHead(500).end("{}");
        });
        await new Promise((r) => cloud.listen(0, "127.0.0.1", r));

        process.env.CLOUDINARY_API_BASE = `http://127.0.0.1:${cloud.address().port}`;
        delete process.env.CLOUDINARY_CLOUD_NAME;
        delete process.env.CLOUDINARY_API_KEY;
        delete process.env.CLOUDINARY_API_SECRET;
        delete process.env.CLOUDINARY_URL;

        t = await startServer();
        [alice, bob, carol] = [await registerUser(t.api, "Alice"), await registerUser(t.api, "Bob"), await registerUser(t.api, "Carol")];
        await connectUsers(t.api, alice, bob); // carol is NOT connected to alice
    });

    after(async () => {
        await t.stop();
        await new Promise((r) => cloud.close(r));
        delete process.env.CLOUDINARY_API_BASE;
        delete process.env.CLOUDINARY_URL;
    });

    const ticket = (token, body) => t.api("POST", "/api/chat/upload-signature", token, { receiverId: bob.id, ...body });
    const fakeUpload = (ticketData, extra = {}) =>
        assets.set(`${ticketData.resourceType}/${ticketData.publicId}`, {
            bytes: 200 * 1024,
            secure_url: `https://res.cloudinary.com/demo/${ticketData.resourceType}/upload/v1/${ticketData.publicId}`,
            width: 800,
            height: 600,
            ...extra,
        });

    it("says clearly when Cloudinary keys are missing", async () => {
        const r = await ticket(alice.token, { fileName: "a.pdf", size: 1000 });
        assert.equal(r.status, 503);
        assert.match(r.data.message, /Cloudinary/);
    });

    it("hands out a correctly signed, per-user upload ticket", async () => {
        process.env.CLOUDINARY_URL = "cloudinary://key123:secret456@demo"; // the single-URL form works too
        const r = await ticket(alice.token, { fileName: "Report Q1.pdf", size: 2 * MB });
        assert.equal(r.status, 200);
        assert.equal(r.data.resourceType, "raw");
        assert.equal(r.data.cloudName, "demo");
        assert.equal(r.data.apiKey, "key123");
        assert.ok(r.data.publicId.startsWith(`Achat/${alice.id}_`), "everything goes into the single Achat folder");
        assert.equal(r.data.publicId.split("/").length, 2, "no sub-folders");
        assert.equal(r.data.assetFolder, "Achat");
        assert.ok(r.data.publicId.endsWith("-Report_Q1.pdf"), "document keeps its name + extension");
        assert.equal(r.data.maxBytes, 9 * MB);

        const expected = crypto
            .createHash("sha1")
            .update(`asset_folder=Achat&public_id=${r.data.publicId}&timestamp=${r.data.timestamp}secret456`)
            .digest("hex");
        assert.equal(r.data.signature, expected);

        const img = await ticket(alice.token, { fileName: "holiday.JPG", size: 3 * MB });
        assert.equal(img.data.resourceType, "image");
        assert.ok(!/\.jpg$/i.test(img.data.publicId), "images get their format from Cloudinary");
    });

    it("rejects too-big, empty, dangerous and not-connected uploads before anything is uploaded", async () => {
        assert.equal((await ticket(alice.token, { fileName: "big.pdf", size: 9 * MB + 1 })).status, 413);
        assert.equal((await ticket(alice.token, { fileName: "exactly.pdf", size: 9 * MB })).status, 200);
        assert.equal((await ticket(alice.token, { fileName: "a.pdf", size: 0 })).status, 400);
        assert.equal((await ticket(alice.token, { fileName: "virus.exe", size: 10 })).status, 400);
        assert.equal((await ticket(alice.token, { fileName: "page.html", size: 10 })).status, 400);
        assert.equal((await ticket(alice.token, { fileName: "logo.svg", size: 10 })).status, 400);

        const stranger = await t.api("POST", "/api/chat/upload-signature", alice.token, { receiverId: carol.id, fileName: "a.pdf", size: 10 });
        assert.equal(stranger.status, 403);
        assert.equal((await t.api("POST", "/api/chat/upload-signature", null, {})).status, 401);
    });

    it("sends a photo with a caption: URL is stored, both people see it, previews say 'Photo'", async () => {
        const { data: tk } = await ticket(alice.token, { fileName: "cat.png", size: 200 * 1024 });
        fakeUpload(tk);

        const sent = await t.api("POST", "/api/chat/send", alice.token, {
            receiverId: bob.id,
            content: "look at this!",
            attachment: { publicId: tk.publicId, resourceType: "image", name: "cat.png", mimeType: "image/png" },
        });
        assert.equal(sent.status, 200);
        assert.equal(sent.data.content, "look at this!");
        assert.equal(sent.data.attachment.kind, "image");
        assert.equal(sent.data.attachment.url, `https://res.cloudinary.com/demo/image/upload/v1/${tk.publicId}`);
        assert.equal(sent.data.attachment.width, 800);
        assert.equal(sent.data.attachment.publicId, undefined, "internal id is not exposed");

        const history = await t.api("GET", `/api/chat/${alice.id}`, bob.token);
        assert.equal(history.data.messages[0].attachment.name, "cat.png");

        const list = await t.api("GET", "/api/users/connections", bob.token);
        assert.equal(list.data.find((u) => u._id === alice.id).lastMessage, "📷 look at this!");

        const doc = await mongoDoc(sent.data._id);
        assert.equal(doc.attachment.url, sent.data.attachment.url, "the URL lives in MongoDB");
    });

    it("sends a document with no text, and finds it by file name", async () => {
        const { data: tk } = await ticket(alice.token, { fileName: "Invoice 2026.pdf", size: 1 * MB });
        fakeUpload(tk, { bytes: 1 * MB });

        const sent = await t.api("POST", "/api/chat/send", alice.token, {
            receiverId: bob.id,
            attachment: { publicId: tk.publicId, resourceType: "raw", name: "Invoice 2026.pdf" },
        });
        assert.equal(sent.status, 200);
        assert.equal(sent.data.content, "");
        assert.equal(sent.data.attachment.kind, "file");
        assert.equal(sent.data.attachment.bytes, 1 * MB);

        const list = await t.api("GET", "/api/users/connections", bob.token);
        assert.equal(list.data.find((u) => u._id === alice.id).lastMessage, "📎 Invoice 2026.pdf");

        const found = await t.api("GET", `/api/chat/${bob.id}/search?q=invoice`, alice.token);
        assert.equal(found.data.results.length, 1);

        const reply = await t.api("POST", "/api/chat/send", bob.token, { receiverId: alice.id, content: "thanks", replyToId: sent.data._id });
        assert.equal(reply.data.replyTo.content, "📎 Invoice 2026.pdf");
    });

    it("refuses forged attachments (other user's folder, missing file, wrong type, oversize)", async () => {
        const send = (attachment) => t.api("POST", "/api/chat/send", alice.token, { receiverId: bob.id, attachment });

        // an asset that belongs to BOB's folder
        const { data: bobTicket } = await t.api("POST", "/api/chat/upload-signature", bob.token, { receiverId: alice.id, fileName: "x.png", size: 10 });
        fakeUpload(bobTicket);
        assert.equal((await send({ publicId: bobTicket.publicId, resourceType: "image", name: "x.png" })).status, 400);

        // never uploaded
        const { data: ghost } = await ticket(alice.token, { fileName: "ghost.png", size: 10 });
        const missing = await send({ publicId: ghost.publicId, resourceType: "image", name: "ghost.png" });
        assert.equal(missing.status, 400);
        assert.match(missing.data.message, /not found/);

        // name says .exe / resource type doesn't match the name
        const { data: ok } = await ticket(alice.token, { fileName: "ok.png", size: 10 });
        fakeUpload(ok);
        assert.equal((await send({ publicId: ok.publicId, resourceType: "image", name: "ok.exe" })).status, 400);
        assert.equal((await send({ publicId: ok.publicId, resourceType: "raw", name: "ok.png" })).status, 400);
        assert.equal((await send({ publicId: `Achat/${alice.id}_x/../${bob.id}_x`, resourceType: "image", name: "ok.png" })).status, 400);
        assert.equal((await send({ publicId: `Achat/${alice.id}_x/sub`, resourceType: "image", name: "ok.png" })).status, 400, "no sub-folders");
        assert.equal((await send({ publicId: `other/${alice.id}_x`, resourceType: "image", name: "ok.png" })).status, 400, "only the Achat folder");

        // the client lied about the size: Cloudinary says 20 MB → refused AND removed
        const { data: huge } = await ticket(alice.token, { fileName: "huge.pdf", size: 1000 });
        fakeUpload(huge, { bytes: 20 * MB });
        const big = await send({ publicId: huge.publicId, resourceType: "raw", name: "huge.pdf" });
        assert.equal(big.status, 413);
        await new Promise((r) => setTimeout(r, 100));
        assert.ok(destroyed.includes(huge.publicId), "oversized upload is deleted from Cloudinary");

        // text-less, attachment-less messages are still rejected
        assert.equal((await t.api("POST", "/api/chat/send", alice.token, { receiverId: bob.id })).status, 400);
    });

    it("deleting for everyone removes the file from MongoDB and Cloudinary", async () => {
        const { data: tk } = await ticket(alice.token, { fileName: "secret.png", size: 10 });
        fakeUpload(tk);
        const sent = await t.api("POST", "/api/chat/send", alice.token, {
            receiverId: bob.id,
            attachment: { publicId: tk.publicId, resourceType: "image", name: "secret.png" },
        });

        const del = await t.api("DELETE", `/api/chat/message/${sent.data._id}?scope=everyone`, alice.token);
        assert.equal(del.status, 200);
        await new Promise((r) => setTimeout(r, 100));

        assert.ok(destroyed.includes(tk.publicId));
        assert.equal((await mongoDoc(sent.data._id)).attachment?.url, undefined);

        const history = await t.api("GET", `/api/chat/${alice.id}`, bob.token);
        const m = history.data.messages.find((x) => x._id === sent.data._id);
        assert.equal(m.deleted, true);
        assert.equal(m.attachment, null);
    });

    async function mongoDoc(id) {
        const { mongoose } = require("./helpers");
        return mongoose.connection.collection("messages").findOne({ _id: new mongoose.Types.ObjectId(id) });
    }
});
