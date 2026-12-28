import type { View } from "@systemarch/domain";
import assert from "node:assert/strict";
import { test } from "node:test";
import { levelView } from "../src/features/projects/level-view.js";

const view = (id: string, scopeId: string, kind: View["kind"], name: string): View => ({ id, scopeId, kind, name, layoutByEntityId: {} });
const views = Object.fromEntries([view("d", "inside", "structural", "Diagram"), view("w2", "shop", "world", "Second"), view("w1", "shop", "world", "First")].map((entry) => [entry.id, entry]));

test("another level opens in the kind of view in use", () => {
  assert.equal(levelView(views, "shop", "world").view.id, "w1");
  assert.equal(levelView(views, "shop", "world", "w2").view.id, "w2");
  // A choice of the other kind does not pull the person out of the world.
  assert.equal(levelView(views, "shop", "world", "d").view.id, "w1");
  // An interior with a diagram only gets a world of its own, to be saved.
  const { view: made, saved } = levelView(views, "inside", "world", "d");
  assert.deepEqual([saved, made.kind, made.scopeId, made.name], [false, "world", "inside", "World"]);
});
