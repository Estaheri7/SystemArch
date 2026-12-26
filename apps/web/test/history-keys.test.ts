import assert from "node:assert/strict";
import { test } from "node:test";
import { historyShortcut } from "../src/features/projects/history-keys.js";

const press = (key: string, code: string, more: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = { ctrlKey: true }) =>
  historyShortcut({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more });

test("the usual keys undo and redo", () => {
  assert.equal(press("z", "KeyZ"), "undo");
  assert.equal(press("z", "KeyZ", { metaKey: true }), "undo");
  assert.equal(press("Z", "KeyZ", { ctrlKey: true, shiftKey: true }), "redo");
  assert.equal(press("Z", "KeyZ", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(press("y", "KeyY"), "redo");
});

test("the letter decides on a Latin layout, the key position on any other", () => {
  // German QWERTZ: the key labelled Z sits where Y is on a US keyboard.
  assert.equal(press("z", "KeyY"), "undo");
  assert.equal(press("ظ", "KeyZ"), "undo");
  assert.equal(press("я", "KeyZ"), "undo");
});

test("other key presses are left alone", () => {
  assert.equal(press("z", "KeyZ", {}), undefined);
  assert.equal(press("z", "KeyZ", { ctrlKey: true, altKey: true }), undefined);
  assert.equal(press("k", "KeyK"), undefined);
  // ⌘ Y opens the browser history on a Mac.
  assert.equal(press("y", "KeyY", { metaKey: true }), undefined);
});
