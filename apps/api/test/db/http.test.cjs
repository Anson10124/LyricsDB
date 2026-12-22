const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");
const { connectTestDatabase } = require("./helpers/database.cjs");

// The API started as it is deployed (node dist/main.js, NODE_ENV=production).
// The rate limit guard, input validation, CORS, the error format, the body size
// limit and the proxy setting are switched on in main.ts and AppModule only, so
// no test of a single controller or service notices when one of them is not.

// Refuses to go on unless TEST_DATABASE_URL is a test database
connectTestDatabase();

const ADMIN_TOKEN = "t".repeat(40);
// No such track: nothing here writes to the database
const TRACK = "/api/tracks/791f8b9b-9593-46ce-9852-b1801d88a5d1";
let server;
let output = "";
let base;

async function freePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["dist/main.js"], {
    cwd: path.resolve(__dirname, "../.."),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      ADMIN_TOKEN,
      // As when they are not set, whatever this machine has
      TRUST_PROXY: "",
      CLIENT_IP_HEADER: "",
      TURNSTILE_SECRET_KEY: "",
      TURNSTILE_DISABLED: "",
    },
  });
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));
  for (let waited = 0; ; waited += 100) {
    const up = await fetch(`${base}/api/health`).then((res) => res.ok, () => false);
    if (up) return;
    if (server.exitCode !== null || waited > 30_000) {
      throw new Error(`The API didn't start:\n${output}`);
    }
    await sleep(100);
  }
});

after(async () => {
  server.kill("SIGKILL");
  if (server.exitCode === null && server.signalCode === null) await once(server, "exit");
});

// Each test is another client, as the reverse proxy in front reports it
const from = (ip, spoofed = "") => ({ "X-Forwarded-For": `${spoofed}${ip}` });
const post = (url, body, headers) =>
  fetch(base + url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

test("any site can read the API's answers, with their limits, and no browser misreads them", async () => {
  const res = await fetch(`${base}/api/health`, {
    headers: { Origin: "https://example.com", ...from("203.0.113.1") },
  });

  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const readable = res.headers.get("access-control-expose-headers").split(",");
  for (const name of ["Retry-After", "X-Match-Track-Id", "X-Lyrics-Translation"]) {
    assert.ok(readable.includes(name), `a page can't read ${name}`);
  }
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(res.headers.get("strict-transport-security"), /^max-age=31536000/);
  assert.equal(res.headers.get("x-powered-by"), null);
  // The limits every route has
  assert.equal(res.headers.get("x-ratelimit-limit-short"), "15");
  assert.equal(res.headers.get("x-ratelimit-limit-medium"), "120");
});

test("a request with an unknown field or a bad value gets a 400 that says why", async () => {
  const res = await fetch(`${base}/api/tracks/search?q=lights&limit=99&page=2`, {
    headers: from("203.0.113.2"),
  });

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    statusCode: 400,
    message: "property page should not exist; Search limit cannot exceed 50.",
    error: "Bad Request",
  });
});

test("the edit of a long song is read whole", async () => {
  // About 1 MB. Without a Turnstile key an edit is refused in production, which
  // is only decided once the body has been read.
  const lyrics = Array.from({ length: 12_000 }, (_, i) =>
    [[1, i * 1000, 400, "Zorb "], [1, i * 1000 + 400, 400, "ul "], [1, i * 1000 + 800, 100, "ka"]],
  );
  assert.ok(JSON.stringify(lyrics).length > 500_000);

  const res = await post(`${TRACK}/edit`, { lyrics }, from("203.0.113.3"));

  assert.equal(res.status, 403);
  assert.match((await res.json()).message, /Human verification isn't configured/);
});

test("a client can't get around a rate limit by making up addresses", async () => {
  const statuses = [];
  let last;
  // The proxy adds the real address after whatever the client sent itself
  for (let i = 0; i < 11; i++) {
    last = await post(`${TRACK}/edit`, {}, from("203.0.113.4", `198.51.100.${i}, `));
    statuses.push(last.status);
  }
  assert.deepEqual(statuses, [...Array(10).fill(403), 429]);
  assert.match(last.headers.get("retry-after-medium"), /^\d+$/);
  assert.equal((await last.json()).error, "Too Many Requests");

  const someoneElse = await post(`${TRACK}/edit`, {}, from("203.0.113.5"));
  assert.equal(someoneElse.status, 403, "another client still has its own limit");
});

test("admin routes answer 401 without the token, and let it through", async () => {
  const client = from("203.0.113.6");
  for (const headers of [client, { ...client, Authorization: `Bearer ${ADMIN_TOKEN}x` }]) {
    for (const action of ["verify", "unverify"]) {
      assert.equal((await post(`${TRACK}/${action}`, {}, headers)).status, 401);
    }
    assert.equal((await fetch(`${base}${TRACK}/revisions`, { headers })).status, 401);
  }

  const admin = { ...client, Authorization: `Bearer ${ADMIN_TOKEN}` };
  assert.equal((await post(`${TRACK}/verify`, {}, admin)).status, 404, "no such track");
});
