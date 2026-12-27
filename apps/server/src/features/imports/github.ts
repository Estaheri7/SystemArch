import { z } from "zod";
import { ProjectProblem } from "../../infra/db/project-problem.js";

/**
 * The only outside network access of SystemArch: reading one public repository when a person asks for it.
 * Every address is built from the owner and repository name. A pasted address is never requested as it is.
 */
export type Fetcher = typeof fetch;
export interface RepositoryName { owner: string; repo: string }
export interface Repository extends RepositoryName { branch: string; commit: string; license: string | null; url: string }

export const downloadLimit = 50 * 1024 * 1024;
const api = "https://api.github.com";
const hosts = new Set(["api.github.com", "codeload.github.com"]);
const owner = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})", repo = "[A-Za-z0-9._-]{1,100}";
const address = new RegExp(`^(?:https://)?(?:www\\.)?github\\.com/(${owner})/(${repo})(?:/(?:tree/[^?#]*)?)?(?:[?#].*)?$`, "i");

export function parseRepositoryUrl(text: string): RepositoryName {
  const match = address.exec(text.trim());
  const name = match?.[2]?.replace(/\.git$/i, "");
  if (!match || !name || name === "." || name === "..") throw new ProjectProblem(400, "invalid_repository", "Enter a repository address such as https://github.com/owner/name.");
  return { owner: match[1]!, repo: name };
}

const repositorySchema = z.object({
  private: z.boolean(), default_branch: z.string().min(1).max(255), name: z.string(), owner: z.object({ login: z.string() }),
  license: z.object({ spdx_id: z.string().nullish() }).nullish(),
});
const problem = (status: number, code: string, message: string) => new ProjectProblem(status, code, message);
const unreachable = () => problem(502, "github_unreachable", "GitHub could not be reached. Check the connection, then try again.");

async function readBounded(response: Response, limit: number): Promise<Uint8Array> {
  const tooLarge = () => problem(413, "repository_too_large", `The repository download is larger than ${limit / 1024 / 1024} MiB.`);
  if (Number(response.headers.get("content-length") ?? 0) > limit) throw tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += (part as Uint8Array).length;
    if (size > limit) throw tooLarge();
    parts.push(part as Uint8Array);
  }
  return Buffer.concat(parts);
}

export function githubClient(fetcher: Fetcher = fetch) {
  /** Follows redirects by hand, so that a request can never leave GitHub. */
  async function get(url: string, accept: string, timeout: number): Promise<Response> {
    for (let hops = 0; hops < 4; hops += 1) {
      let response: Response;
      try {
        response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { accept, "user-agent": "repository-import", "x-github-api-version": "2022-11-28" } });
      } catch { throw unreachable(); }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location"), next = location ? new URL(location, url) : undefined;
        if (!next || next.protocol !== "https:" || !hosts.has(next.hostname)) throw problem(502, "github_redirect", "GitHub answered with an address that SystemArch does not follow.");
        url = next.href;
        continue;
      }
      if ((response.status === 403 || response.status === 429) && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"))) {
        throw problem(429, "github_rate_limited", "GitHub allows only a few requests an hour without sign-in. Try again later.");
      }
      if (response.status === 404) throw problem(404, "repository_not_found", "No public repository was found at this address.");
      if (response.status === 409) throw problem(422, "repository_empty", "This repository has no commits.");
      if (!response.ok) throw problem(502, "github_error", `GitHub could not complete the request (${response.status}).`);
      return response;
    }
    throw problem(502, "github_redirect", "GitHub redirected too many times.");
  }
  async function text(url: string, accept: string) {
    const response = await get(url, accept, 15_000);
    try { return Buffer.from(await readBounded(response, 1024 * 1024)).toString("utf8"); }
    catch (error) { throw error instanceof ProjectProblem ? error : unreachable(); }
  }

  return {
    /** The repository, its license and the commit that its default branch points to now. */
    async lookup(name: RepositoryName): Promise<Repository> {
      const base = `${api}/repos/${name.owner}/${name.repo}`;
      let data: unknown;
      try { data = JSON.parse(await text(base, "application/vnd.github+json")); }
      catch (error) { throw error instanceof ProjectProblem ? error : problem(502, "github_error", "GitHub sent an unreadable answer."); }
      const parsed = repositorySchema.safeParse(data);
      if (!parsed.success) throw problem(502, "github_error", "GitHub sent an unreadable answer.");
      if (parsed.data.private) throw problem(422, "repository_private", "Only public repositories can be imported.");
      const branch = parsed.data.default_branch;
      const commit = (await text(`${base}/commits/${encodeURIComponent(branch)}`, "application/vnd.github.sha")).trim();
      if (!/^[0-9a-f]{40}$/.test(commit)) throw problem(502, "github_error", "GitHub did not report the current commit.");
      const spdx = parsed.data.license?.spdx_id;
      const found = { owner: parsed.data.owner.login, repo: parsed.data.name };
      return { ...found, branch, commit, license: spdx && spdx !== "NOASSERTION" ? spdx : null, url: `https://github.com/${found.owner}/${found.repo}` };
    },
    /** The ZIP of exactly the looked-up commit. */
    async download({ owner, repo, commit }: Repository): Promise<Uint8Array> {
      const response = await get(`${api}/repos/${owner}/${repo}/zipball/${commit}`, "application/vnd.github+json", 120_000);
      try { return await readBounded(response, downloadLimit); }
      catch (error) { throw error instanceof ProjectProblem ? error : unreachable(); }
    },
  };
}
export type GitHubClient = ReturnType<typeof githubClient>;
