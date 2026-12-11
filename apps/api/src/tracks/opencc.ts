import { Converter } from "opencc-js";

// Simplified to Traditional Chinese with OpenCC's plain "t" variant (no
// Taiwan or Hong Kong phrasing). The dictionary is large, so the converter is
// built once, on first use, and only on the server.
let convert: ((text: string) => string) | null = null;

export function toTraditional(text: string): string {
  convert ??= Converter({ from: "cn", to: "t" });
  return convert(text);
}
