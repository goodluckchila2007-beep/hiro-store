"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseYanjiestoreResponse, createYanjiestorePlayerChecker } = require("../lib/yanjiestore-player-checker");

test("parses nickname and account-created country from Yanjiestore HTML", () => {
    const result = parseYanjiestoreResponse("<div>Nickname: <b>Test Player</b></div><p>Akun Dibuat Negara: Indonesia</p>");
    assert.deepEqual(result, { status: "found", nickname: "Test Player", accountCountry: "Indonesia" });
});

test("does not parse labels hidden in scripts or HTML comments", () => {
    const html = "<script>Nickname: Fake Player</script><!-- Akun Dibuat Negara: Fake Country --><p>Service unavailable</p>";
    assert.equal(parseYanjiestoreResponse(html).status, "unavailable");
});

test("normalizes a not-found response", () => {
    assert.equal(parseYanjiestoreResponse("<p>Player not found</p>").status, "not_found");
});

test("checker sends the expected query parameters without exposing provider details to the client", async () => {
    let captured;
    const checker = createYanjiestorePlayerChecker({
        fetch: async (url, options) => {
            captured = { url: String(url), options };
            return new Response("<p>Nickname: Player One</p><p>Akun Dibuat Negara: Philippines</p>", { status: 200 });
        }
    });
    const result = await checker.checkAccount("12345678", "1234");
    assert.equal(new URL(captured.url).searchParams.get("ID"), "12345678");
    assert.equal(new URL(captured.url).searchParams.get("server"), "1234");
    assert.equal(captured.options.redirect, "error");
    assert.equal(result.nickname, "Player One");
    assert.equal(result.accountCountry, "Philippines");
});

test("rejects oversized provider responses without parsing them", async () => {
    const checker = createYanjiestorePlayerChecker({
        fetch: async () => new Response("x".repeat(256 * 1024 + 1), { status: 200 })
    });
    const result = await checker.checkAccount("12345678", "1234");
    assert.equal(result.status, "unavailable");
    assert.equal(result.nickname, null);
});

test("rejects malformed IDs and non-approved endpoints", async () => {
    const checker = createYanjiestorePlayerChecker({ fetch: async () => { throw new Error("should not fetch"); } });
    await assert.rejects(() => checker.checkAccount("abc", "1234"), { code: "INVALID_PLAYER_DETAILS" });
    assert.throws(() => createYanjiestorePlayerChecker({ endpoint: "http://yanjiestore.com/submitt.php" }), /approved HTTPS host/);
});
