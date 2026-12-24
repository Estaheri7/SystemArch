import { inflateRawSync } from "node:zlib";
import { InterchangeError } from "./errors.js";
import { crc32 } from "./zip-write.js";

export const archiveLimits = {
  compressedBytes: 100 * 1024 * 1024,
  totalBytes: 250 * 1024 * 1024,
  entryBytes: 100 * 1024 * 1024,
  entries: 5_000,
  ratio: 200,
};
export type ArchiveLimits = typeof archiveLimits;

const fail = (message: string): never => { throw new InterchangeError(message, "unsafe_archive"); };

export function checkPath(path: string) {
  const parts = path.split("/");
  if (!path || path.length > 512 || path.startsWith("/") || /[\\:\u0000-\u001f]/.test(path) ||
    parts.some((part) => part === "" || part === "." || part === "..")) {
    fail(`The archive contains an unsafe path: ${JSON.stringify(path.slice(0, 120))}.`);
  }
  return path;
}

/** Read into memory only. Entries never touch the filesystem. */
export function readZip(input: Uint8Array, limits: ArchiveLimits = archiveLimits): Map<string, Uint8Array> {
  if (input.length > limits.compressedBytes) fail("The archive is larger than the supported size.");
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 22 - 0xffff); index -= 1) {
    if (bytes.readUInt32LE(index) === 0x06054b50 && index + 22 + bytes.readUInt16LE(index + 20) === bytes.length) { end = index; break; }
  }
  if (end < 0) fail("This file is not a readable ZIP archive.");
  const count = bytes.readUInt16LE(end + 10), size = bytes.readUInt32LE(end + 12), start = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt32LE(end + 4) !== 0 || bytes.readUInt16LE(end + 8) !== count) fail("Multi-part archives are not supported.");
  if (count === 0xffff || start === 0xffffffff || size === 0xffffffff) fail("ZIP64 archives are not supported.");
  if (count > limits.entries) fail(`The archive has more than ${limits.entries} entries.`);
  if (start + size > end) fail("The archive directory is damaged.");

  const files = new Map<string, Uint8Array>(), folded = new Set<string>();
  const ranges: [number, number][] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let position = start, total = 0;
  for (let index = 0; index < count; index += 1) {
    if (position + 46 > start + size || bytes.readUInt32LE(position) !== 0x02014b50) fail("The archive directory is damaged.");
    const madeBy = bytes.readUInt8(position + 5), flags = bytes.readUInt16LE(position + 8), method = bytes.readUInt16LE(position + 10);
    const crc = bytes.readUInt32LE(position + 16), compressed = bytes.readUInt32LE(position + 20), expanded = bytes.readUInt32LE(position + 24);
    const nameLength = bytes.readUInt16LE(position + 28), extra = bytes.readUInt16LE(position + 30), comment = bytes.readUInt16LE(position + 32);
    const attributes = bytes.readUInt32LE(position + 38), offset = bytes.readUInt32LE(position + 42);
    const nameBytes = bytes.subarray(position + 46, position + 46 + nameLength);
    position += 46 + nameLength + extra + comment;
    if (position > start + size) fail("The archive directory is damaged.");
    let path = "";
    try { path = decoder.decode(nameBytes); } catch { fail("An archive path is not valid UTF-8."); }
    if (flags & 0x2041) fail("Encrypted archives are not supported.");
    const fileType = madeBy === 3 ? (attributes >>> 16) & 0xf000 : 0;
    if (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) fail("The archive contains a link or special file.");
    if (path.endsWith("/")) {
      checkPath(path.slice(0, -1));
      if (expanded !== 0) fail("An archive folder entry contains data.");
      continue;
    }
    checkPath(path);
    const key = path.normalize("NFC").toLowerCase();
    if (folded.has(key)) fail(`The archive repeats the path ${JSON.stringify(path)}.`);
    folded.add(key);
    total += expanded;
    if (expanded > limits.entryBytes || total > limits.totalBytes) fail("The archive expands beyond the supported size.");
    if (expanded > 1024 * 1024 && expanded > compressed * limits.ratio) fail("The archive has an unsafe compression ratio.");
    if (method !== 0 && method !== 8) fail("The archive uses an unsupported compression method.");
    if (offset + 30 > start || bytes.readUInt32LE(offset) !== 0x04034b50) fail("An archive entry is damaged.");
    const localName = bytes.readUInt16LE(offset + 26);
    const dataStart = offset + 30 + localName + bytes.readUInt16LE(offset + 28), dataEnd = dataStart + compressed;
    if (dataEnd > start || !bytes.subarray(offset + 30, offset + 30 + localName).equals(nameBytes)) fail("An archive entry does not match the directory.");
    ranges.push([offset, dataEnd]);
    const data = bytes.subarray(dataStart, dataEnd);
    let content: Uint8Array = data;
    if (method === 8) {
      try { content = inflateRawSync(data, { maxOutputLength: Math.max(1, expanded) }); }
      catch { fail(`Could not decompress ${JSON.stringify(path)}.`); }
    }
    if (content.length !== expanded || crc32(content) !== crc) fail(`${JSON.stringify(path)} is damaged.`);
    files.set(path, Uint8Array.from(content));
  }
  if (position !== start + size) fail("The archive directory is damaged.");
  ranges.sort(([a], [b]) => a - b);
  if (ranges.some(([from], index) => index > 0 && from < ranges[index - 1]![1])) fail("Archive entries overlap.");
  return files;
}
