import { canonicalJson } from "./canonical.js";

/** SHA-256 of canonical UTF-8 JSON, available in browsers on loopback and in Node. */
export async function contentHash(value: unknown): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
