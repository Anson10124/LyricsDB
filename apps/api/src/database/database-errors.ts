// drizzle-orm (0.44+) wraps driver errors in DrizzleQueryError and keeps the
// original postgres error on `cause`, so the SQLSTATE code is no longer on the
// top-level error. These helpers look through the cause chain.

const MAX_CAUSE_DEPTH = 5;

function* causeChain(err: unknown): Generator<object> {
  let current: unknown = err;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (!current || typeof current !== "object") return;
    yield current;
    current = (current as { cause?: unknown }).cause;
  }
}

// The postgres SQLSTATE code of an error or of any error it wraps
export function postgresErrorCode(err: unknown): string | undefined {
  for (const e of causeChain(err)) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

// Postgres unique_violation, raised directly or wrapped by drizzle
export function isUniqueViolation(err: unknown): boolean {
  return postgresErrorCode(err) === "23505";
}

// Messages of an error and every error it wraps. drizzle's own wrapper
// message ("Failed query: <sql>") is skipped, since it holds the SQL text
// rather than the driver's description of what went wrong.
export function errorMessages(err: unknown): string[] {
  const messages: string[] = [];
  for (const e of causeChain(err)) {
    if (!(e instanceof Error)) continue;
    if (e.name === "DrizzleQueryError" || e.message.startsWith("Failed query:")) {
      continue;
    }
    messages.push(e.message);
  }
  return messages;
}
