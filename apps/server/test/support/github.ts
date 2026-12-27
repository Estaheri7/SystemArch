import { writeZip } from "@systemarch/interchange/zip";

export const commit = "0123456789abcdef0123456789abcdef01234567";

/** A small shop, as GitHub would pack it: everything inside one top folder. */
export const shopFiles: Record<string, string> = {
  "README.md": "# Shop\nA web shop with an order service and a database.\n",
  "docker-compose.yml": "services:\n  orders:\n    build: ./orders\n  db:\n    image: postgres\n",
  "orders/server.ts": "export function createOrder() {\n  return db.insert('orders'); // ORDER_PLACED\n}\n",
  "node_modules/left-pad/index.js": "module.exports = 1;\n",
  "logo.png": "not really a picture",
};

export function archive(files: Record<string, string> = shopFiles) {
  return writeZip(new Map(Object.entries(files).map(([path, text]) => [`acme-shop-0123456/${path}`, new TextEncoder().encode(text)])));
}

/** Stands in for GitHub. It records every address, and no test leaves the computer. */
export function fakeGitHub(options: { license?: string | null; private?: boolean; files?: Record<string, string>; override?: (url: URL) => Response | undefined } = {}) {
  const requests: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    requests.push(url.href);
    const special = options.override?.(url);
    if (special) return special;
    if (url.hostname === "codeload.github.com") return new Response(Buffer.from(archive(options.files)));
    if (url.pathname.includes("/zipball/")) return new Response(null, { status: 302, headers: { location: `https://codeload.github.com/acme/shop/legacy.zip/${commit}` } });
    if (url.pathname.includes("/commits/")) return new Response(commit);
    const license = options.license === undefined ? "MIT" : options.license;
    return Response.json({ private: options.private ?? false, default_branch: "main", name: "shop", owner: { login: "acme" }, license: license === null ? null : { spdx_id: license } });
  }) as typeof fetch;
  return { fetcher, requests };
}
