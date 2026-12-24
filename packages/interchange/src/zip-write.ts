/** Deterministic ZIP writer: sorted paths, fixed timestamps and stored bytes. */
const table = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export type FileMap = ReadonlyMap<string, Uint8Array>;
const utf8Flag = 0x0800;
const epochDate = 0x0021; // 1980-01-01, the earliest date ZIP can hold.

export function writeZip(files: FileMap): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([path, bytes]) => ({ name: encoder.encode(path), bytes, crc: crc32(bytes), offset: 0 }));
  if (entries.length > 0xfffe) throw new Error("The archive has too many entries.");
  const contentSize = entries.reduce((size, { name, bytes }) => size + 30 + name.length + bytes.length, 0);
  const directorySize = entries.reduce((size, { name }) => size + 46 + name.length, 0);
  if (contentSize + directorySize > 0xfffffffe) throw new Error("The archive is too large.");
  const output = new Uint8Array(contentSize + directorySize + 22);
  const view = new DataView(output.buffer);
  let position = 0;

  const u16 = (value: number) => { view.setUint16(position, value, true); position += 2; };
  const u32 = (value: number) => { view.setUint32(position, value, true); position += 4; };
  const raw = (bytes: Uint8Array) => { output.set(bytes, position); position += bytes.length; };
  const common = ({ crc, bytes, name }: typeof entries[number]) => {
    u16(20); u16(utf8Flag); u16(0); u16(0); u16(epochDate);
    u32(crc); u32(bytes.length); u32(bytes.length); u16(name.length); u16(0);
  };

  for (const entry of entries) {
    entry.offset = position;
    u32(0x04034b50); common(entry);
    raw(entry.name); raw(entry.bytes);
  }
  for (const entry of entries) {
    u32(0x02014b50); u16(20); common(entry);
    u16(0); u16(0); u16(0); u32(0); u32(entry.offset);
    raw(entry.name);
  }
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length);
  u32(directorySize); u32(contentSize); u16(0);
  return output;
}
