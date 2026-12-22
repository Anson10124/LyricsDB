import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { HttpClient, safeFetch } from "../src/utils/http.js";
import {
  assertSafeResolvedUrl,
  isPrivateAddress,
  isSafeUrl,
  SsrfError,
} from "../src/utils/ssrf-guard.js";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const resolvesTo =
  (...addresses: string[]) =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

// Answers each fetch in turn with the given status and Location header
function stubFetchSequence(answers: Array<{ status: number; location?: string }>) {
  const fetchMock = mock.fn(async () => {
    const answer = answers.shift() ?? { status: 200 };
    return new Response(answer.status === 200 ? '{"ok":true}' : null, {
      status: answer.status,
      headers: answer.location ? { location: answer.location } : {},
    });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("SSRF guard", () => {
  it("knows private and reserved addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
    for (const ip of ["93.184.216.34", "2606:4700::1111"]) {
      assert.equal(isPrivateAddress(ip), false, ip);
    }
  });

  it("refuses a private IPv4 address written as an IPv6 one", async () => {
    // new URL() turns the dotted part into hex: [::ffff:7f00:1]
    for (const host of [
      "[::ffff:127.0.0.1]",
      "[::ffff:169.254.169.254]",
      "[::ffff:a00:8]",
      "[::127.0.0.1]",
      "[64:ff9b::10.0.0.8]",
    ]) {
      assert.equal(isSafeUrl(`http://${host}/`), false, host);
      await assert.rejects(assertSafeResolvedUrl(`http://${host}/`), SsrfError, host);
    }
    // As a DNS answer spells them
    assert.equal(isPrivateAddress("::ffff:a00:1"), true);
    assert.equal(isPrivateAddress("fe80::1%eth0"), true);
    // A public address stays reachable in either spelling
    assert.equal(isSafeUrl("http://[::ffff:93.184.216.34]/"), true);
    assert.equal(isSafeUrl("http://[2606:4700::1111]/"), true);
  });

  it("refuses a public-looking name that resolves to a private address", async () => {
    await assert.rejects(
      assertSafeResolvedUrl("https://127.0.0.1.nip.io/x", resolvesTo("127.0.0.1")),
      SsrfError,
    );
    await assert.rejects(
      assertSafeResolvedUrl("https://mixed.example/x", resolvesTo("93.184.216.34", "10.0.0.8")),
      SsrfError,
    );
    await assertSafeResolvedUrl("https://api.example/x", resolvesTo("93.184.216.34"));
  });

  it("leaves a name that doesn't resolve for the request to fail on", async () => {
    await assertSafeResolvedUrl("https://nowhere.invalid/", async () => {
      throw new Error("ENOTFOUND");
    });
  });

  it("checks every redirect hop, not only the first URL", async () => {
    const fetchMock = stubFetchSequence([
      { status: 302, location: "http://169.254.169.254/latest/meta-data/" },
    ]);
    await assert.rejects(safeFetch("https://93.184.216.34/start"), SsrfError);
    assert.equal(fetchMock.mock.callCount(), 1);
  });

  it("follows safe redirects itself, and turns a POST into a GET after a 303", async () => {
    const fetchMock = stubFetchSequence([
      { status: 303, location: "/next" },
      { status: 200 },
    ]);
    const res = await safeFetch("https://93.184.216.34/start", { method: "POST", body: "x" });
    assert.equal(res.status, 200);
    const calls = fetchMock.mock.calls as unknown as Array<{ arguments: [string, RequestInit] }>;
    assert.equal(calls[0]!.arguments[1].redirect, "manual");
    assert.equal(calls[1]!.arguments[0], "https://93.184.216.34/next");
    assert.equal(calls[1]!.arguments[1].method, "GET");
    assert.equal(calls[1]!.arguments[1].body, undefined);
  });

  it("stops after too many redirects", async () => {
    stubFetchSequence(
      Array.from({ length: 10 }, () => ({ status: 301, location: "https://93.184.216.34/loop" })),
    );
    await assert.rejects(safeFetch("https://93.184.216.34/loop"), /Too many redirects/);
  });

  it("HttpClient goes through the same checks", async () => {
    stubFetchSequence([{ status: 307, location: "http://localhost/admin" }]);
    await assert.rejects(
      HttpClient.get("https://93.184.216.34/start", { bypassLimiter: true }),
      SsrfError,
    );
  });
});
