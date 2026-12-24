import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import { canonicalJson } from "@systemarch/domain";
import { simulate } from "@systemarch/simulation";
import type { Plan } from "@systemarch/simulation";

export interface WorkerOutput { result: string; resultHash: string; trace: Uint8Array }

const { result, trace } = simulate(workerData as Plan);
// Run IDs and clock times stay out of the hash, so equal inputs give equal hashes.
const output: WorkerOutput = {
  result: canonicalJson(result),
  resultHash: createHash("sha256").update(canonicalJson({ result, trace })).digest("hex"),
  trace: gzipSync(JSON.stringify(trace)),
};
parentPort?.postMessage(output);
