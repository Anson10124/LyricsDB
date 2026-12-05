const assert = require("node:assert/strict");
const { test } = require("node:test");
const { AppController } = require("../dist/app.controller.js");
const { AppService } = require("../dist/app.service.js");

// A database whose every query does what `answer` returns
function fakeDb(answer) {
  return { queries: 0, execute() { this.queries++; return answer(); } };
}

function fakeResponse() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; } };
}

async function health(db) {
  const res = fakeResponse();
  const body = await new AppController(new AppService(db)).getHealth(res);
  return { status: res.statusCode, body };
}

test("/health is ok when the database answers", async () => {
  const db = fakeDb(async () => [{ "?column?": 1 }]);
  const { status, body } = await health(db);
  assert.equal(status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.database, "ok");
  assert.equal(db.queries, 1);
});

test("/health answers 503 when the database refuses", async () => {
  const { status, body } = await health(
    fakeDb(async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
    }),
  );
  assert.equal(status, 503);
  assert.equal(body.status, "error");
  assert.equal(body.database, "unreachable");
  // The driver's error stays in the log, not the public answer
  assert.doesNotMatch(JSON.stringify(body), /ECONNREFUSED/);
});

test("/health doesn't wait for a database that never answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = health(fakeDb(() => new Promise(() => {})));
  t.mock.timers.tick(3000);
  const { status, body } = await pending;
  assert.equal(status, 503);
  assert.equal(body.database, "unreachable");
});
