/** Demo only: the `buffer` polyfill, plus the base64url encoding Node has and the polyfill lacks. */
import { Buffer as Base } from "buffer/";

const toB64 = (s: string) => s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
const toUrl = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const originalFrom = Base.from.bind(Base) as (...args: unknown[]) => Base;
(Base as unknown as { from: (...args: unknown[]) => Base }).from = (value: unknown, encoding?: unknown, length?: unknown) =>
  encoding === "base64url" && typeof value === "string" ? originalFrom(toB64(value), "base64") : originalFrom(value, encoding, length);

const originalToString = Base.prototype.toString;
Base.prototype.toString = function toString(this: Base, encoding?: string, start?: number, end?: number) {
  if (encoding === "base64url") return toUrl(originalToString.call(this, "base64", start, end));
  return originalToString.call(this, encoding as BufferEncoding, start, end);
} as typeof Base.prototype.toString;

const originalIsEncoding = Base.isEncoding.bind(Base);
Base.isEncoding = (encoding: string) => encoding === "base64url" || originalIsEncoding(encoding);

export const Buffer = Base as unknown as typeof globalThis.Buffer;
export default { Buffer };
