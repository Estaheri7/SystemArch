import type { AgentGrant, GrantMode, ProposalState } from "@systemarch/local-http/agent";

export const modes: Record<GrantMode, { label: string; help: string }> = {
  read: { label: "Read only", help: "The agent can look at the chosen branches. It cannot propose or change anything." },
  review: { label: "Read and propose", help: "The agent can also propose changes. Nothing changes until you approve the exact proposal here." },
  auto: { label: "Read, propose and add without review", help: "Small proposals that only add new items are applied without asking you. Every other change still needs your approval." },
};
export const grantStates: Record<AgentGrant["status"], string> = { active: "Active", expired: "Expired", revoked: "Revoked" };
export const proposalStateLabels: Record<ProposalState, { label: string; help: string }> = {
  pending_review: { label: "Waiting for your review", help: "Read every change, then approve or deny it." },
  eligible_auto: { label: "May be applied without review", help: "It only adds new items, and its connection may add without review. You can still deny it." },
  approved: { label: "Approved", help: "The agent can now apply exactly these changes, or you can apply them here." },
  denied: { label: "Denied", help: "It was not applied and cannot be applied." },
  expired: { label: "Expired", help: "It was not applied in time. The agent can propose it again." },
  stale: { label: "Out of date", help: "The branch changed after this proposal was made. The agent has to check the new version and propose again." },
  applied: { label: "Applied", help: "The changes are part of the branch. You can undo them like any other edit." },
};
export const isOpen = (state: ProposalState) => state === "pending_review" || state === "eligible_auto" || state === "approved";

export const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const when = (time: number) => new Date(time).toLocaleString();

const invisible = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\uffff]|[\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]|(?<![^\u0000-\u007f])[\u200c\u200d\ufe0f]/gu;
/** Shows characters that are invisible or change the reading direction, so a proposal cannot look different from what it does.
 *  Joiners stay as they are inside emoji and scripts that need them. */
export const visibleText = (text: string) => text.replace(invisible, (character) => `⟨U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`);
/** The whole value, never shortened. */
export const exactValue = (value: unknown) => visibleText(typeof value === "string" ? value : JSON.stringify(value, null, 2));

/** Commands and settings for the person to use. They name a file and never contain the token. */
export function setupCommands(adapterPath: string, endpoint: string) {
  const windows = /^[A-Za-z]:\\/.test(adapterPath);
  const quote = (text: string) => windows ? `"${text}"` : `'${text.replaceAll("'", "'\\''")}'`;
  const file = windows ? "C:\\ABSOLUTE\\PATH\\systemarch-agent.json" : "/ABSOLUTE/PATH/systemarch-agent.json";
  const adapter = `node ${quote(adapterPath)}`, grant = `--grant-file ${quote(file)}`, args = [adapterPath, "--grant-file", file];
  return {
    file,
    save: `${adapter} --save-grant ${quote(file)} --url ${new URL(endpoint).origin}`,
    check: `${adapter} --check ${grant}`,
    claude: `claude mcp add --scope local --transport stdio systemarch -- ${adapter} ${grant}`,
    claudeEverywhere: `claude mcp add --scope user --transport stdio systemarch -- ${adapter} ${grant}`,
    claudeDesktop: JSON.stringify({ mcpServers: { systemarch: { command: "node", args } } }, null, 2),
    codex: `codex mcp add systemarch -- ${adapter} ${grant}`,
    // A JSON string is also a valid basic string in TOML.
    codexConfig: `[mcp_servers.systemarch]\ncommand = "node"\nargs = [\n${args.map((arg) => `  ${JSON.stringify(arg)},\n`).join("")}]`,
  };
}
