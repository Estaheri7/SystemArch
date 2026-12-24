import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import {
  localResponseHeaders,
  loopback,
  loopbackHost,
  readDevPorts,
} from "../../packages/local-http/src/config.ts";

const webRoot = fileURLToPath(new URL(".", import.meta.url));
const sharedSource = fileURLToPath(new URL("../../packages/local-http/src/", import.meta.url));
const domainSource = fileURLToPath(new URL("../../packages/domain/src/", import.meta.url));

const catalogSource = fileURLToPath(new URL("../../packages/catalog/src/", import.meta.url));

const simulationSource = fileURLToPath(new URL("../../packages/simulation/src/", import.meta.url));
const analysisSource = fileURLToPath(new URL("../../packages/analysis/src/", import.meta.url));
const interchangeSource = fileURLToPath(new URL("../../packages/interchange/src/", import.meta.url));

export default defineConfig(({ command }) => {
  const common = {
    envDir: false as const,
    publicDir: false as const,
    oxc: { jsx: { runtime: "automatic" as const } },
  };
  if (command === "build") return common;

  const { webPort, apiPort } = readDevPorts(process.env);
  const host = loopbackHost(webPort);
  const headers = localResponseHeaders(true);

  return {
    ...common,
    plugins: [{
      name: "systemarch-loopback-host",
      configureServer(server) {
        // Vite's built-in allowlist also permits other IP and localhost names.
        server.middlewares.use((request, response, next) => {
          if (request.headers.host === host) {
            next();
            return;
          }
          response.writeHead(403, {
            ...headers,
            "Content-Type": "text/plain; charset=utf-8",
          });
          response.end(`Open SystemArch at http://${host}.`);
        });
      },
    }],
    server: {
      host: loopback,
      port: webPort,
      strictPort: true,
      allowedHosts: [loopback],
      cors: false,
      ws: false,
      hmr: false,
      fs: {
        allow: [webRoot, sharedSource, domainSource, catalogSource, interchangeSource, analysisSource, simulationSource],
        deny: [
          ".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**",
          "**/.systemarch/**", "**/*.sqlite", "**/*.sqlite-*",
        ],
      },
      headers,
      proxy: {
        "^/api(?:/|\\?|$)": {
          target: `http://${loopbackHost(apiPort)}`,
          changeOrigin: true,
        },
      },
    },
  };
});
