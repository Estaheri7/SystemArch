import { createHash, randomUUID } from "node:crypto";
import { canonicalJson, previewScopeDelete, reduceEdit, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument, BranchCommand } from "@systemarch/domain";
import { commandResponseSchema } from "@systemarch/local-http";
import type { BranchState, CommandResponse } from "@systemarch/local-http";
import type Database from "better-sqlite3";
import { assetRepository } from "./assets.js";
import { changeJournal } from "./change-journal.js";
import { checkLimits } from "./limits.js";
import type { Limits } from "./limits.js";
import { ProjectProblem } from "./project-problem.js";

export const maxStateBytes = 20 * 1024 * 1024;

interface StateRow {
  working_version: number;
  schema_version: number;
  semantic_json: string;
  presentation_json: string;
  can_undo: 0 | 1;
  can_redo: 0 | 1;
}

interface ReceiptRow {
  request_hash: string;
  outcome: string;
}

interface HistoryRow {
  position: number;
  before_json: string;
  after_json: string;
}

function validPins(document: ArchitectureDocument) {
  return (document.semantic.definitions ?? []).every(({ definition, hash }) =>
    createHash("sha256").update(canonicalJson(definition)).digest("hex") === hash);
}

export function workingBranches(db: Database.Database, resolve: Parameters<typeof reduceEdit>[2], limits: Limits) {
  const maxHistoryBytes = limits.undoMiB * 1024 * 1024, maxHistoryEntries = limits.undoSteps;
  const maxReceipts = limits.commandReceipts, receiptAge = limits.commandReceiptDays * 24 * 60 * 60 * 1_000;
  const assets=assetRepository(db);
  const journal = changeJournal(db);
  const versionOf = db.prepare<[string, string], { working_version: number }>("SELECT working_version FROM branches WHERE project_id = ? AND id = ?");
  const state = db.prepare<[string, string], StateRow>(`
    SELECT working_version, schema_version, semantic_json, presentation_json,
      EXISTS(SELECT 1 FROM undo_entries WHERE branch_id = branches.id AND undone = 0) AS can_undo,
      EXISTS(SELECT 1 FROM undo_entries WHERE branch_id = branches.id AND undone = 1) AS can_redo
    FROM branches WHERE project_id = ? AND id = ?
  `);
  const update = db.prepare(`
    UPDATE branches SET working_version = ?, schema_version = ?, semantic_json = ?, presentation_json = ?
    WHERE project_id = ? AND id = ? AND working_version = ?
  `);
  const receipt = db.prepare<[string, string, number], ReceiptRow>(`
    SELECT request_hash, outcome FROM command_receipts
    WHERE branch_id = ? AND command_id = ? AND created_at >= ?
  `);
  const removeExpired = db.prepare("DELETE FROM command_receipts WHERE created_at < ?");
  const addReceipt = db.prepare(`
    INSERT INTO command_receipts (branch_id, command_id, request_hash, outcome, working_version, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const trimReceipts = db.prepare(`
    DELETE FROM command_receipts
    WHERE branch_id = ? AND working_version <= (
      SELECT working_version FROM command_receipts WHERE branch_id = ?
      ORDER BY working_version DESC LIMIT 1 OFFSET ?
    )
  `);
  const discardRedo = db.prepare("DELETE FROM undo_entries WHERE branch_id = ? AND undone = 1");
  const addHistory = db.prepare(`
    INSERT INTO undo_entries (branch_id, position, before_json, after_json, summary, undone)
    VALUES (?, ?, ?, ?, ?, 0)
  `);
  const undo = db.prepare<[string], HistoryRow>(`
    SELECT position, before_json, after_json FROM undo_entries
    WHERE branch_id = ? AND undone = 0 ORDER BY position DESC LIMIT 1
  `);
  const redo = db.prepare<[string], HistoryRow>(`
    SELECT position, before_json, after_json FROM undo_entries
    WHERE branch_id = ? AND undone = 1 ORDER BY position LIMIT 1
  `);
  const moveHistory = db.prepare("UPDATE undo_entries SET undone = ? WHERE branch_id = ? AND position = ?");
  const trimHistory = db.prepare(`
    DELETE FROM undo_entries WHERE branch_id = ? AND position IN (
      SELECT position FROM (
        SELECT position, row_number() OVER newest AS count,
          sum(length(CAST(before_json AS BLOB)) + length(CAST(after_json AS BLOB))) OVER newest AS bytes
        FROM undo_entries WHERE branch_id = ?
        WINDOW newest AS (ORDER BY position DESC ROWS UNBOUNDED PRECEDING)
      ) WHERE count > ? OR bytes > ?
    )
  `);

  /** The version alone, without reading the model. */
  function version(projectId: string, branchId: string): number {
    const row = versionOf.get(projectId, branchId);
    if (!row) throw new ProjectProblem(404, "branch_not_found", "This branch could not be found in the project.");
    return row.working_version;
  }

  function readState(projectId: string, branchId: string): BranchState {
    const row = state.get(projectId, branchId);
    if (!row) throw new ProjectProblem(404, "branch_not_found", "This branch could not be found in the project.");
    if (Buffer.byteLength(row.semantic_json) + Buffer.byteLength(row.presentation_json) > maxStateBytes) {
      throw new ProjectProblem(500, "invalid_saved_state", "The saved branch exceeds the working state limit.");
    }
    const result = validateDocument({
      schemaVersion: row.schema_version,
      semantic: JSON.parse(row.semantic_json) as unknown,
      presentation: JSON.parse(row.presentation_json) as unknown,
    });
    if (!result.ok || !validPins(result.document) || !assets.validAttachments(projectId,result.document) || !Number.isSafeInteger(row.working_version) || row.working_version < 0) {
      throw new ProjectProblem(500, "invalid_saved_state", "The saved branch could not be validated. Its data was preserved.");
    }
    return {
      workingVersion: row.working_version,
      state: result.document,
      history: { canUndo: row.can_undo === 1, canRedo: row.can_redo === 1 },
    };
  }

  function scopeDeletionPreview(projectId: string, branchId: string, id: string, current = readState(projectId, branchId)) {
    const plan = previewScopeDelete(current.state, id);
    if (!plan) throw new ProjectProblem(404, "scope_not_found", "This scope no longer exists.");
    const workingVersion = current.workingVersion;
    const fingerprint = createHash("sha256").update(canonicalJson({ projectId, branchId, workingVersion, plan })).digest("hex");
    return { ...plan, workingVersion, fingerprint };
  }

  /** `before` is the state that an edit starts from. Undo and redo return to a state that was already accepted. */
  function renderCandidate(projectId:string,input: unknown, fromHistory: boolean, before?: ArchitectureDocument) {
    const candidate = validateDocument(input);
    if (!candidate.ok || !validPins(candidate.document)||!assets.validAttachments(projectId,candidate.document)) {
      throw fromHistory
        ? new ProjectProblem(500, "invalid_history", "The saved history entry could not be validated.")
        : new ProjectProblem(422, "invalid_model", "This edit would make the model invalid.");
    }
    const semantic = canonicalJson(candidate.document.semantic);
    const presentation = canonicalJson(candidate.document.presentation);
    if (Buffer.byteLength(semantic) + Buffer.byteLength(presentation) > maxStateBytes) {
      throw new ProjectProblem(413, "state_too_large", "The working state exceeds its 20 MiB limit.");
    }
    if (!fromHistory) {
      checkLimits(limits, candidate.document, before);
      const size = Buffer.byteLength(semantic) + Buffer.byteLength(presentation);
      if (size > limits.stateMiB * 1024 * 1024 && (!before || size > Buffer.byteLength(canonicalJson(before.semantic)) + Buffer.byteLength(canonicalJson(before.presentation)))) {
        throw new ProjectProblem(413, "local_limit", `The working state would exceed the ${limits.stateMiB} MiB limit on this computer. You can change it in limits.json in the data folder.`);
      }
    }
    return { document: candidate.document, semantic, presentation };
  }

  const execute = db.transaction((projectId: string, branchId: string, command: BranchCommand): CommandResponse => {
    const current = readState(projectId, branchId);
    const now = Date.now();
    const expiresBefore = now - receiptAge;
    const hash = createHash("sha256").update(canonicalJson(command)).digest("hex");
    const previous = receipt.get(branchId, command.commandId, expiresBefore);
    if (previous) {
      if (previous.request_hash !== hash) {
        throw new ProjectProblem(409, "command_id_reused", "This command ID belongs to a different request.");
      }
      const result = commandResponseSchema.parse(JSON.parse(previous.outcome));
      return current.workingVersion > result.workingVersion
        ? { ...result, notices: ["read_current"] }
        : result;
    }

    if (command.expectedWorkingVersion !== current.workingVersion) {
      throw new ProjectProblem(409, "working_version_conflict", "Another edit changed this branch. Load the latest version before applying your draft.");
    }
    if (current.workingVersion === Number.MAX_SAFE_INTEGER) {
      throw new ProjectProblem(409, "working_version_limit", "This branch has reached its working version limit.");
    }

    const nextVersion = current.workingVersion + 1;
    let candidate: ReturnType<typeof renderCandidate>;
    if (command.kind === "undo" || command.kind === "redo") {
      const undoing = command.kind === "undo";
      const entry = (undoing ? undo : redo).get(branchId);
      if (!entry) {
        throw new ProjectProblem(409, "history_empty", undoing ? "There is no edit to undo." : "There is no edit to redo.");
      }
      const snapshot = undoing ? entry.before_json : entry.after_json;
      candidate = renderCandidate(projectId,JSON.parse(snapshot) as unknown, true);
      moveHistory.run(undoing ? 1 : 0, branchId, entry.position);
    } else {
      if (command.kind === "scope.delete" &&
          scopeDeletionPreview(projectId, branchId, command.payload.id, current).fingerprint !== command.payload.previewFingerprint) {
        throw new ProjectProblem(409, "scope_preview_changed", "The scope deletion preview expired. Preview the scope again.");
      }
      const result = reduceEdit(current.state, command, resolve, randomUUID, now);
      if (!result.ok) throw new ProjectProblem(422, result.code, result.message);
      candidate = renderCandidate(projectId,result.document, false, current.state);
      const before = canonicalJson(current.state);
      const after = canonicalJson(candidate.document);
      if (before !== after) {
        discardRedo.run(branchId);
        addHistory.run(branchId, nextVersion, before, after, result.summary);
        trimHistory.run(branchId, branchId, maxHistoryEntries, maxHistoryBytes);
      } else if (command.kind !== "view.open") {
        throw new ProjectProblem(422, "no_change", "The saved state already has those values.");
      }
    }

    const write = update.run(
      nextVersion, candidate.document.schemaVersion, candidate.semantic, candidate.presentation,
      projectId, branchId, current.workingVersion,
    );
    if (write.changes !== 1) {
      throw new ProjectProblem(409, "working_version_conflict", "The branch changed. Load the latest version before trying again.");
    }
    journal.record(branchId, nextVersion, current.state, candidate.document, now);

    const outcome: CommandResponse = { ...readState(projectId, branchId), commandId: command.commandId, notices: [] };
    removeExpired.run(expiresBefore);
    addReceipt.run(branchId, command.commandId, hash, canonicalJson(outcome), nextVersion, now);
    trimReceipts.run(branchId, branchId, maxReceipts);
    return outcome;
  });

  /** Replace a whole branch state as one undoable edit. Call inside a transaction. */
  function replaceState(projectId: string, branchId: string, expectedVersion: number, input: unknown, summary: string): BranchState {
    const current = readState(projectId, branchId);
    if (current.workingVersion !== expectedVersion) {
      throw new ProjectProblem(409, "working_version_conflict", "Another edit changed this branch. Load the latest version and review again.");
    }
    if (expectedVersion === Number.MAX_SAFE_INTEGER) {
      throw new ProjectProblem(409, "working_version_limit", "This branch has reached its working version limit.");
    }
    const candidate = renderCandidate(projectId, input, false, current.state);
    const before = canonicalJson(current.state), after = canonicalJson(candidate.document);
    if (before !== after) {
      discardRedo.run(branchId);
      addHistory.run(branchId, expectedVersion + 1, before, after, summary);
      trimHistory.run(branchId, branchId, maxHistoryEntries, maxHistoryBytes);
    }
    update.run(expectedVersion + 1, candidate.document.schemaVersion, candidate.semantic, candidate.presentation,
      projectId, branchId, expectedVersion);
    journal.record(branchId, expectedVersion + 1, current.state, candidate.document, Date.now());
    return readState(projectId, branchId);
  }

  /** Forget the undo steps of a branch whose content was written by the app and not by a person. */
  function clearHistory(projectId: string, branchId: string) {
    readState(projectId, branchId);
    db.prepare("DELETE FROM undo_entries WHERE branch_id = ?").run(branchId);
  }

  return { version, changes: journal.since, readState, scopeDeletionPreview, renderCandidate, replaceState, clearHistory, execute: execute.immediate };
}
