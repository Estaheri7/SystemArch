const maxDiagnostics = 1_000;

export interface Diagnostic { severity: "warning" | "info"; path: string; feature: string; reason: string; action: string }
export interface Mapping { path: string; kind: string; name: string; id: string }

/** Collects what was mapped and everything the other format cannot hold. */
export class Report {
  readonly mapping: Mapping[] = [];
  private readonly entries: Diagnostic[] = [];
  private dropped = 0;

  private add(entry: Diagnostic) {
    if (this.entries.length < maxDiagnostics) this.entries.push(entry);
    else this.dropped += 1;
  }
  warn(path: string, feature: string, reason: string, action = "Not included.") { this.add({ severity: "warning", path, feature, reason, action }); }
  info(path: string, feature: string, reason: string, action = "Review it.") { this.add({ severity: "info", path, feature, reason, action }); }
  map(path: string, kind: string, name: string, id: string) { this.mapping.push({ path, kind, name, id }); }

  /** Report every field that this adapter does not read. */
  unknown(path: string, value: Record<string, unknown>, known: readonly string[]) {
    const extra = Object.keys(value).filter((key) => !known.includes(key));
    if (extra.length) this.warn(path, extra.slice(0, 20).join(", ") + (extra.length > 20 ? ` and ${extra.length - 20} more` : ""), "SystemArch has no matching field.");
  }
  get diagnostics(): Diagnostic[] {
    return this.dropped ? [...this.entries, { severity: "warning", path: "", feature: "Report length", reason: `${this.dropped} more entries are not listed.`, action: "Import a smaller file to see them." }] : this.entries;
  }
}
