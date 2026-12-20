const reservedKeys = new Set(["__proto__", "constructor", "prototype"]);

export function canonicalJson(value: unknown): string {
  function encode(input: unknown, depth: number): string {
    if (depth > 64) throw new RangeError("Canonical JSON supports up to 64 nested levels.");
    if (input === null || typeof input === "string" || typeof input === "boolean") {
      return JSON.stringify(input);
    }
    if (typeof input === "number" && Number.isFinite(input)) {
      return JSON.stringify(input);
    }
    if (Array.isArray(input)) {
      return `[${Array.from(input, (item) => encode(item, depth + 1)).join(",")}]`;
    }
    if (input !== null && typeof input === "object") {
      const prototype: unknown = Object.getPrototypeOf(input);
      if (prototype === null || prototype === Object.prototype) {
        const entries = Object.entries(input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        const members = entries.map(([key, member]) => {
          if (reservedKeys.has(key)) throw new TypeError("Canonical JSON contains a reserved key.");
          return `${JSON.stringify(key)}:${encode(member, depth + 1)}`;
        });
        return `{${members.join(",")}}`;
      }
    }
    throw new TypeError("Canonical JSON requires JSON values and finite numbers.");
  }
  return encode(value, 0);
}
