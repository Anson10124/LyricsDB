import { HttpException } from "@nestjs/common";

const GENERIC_MESSAGE = "An internal server error occurred.";
// Errors whose message is written for API users
const PUBLIC_ERROR_NAMES = new Set(["ProviderRateLimitedError", "ThrottlerException", "SsrfError"]);

/**
 * The message an API user may see for an error. HTTP exceptions and the
 * errors above keep theirs; anything else (a database or upstream failure)
 * becomes a generic message in production, so internal details stay in the logs.
 */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof HttpException) {
    const res = err.getResponse();
    if (typeof res === "string") return res;
    const message = (res as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join("; ");
    if (typeof message === "string") return message;
    return err.message;
  }
  if (err instanceof Error) {
    if (PUBLIC_ERROR_NAMES.has(err.name)) return err.message;
    return process.env.NODE_ENV === "production" ? GENERIC_MESSAGE : err.message;
  }
  return process.env.NODE_ENV === "production" ? GENERIC_MESSAGE : "Unknown error during stream";
}
