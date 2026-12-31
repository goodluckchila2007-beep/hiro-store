"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");

const MAX_BYTES = 5 * 1024 * 1024;
const ROOT = path.resolve(process.env.ESCROW_PROOF_STORAGE_DIR || path.join(__dirname, "..", "private-uploads", "escrow-proofs"));
const MIME_EXT = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });

function stripJpegMetadata(input) {
    if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new Error("Invalid JPEG image.");
    const chunks = [input.subarray(0, 2)];
    let offset = 2;
    while (offset < input.length) {
        if (input[offset] !== 0xff) throw new Error("Malformed JPEG image.");
        const markerStart = offset;
        while (input[offset] === 0xff) offset++;
        const marker = input[offset++];
        if (marker === 0xd9) { chunks.push(input.subarray(markerStart, offset)); break; }
        if (marker === 0xda) { chunks.push(input.subarray(markerStart)); offset = input.length; break; }
        if ([0xd8,0x01,0xd0,0xd1,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7].includes(marker)) {
            chunks.push(input.subarray(markerStart, offset)); continue;
        }
        if (offset + 2 > input.length) throw new Error("Malformed JPEG segment.");
        const length = input.readUInt16BE(offset);
        if (length < 2 || offset + length > input.length) throw new Error("Malformed JPEG segment length.");
        const end = offset + length;
        if (![0xe1,0xed,0xfe].includes(marker)) chunks.push(input.subarray(markerStart, end));
        offset = end;
    }
    const output = Buffer.concat(chunks);
    if (output.length < 4 || output[output.length - 2] !== 0xff || output[output.length - 1] !== 0xd9) throw new Error("Incomplete JPEG image.");
    return output;
}

function stripPngMetadata(input) {
    const signature = Buffer.from([137,80,78,71,13,10,26,10]);
    if (input.length < 20 || !input.subarray(0,8).equals(signature)) throw new Error("Invalid PNG image.");
    const chunks = [input.subarray(0,8)];
    let offset = 8, ended = false;
    while (offset + 12 <= input.length) {
        const length = input.readUInt32BE(offset);
        const end = offset + 12 + length;
        if (end > input.length) throw new Error("Malformed PNG chunk.");
        const type = input.toString("ascii", offset + 4, offset + 8);
        if (!["eXIf","iTXt","tEXt","zTXt","tIME"].includes(type)) chunks.push(input.subarray(offset, end));
        offset = end;
        if (type === "IEND") { ended = true; break; }
    }
    if (!ended || offset !== input.length) throw new Error("Incomplete or trailing PNG data.");
    return Buffer.concat(chunks);
}

function stripWebpMetadata(input) {
    if (input.length < 20 || input.toString("ascii",0,4) !== "RIFF" || input.toString("ascii",8,12) !== "WEBP") throw new Error("Invalid WebP image.");
    const chunks = [input.subarray(8,12)];
    let offset = 12, imageChunk = false;
    while (offset + 8 <= input.length) {
        const type = input.toString("ascii", offset, offset + 4);
        const size = input.readUInt32LE(offset + 4);
        const end = offset + 8 + size + (size % 2);
        if (end > input.length) throw new Error("Malformed WebP chunk.");
        if (["VP8 ","VP8L","VP8X","ALPH","ANIM","ANMF"].includes(type)) imageChunk = true;
        if (!["EXIF","XMP "].includes(type)) chunks.push(input.subarray(offset, end));
        offset = end;
    }
    if (offset !== input.length || !imageChunk) throw new Error("Incomplete WebP image.");
    const body = Buffer.concat(chunks);
    const header = Buffer.alloc(8);
    header.write("RIFF",0,"ascii");
    header.writeUInt32LE(body.length,4);
    return Buffer.concat([header,body]);
}

function sanitizeImage(buffer, mimeType) {
    if (!Object.prototype.hasOwnProperty.call(MIME_EXT, mimeType)) throw new Error("Only JPEG, PNG and WebP images are accepted.");
    if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > MAX_BYTES) throw new Error("Image must be between 16 bytes and 5 MB.");
    if (mimeType === "image/jpeg") return stripJpegMetadata(buffer);
    if (mimeType === "image/png") return stripPngMetadata(buffer);
    if (mimeType === "image/webp") return stripWebpMetadata(buffer);
    throw new Error("Only JPEG, PNG and WebP images are accepted.");
}

function storePrivateImage(buffer, mimeType) {
    const sanitized = sanitizeImage(buffer, mimeType);
    const sha256 = crypto.createHash("sha256").update(sanitized).digest("hex");
    const storageKey = crypto.randomUUID() + "." + MIME_EXT[mimeType];
    fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(ROOT, storageKey), sanitized, { flag: "wx", mode: 0o600 });
    return { storageKey, sha256, mimeType, sizeBytes: sanitized.length };
}

function readPrivateImage(storageKey) {
    const safe = path.basename(String(storageKey || ""));
    if (!safe || safe !== storageKey) throw new Error("Invalid private image key.");
    return fs.readFileSync(path.join(ROOT, safe));
}

function privateImageUpload() {
    return express.raw({ type: Object.keys(MIME_EXT), limit: MAX_BYTES });
}

module.exports = { MAX_BYTES, ROOT, sanitizeImage, storePrivateImage, readPrivateImage, privateImageUpload };
