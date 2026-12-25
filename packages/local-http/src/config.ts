export const loopback = "127.0.0.1";

type Environment = Readonly<Record<string, string | undefined>>;

function readPort(env: Environment, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined) return fallback;

  const port = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer port from 1 to 65535.`);
  }
  return port;
}

export function readDevPorts(env: Environment) {
  const webPort = readPort(env, "SYSTEMARCH_WEB_PORT", 5173);
  const apiPort = readPort(env, "SYSTEMARCH_API_PORT", 4174);
  if (webPort === apiPort) {
    throw new Error("SYSTEMARCH_WEB_PORT and SYSTEMARCH_API_PORT must be different.");
  }
  return { webPort, apiPort };
}

export function readStartPort(env: Environment): number {
  return readPort(env, "SYSTEMARCH_PORT", 4173);
}

export function loopbackHost(port: number): string {
  // Browsers omit the default HTTP port from the Host and Origin headers.
  return port === 80 ? loopback : `${loopback}:${port}`;
}

export function localResponseHeaders(development = false) {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      // Vite injects CSS modules as style elements in development.
      development ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
      // Component pictures are drawn in the page as data images.
      "img-src 'self' data:",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'none'",
    ].join("; "),
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
}
