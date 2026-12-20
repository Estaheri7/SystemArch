import { fileURLToPath } from "node:url";
import { loopback, loopbackHost, readDevPorts, readStartPort } from "@systemarch/local-http/config";
import release from "../package.json" with { type: "json" };
import { createServer } from "./app/server.js";

try {
  const serveWeb = process.argv.includes("--serve-web");
  const ports = serveWeb
    ? { apiPort: readStartPort(process.env), webPort: undefined }
    : readDevPorts(process.env);
  const app = await createServer({
    host: loopbackHost(ports.apiPort),
    origin: `http://${loopbackHost(ports.webPort ?? ports.apiPort)}`,
    version: release.version,
    webDist: serveWeb ? fileURLToPath(new URL("../../web/dist/", import.meta.url)) : undefined,
    workspaceRoot: fileURLToPath(new URL("../../../", import.meta.url)),
    dataDirectory: process.env.SYSTEMARCH_DATA_DIR,
  });

  try {
    await app.listen({ host: loopback, port: ports.apiPort });
  } catch (error) {
    await app.close().catch(() => {
      console.error("The SystemArch server did not shut down cleanly.");
    });
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const hint = code === "EADDRINUSE" ? " The port is already in use." : "";
    throw new Error(`Could not listen on http://${loopbackHost(ports.apiPort)}.${hint}`);
  }

  console.info(`SystemArch ${serveWeb ? "web and API" : "API"} at http://${loopbackHost(ports.apiPort)}`);
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void app.close().catch(() => {
      console.error("The SystemArch server did not shut down cleanly.");
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not start SystemArch.");
  process.exitCode = 1;
}
