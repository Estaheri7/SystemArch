import { McpServer } from "@modelcontextprotocol/server";
import { agentInstructions, agentTools } from "@systemarch/local-http/agent";
import type { z } from "zod";
import { callGateway } from "./gateway.js";
import type { Grant } from "./grant-file.js";

/** The eight tools. Every decision about access and content is made by the gateway; this process only forwards. */
export function createMcpServer(grant: Grant, version: string): McpServer {
  const server = new McpServer({ name: "systemarch", version }, { capabilities: { tools: {} }, instructions: agentInstructions });
  for (const { name, path, input, readOnly, description } of agentTools) {
    server.registerTool(name, {
      description, inputSchema: input as z.ZodType<unknown>,
      // Hints for the client only. An approved proposal can delete, and applying it again has no further effect.
      annotations: { readOnlyHint: readOnly, destructiveHint: path === "apply", idempotentHint: true, openWorldHint: false },
    }, async (args, context) => {
      const { ok, text } = await callGateway(grant, path, args, context.mcpReq.signal);
      // The answer is sent once, as text. A second structured copy would double its size.
      return { content: [{ type: "text" as const, text }], ...(!ok && { isError: true }) };
    });
  }
  return server;
}
