const assert = require("node:assert/strict");
const { test } = require("node:test");
const { HttpException, HttpStatus } = require("@nestjs/common");
const { ThrottlerException } = require("@nestjs/throttler");

const { AllExceptionsFilter } = require("../dist/common/filters/http-exception.filter.js");
const { IpRateLimiterService } = require("../dist/common/rate-limiter/ip-rate-limiter.service.js");

// A minimal Express response and Nest ArgumentsHost around it
function capture(exception) {
  const sent = { status: undefined, body: undefined, headers: {} };
  const response = {
    headersSent: false,
    setHeader(name, value) {
      sent.headers[name.toLowerCase()] = value;
    },
    status(code) {
      sent.status = code;
      return this;
    },
    json(body) {
      sent.body = body;
      return this;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => response }) };
  new AllExceptionsFilter().catch(exception, host);
  return sent;
}

test("a 429 from the IP limiter keeps retryAfter and rateLimitType, and sends Retry-After", () => {
  const limiter = new IpRateLimiterService({ uncachedRpm: 1 });
  try {
    limiter.consume("203.0.113.9", "uncached");
    let thrown;
    try {
      limiter.consume("203.0.113.9", "uncached");
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof HttpException);

    const sent = capture(thrown);
    assert.equal(sent.status, HttpStatus.TOO_MANY_REQUESTS);
    assert.equal(sent.body.error, "Too Many Requests");
    assert.equal(sent.body.rateLimitType, "uncached");
    assert.equal(typeof sent.body.retryAfter, "number");
    assert.ok(sent.body.retryAfter >= 1 && sent.body.retryAfter <= 60);
    assert.equal(sent.headers["retry-after"], String(sent.body.retryAfter));
  } finally {
    limiter.onModuleDestroy();
  }
});

test("a throttler 429 is titled Too Many Requests", () => {
  const sent = capture(new ThrottlerException());
  assert.equal(sent.status, HttpStatus.TOO_MANY_REQUESTS);
  assert.equal(sent.body.error, "Too Many Requests");
  assert.equal(sent.body.retryAfter, undefined);
});

test("other errors don't gain rate limit fields", () => {
  const sent = capture(new HttpException({ message: "nope", error: "Bad Request" }, 400));
  assert.deepEqual(sent.body, { statusCode: 400, message: "nope", error: "Bad Request" });
  assert.equal(sent.headers["retry-after"], undefined);
});

test("a cooling provider is a 429 and a blocked address a 400, not server errors", () => {
  const named = (name, message) => Object.assign(new Error(message), { name });

  const cooling = capture(named("ProviderRateLimitedError", 'Provider "deezer" is in cooldown.'));
  assert.equal(cooling.status, 429);
  assert.deepEqual(cooling.body, {
    statusCode: 429,
    message: 'Provider "deezer" is in cooldown.',
    error: "Too Many Requests",
  });

  const blocked = capture(named("SsrfError", "Outbound request blocked"));
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.message, "Outbound request blocked");
});

test("an unexpected error is a 500 that says nothing about its cause in production", () => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const sent = capture(new Error('relation "tracks" does not exist'));
    assert.deepEqual(sent.body, {
      statusCode: 500,
      message: "An internal server error occurred.",
      error: "Internal Server Error",
    });
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
});

test("every validation message is sent, and the track that holds a taken ID", () => {
  const invalid = capture(new HttpException({ message: ["first", "second"], error: "Bad Request" }, 400));
  assert.equal(invalid.body.message, "first; second");

  // The editor links to this track
  const taken = capture(new HttpException({ message: "taken", error: "Conflict", trackId: "t1" }, 409));
  assert.equal(taken.body.trackId, "t1");
});
