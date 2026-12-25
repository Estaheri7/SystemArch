import { request } from "node:http";
import { agentErrorSchema, agentPath } from "@systemarch/local-http/agent";
import type { AgentError, AgentToolPath } from "@systemarch/local-http/agent";
import type { Grant } from "./grant-file.js";

const maxBytes = 64 * 1024;
export interface GatewayResult { ok: boolean; text: string }

const failure = (error: AgentError): GatewayResult => ({ ok: false, text: JSON.stringify({ error }) });
const unavailable = (message = "SystemArch did not answer on this computer.") => failure({ code: "unavailable", message, hint: "Ask the person to start SystemArch, and to compare the address in the connection file with Settings, External agents." });
const unknownResult: Partial<Record<AgentToolPath, string>> = {
  apply: "The change may have been saved. Read systemarch_proposal, or repeat this same apply: a saved proposal returns its first receipt.",
  preview: "Repeat the same preview with the same clientRequestId. It returns the stored proposal if there is one.",
};

/**
 * One request to the local gateway. The plain HTTP client uses no proxy and follows no redirect,
 * so the token can only reach this loopback port. Nothing is sent again on its own.
 */
export function callGateway({ port, token }: Grant, path: AgentToolPath, input: unknown, signal: AbortSignal, timeout = 15_000): Promise<GatewayResult> {
  return new Promise((resolve) => {
    const body = JSON.stringify(input ?? {}), limit = AbortSignal.timeout(timeout);
    let sent = false;
    const lost = () => {
      if (limit.aborted || signal.aborted || sent) {
        const hint = unknownResult[path];
        resolve(failure({ code: limit.aborted ? "timeout" : "unavailable", message: limit.aborted ? "SystemArch took too long to answer." : "The connection to SystemArch ended early.", hint: hint ?? "Try again." }));
      } else resolve(unavailable());
    };
    const call = request({
      host: "127.0.0.1", port, path: `${agentPath}/${path}`, method: "POST", agent: false, signal: AbortSignal.any([signal, limit]),
      headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (response) => {
      const parts: Buffer[] = [];
      let size = 0;
      response.on("data", (part: Buffer) => {
        size += part.length;
        if (size <= maxBytes) { parts.push(part); return; }
        resolve(failure({ code: "result_too_large", message: "The answer was larger than allowed.", hint: "Ask for less at a time." }));
        call.destroy();
      });
      response.on("error", lost);
      response.on("aborted", lost);
      response.on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        let value: unknown;
        try { value = JSON.parse(text); } catch { resolve(unavailable("Another program answered on this port.")); return; }
        if (response.statusCode === 200 && value !== null && typeof value === "object") { resolve({ ok: true, text }); return; }
        const problem = agentErrorSchema.safeParse(value);
        resolve(problem.success ? { ok: false, text } : unavailable("This program is not SystemArch, or it is an older version."));
      });
    });
    call.on("connect", () => call.destroy());
    call.on("socket", (socket) => { if (socket.connecting) socket.once("connect", () => { sent = true; }); else sent = true; });
    call.on("error", lost);
    call.end(body);
  });
}
