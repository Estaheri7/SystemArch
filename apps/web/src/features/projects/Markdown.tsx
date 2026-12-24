import type { ReactNode } from "react";
import styles from "./projects.module.css";

const inline = /(`+)(.+?)\1|\*\*(.+?)\*\*|\*(?!\s)([^*]+?)\*|(?<![\w_])_(?!\s)([^_]+?)_(?![\w_])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

/** Links show their address, so the reader knows where a click leads. Nothing is loaded before that. */
function rich(text: string, depth = 0): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of depth > 4 ? [] : text.matchAll(inline)) {
    const [whole, , code, bold, star, underscore, label, url] = match, key = match.index;
    if (key > end) parts.push(text.slice(end, key));
    end = key + whole.length;
    if (code !== undefined) parts.push(<code key={key}>{code}</code>);
    else if (bold !== undefined) parts.push(<strong key={key}>{rich(bold, depth + 1)}</strong>);
    else if (url !== undefined) parts.push(<span key={key}><a href={url} target="_blank" rel="noopener noreferrer">{label}</a> <small>({url})</small></span>);
    else parts.push(<em key={key}>{rich(star ?? underscore ?? "", depth + 1)}</em>);
  }
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
const divider = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** A Markdown preview built from React elements only: no raw HTML, images or network access. */
export function MarkdownPreview({ text }: { text: string }) {
  const lines = text.split(/\r?\n/), blocks: ReactNode[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!, key = index;
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      const code: string[] = [];
      while (++index < lines.length && !lines[index]!.trim().startsWith(fence)) code.push(lines[index]!);
      blocks.push(<pre key={key}>{code.join("\n") || " "}</pre>);
      continue;
    }
    if (line.includes("|") && divider.test(lines[index + 1] ?? "") && lines[index + 1]!.includes("|")) {
      const head = cells(line), rows: string[][] = [];
      index += 1;
      while (lines[index + 1]?.includes("|")) rows.push(cells(lines[++index]!));
      blocks.push(<table key={key} className={styles.engineeringTable}><thead><tr>{head.map((cell, column) => <th key={column}>{rich(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, position) => <tr key={position}>{head.map((_, column) => <td key={column}>{rich(row[column] ?? "")}</td>)}</tr>)}</tbody></table>);
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line), item = /^(\s*)(?:([-*+])|(\d{1,9}[.)]))\s+(.+)$/.exec(line), quote = /^\s*>\s?(.*)$/.exec(line);
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) blocks.push(<hr key={key} />);
    else if (heading) blocks.push(<strong key={key} className={styles.markdownHeading}>{rich(heading[1]!)}</strong>);
    else if (item) blocks.push(<div key={key} style={{ paddingLeft: `${Math.min(6, Math.floor(item[1]!.length / 2)) * 1.2}em` }}>{item[2] ? "•" : item[3]} {rich(item[4]!)}</div>);
    else if (quote) blocks.push(<blockquote key={key}>{rich(quote[1]!)}</blockquote>);
    else blocks.push(<div key={key}>{line ? rich(line) : "\u00a0"}</div>);
  }
  return <div className={styles.markdownPreview}>{blocks}</div>;
}
