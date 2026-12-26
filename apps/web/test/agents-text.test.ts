import assert from "node:assert/strict";
import { test } from "node:test";
import { exactValue, setupCommands, visibleText } from "../src/features/agents/text.js";

test("hidden and direction-changing characters are shown, normal text is not touched", () => {
  assert.equal(visibleText("pay\u202Eeno\u200B"), "pay⟨U+202E⟩eno⟨U+200B⟩");
  assert.equal(visibleText("a\u200Cb"), "a⟨U+200C⟩b");
  for (const text of ["Übergabe 注文処理 🚚 👩‍💻 ❤️", "می‌خواهم", "line\n\tnext", "<b>& \"quotes\""]) assert.equal(visibleText(text), text);
});

test("a value is shown whole", () => {
  const long = "x".repeat(100_000);
  assert.equal(exactValue(long), long);
  assert.equal(exactValue({ a: [1, null] }), JSON.stringify({ a: [1, null] }, null, 2));
});

test("settings for the desktop apps keep the exact paths", () => {
  for (const path of ["E:\\Some folder\\main.js", "/home/o'neil/main.js"]) {
    const { claudeDesktop, codexConfig, file } = setupCommands(path, "http://127.0.0.1:4173/api/agent/v1");
    assert.deepEqual(JSON.parse(claudeDesktop), { mcpServers: { systemarch: { command: "node", args: [path, "--grant-file", file] } } });
    assert.match(codexConfig, /^\[mcp_servers\.systemarch\]\ncommand = "node"\nargs = \[\n/);
    assert.deepEqual(codexConfig.split("\n").slice(3, 6).map((line) => JSON.parse(line.trim().replace(/,$/, ""))), [path, "--grant-file", file]);
  }
});

test("setup commands name a file, use the plain address and never ask for the token inline", () => {
  const windows = setupCommands("E:\\Some folder\\main.js", "http://127.0.0.1:4173/api/agent/v1");
  assert.equal(windows.save, "node \"E:\\Some folder\\main.js\" --save-grant \"C:\\ABSOLUTE\\PATH\\systemarch-agent.json\" --url http://127.0.0.1:4173");
  const posix = setupCommands("/home/o'neil/main.js", "http://127.0.0.1:4173/api/agent/v1");
  assert.match(posix.claude, /^claude mcp add --scope local --transport stdio systemarch -- node '\/home\/o'\\''neil\/main\.js' --grant-file '/);
  assert.match(posix.codex, /^codex mcp add systemarch -- node /);
  assert.match(posix.claudeEverywhere, /^claude mcp add --scope user --transport stdio systemarch -- node /);
  for (const command of [...Object.values(windows), ...Object.values(posix)]) assert.doesNotMatch(command, /sag_|token/i);
});
