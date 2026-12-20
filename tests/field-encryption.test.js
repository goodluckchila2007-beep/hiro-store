"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { encryptField, decryptField, resolveKey } = require("../lib/field-encryption");

const key = Buffer.alloc(32, 7).toString("base64");

test("seller bank fields encrypt and decrypt with authenticated AES-256-GCM", () => {
    const encrypted = encryptField("0123456789", resolveKey(key));
    assert.match(encrypted, /^enc:v1:/);
    assert.notEqual(encrypted, "0123456789");
    assert.equal(decryptField(encrypted, resolveKey(key)), "0123456789");
    assert.equal(decryptField(encrypted, resolveKey(Buffer.alloc(32, 8).toString("base64"))), null);
});

test("encryption is randomized and blank values remain null", () => {
    const a = encryptField("account", resolveKey(key));
    const b = encryptField("account", resolveKey(key));
    assert.notEqual(a, b);
    assert.equal(encryptField("", resolveKey(key)), null);
});

test("invalid or missing encryption keys fail closed", () => {
    assert.throws(() => resolveKey("short"));
    assert.throws(() => encryptField("secret", null), /not configured/);
    assert.equal(decryptField("legacy-plaintext", resolveKey(key)), null);
});
