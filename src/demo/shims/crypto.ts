/** Demo only: the node:crypto functions BlastLine calls, in the browser. */
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha2";
import { Buffer } from "./buffer";

const bytes = (value: string | Uint8Array) => (typeof value === "string" ? new TextEncoder().encode(value) : value);

function digest(chunks: Uint8Array[], run: (data: Uint8Array) => Uint8Array) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return Buffer.from(run(all));
}

function finish(result: Buffer, encoding?: string) {
  return encoding ? result.toString(encoding as BufferEncoding) : result;
}

export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw new Error(`The demo has no ${algorithm} hash.`);
  const chunks: Uint8Array[] = [];
  const api = {
    update(data: string | Uint8Array) { chunks.push(bytes(data)); return api; },
    digest(encoding?: string) { return finish(digest(chunks, (d) => sha256(d)), encoding); },
  };
  return api;
}

export function createHmac(algorithm: string, key: string | Uint8Array) {
  if (algorithm !== "sha256") throw new Error(`The demo has no ${algorithm} HMAC.`);
  const chunks: Uint8Array[] = [];
  const api = {
    update(data: string | Uint8Array) { chunks.push(bytes(data)); return api; },
    digest(encoding?: string) { return finish(digest(chunks, (d) => hmac(sha256, bytes(key), d)), encoding); },
  };
  return api;
}

export const randomUUID = () => globalThis.crypto.randomUUID();

export function randomBytes(size: number) {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

const unavailable = () => { throw new Error("Salesforce sign-in isn't part of the demo."); };
export const createCipheriv = unavailable;
export const createDecipheriv = unavailable;

export default { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual, createCipheriv, createDecipheriv };
