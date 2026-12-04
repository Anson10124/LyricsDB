const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  errorMessages,
  isUniqueViolation,
  postgresErrorCode,
} = require("../dist/database/database-errors.js");

// drizzle-orm is a dependency of @repo/database, not of the API
const { DrizzleQueryError } = require(
  require.resolve("drizzle-orm", { paths: [require.resolve("@repo/database")] }),
);

// The shape postgres.js gives a server error
function postgresError(code, message) {
  return Object.assign(new Error(message), {
    name: "PostgresError",
    code,
    severity: "ERROR",
  });
}

const duplicate = () =>
  postgresError(
    "23505",
    'duplicate key value violates unique constraint "tracks_netease_id_unique"',
  );

test("a bare postgres unique violation is recognised", () => {
  assert.equal(isUniqueViolation(duplicate()), true);
  assert.equal(postgresErrorCode(duplicate()), "23505");
});

test("a unique violation wrapped in drizzle's DrizzleQueryError is recognised", () => {
  const wrapped = new DrizzleQueryError(
    'insert into "tracks" ("id") values ($1)',
    ["x"],
    duplicate(),
  );
  // The wrapper itself carries no SQLSTATE code
  assert.equal(wrapped.code, undefined);
  assert.equal(isUniqueViolation(wrapped), true);
});

test("other postgres errors and non-postgres errors are not unique violations", () => {
  assert.equal(isUniqueViolation(postgresError("23503", "foreign key")), false);
  assert.equal(
    isUniqueViolation(new DrizzleQueryError("select 1", [], postgresError("40001", "serialization"))),
    false,
  );
  // A network error's code is not a SQLSTATE
  assert.equal(isUniqueViolation(Object.assign(new Error("refused"), { code: "ECONNREFUSED" })), false);
  assert.equal(isUniqueViolation(undefined), false);
  assert.equal(isUniqueViolation("23505"), false);
});

test("drizzle's wrapper message is skipped, the driver's message is kept", () => {
  const wrapped = new DrizzleQueryError(
    'insert into "unique_things" ("id") values ($1)',
    ["x"],
    new Error("connection terminated"),
  );
  assert.deepEqual(errorMessages(wrapped), ["connection terminated"]);
});

test("a cause chain that loops does not hang", () => {
  const a = new Error("a");
  const b = new Error("b", { cause: a });
  a.cause = b;
  assert.equal(isUniqueViolation(a), false);
});
