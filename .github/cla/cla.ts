// The CLA check (docs/cla.md). .github/workflows/cla.yml runs it through actions/github-script on Node 24, which strips
// the types itself: keep to erasable TypeScript and node: imports only. It never reads or runs pull request code.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Where acceptances are kept: one JSON file on its own branch, one commit per acceptance. */
export const BRANCH = "cla-signatures";
export const FILE = "signatures.json";
/** The commit status the check sets, required on main. */
export const CONTEXT = "cla";
/** A maintainer adds this label to a pull request that only brings in an upstream project's commits. */
export const UPSTREAM = "upstream-sync";
const MARK = "<!-- cla-check -->";

export type Signature = { login: string; id: number; version: string; sha256: string; pr: number; comment: string; at: string };
export type Author = { login: string; id: number };
type Commit = { sha: string; author: { login: string; id: number } | null; commit: { author: { name?: string } | null } };

/** The comment that accepts a version, word for word. */
export const phrase = (version: string) =>
  `I have read the Contributor License Agreement version ${version} and I accept it, and I confirm Section 3.`;
export const accepts = (body: string, version: string) => body.trim().replace(/\s+/g, " ") === phrase(version);

/** Accounts that never sign, by numeric GitHub ID (a login can be renamed and taken by someone else): the repository
 *  owner and Christopher DeFoe's own account, Tehcnological (no license from himself, even once a repository belongs to
 *  an organization), and the two bots this project runs, which cannot sign. Any GitHub user can make an app whose login
 *  ends in [bot], so other bots are not exempt: add one here only after deciding to trust it. */
const EXEMPT = [243516562 /* Tehcnological */, 49699333 /* dependabot[bot] */, 41898282 /* github-actions[bot] */];
export const exempt = (id: number, ownerId: number) => id === ownerId || EXEMPT.includes(id);

/** The version on CLA.md's "Version 2.0, 2026-12-14." line. */
export function versionOf(cla: string): string {
  const m = /^Version (\d+\.\d+),/m.exec(cla);
  if (!m) throw new Error("CLA.md has no Version line");
  return m[1];
}

/** Commit authors with a GitHub account, once each, and the commits whose author has none. A commit's author is only what
 *  its email claims, so run() also adds the pull request's author, whom GitHub has signed in. */
export function authors(commits: Commit[]): { users: Author[]; unlinked: string[] } {
  const users = new Map<number, Author>();
  const unlinked: string[] = [];
  for (const c of commits) {
    if (c.author) users.set(c.author.id, { login: c.author.login, id: c.author.id });
    else unlinked.push(`${c.sha.slice(0, 7)} ${c.commit.author?.name ?? "unknown"}`);
  }
  return { users: [...users.values()], unlinked };
}

/** Authors who still have to accept this version. */
export const missing = (users: Author[], sigs: Signature[], version: string, ownerId: number) =>
  users.filter((u) => !exempt(u.id, ownerId) && !sigs.some((s) => s.id === u.id && s.version === version));

/** Untrusted text shown in a comment: no markdown, mentions or HTML. */
const plain = (s: string) => s.replace(/[^\w .,'+-]/g, "").slice(0, 80);

export function report(version: string, url: string, todo: Author[], unlinked: string[], truncated = false): string {
  if (!todo.length && !unlinked.length && !truncated) return `${MARK}\nEvery author has accepted the [Contributor License Agreement](${url}) version ${version}. Thank you.`;
  const lines = [
    MARK,
    `Before this pull request can be merged, its author and each commit author need to accept the [Contributor License Agreement](${url}) version ${version}. You keep the copyright in your contribution and grant Christopher DeFoe a license to it; CONTRIBUTING.md explains.`,
    "",
  ];
  if (truncated) lines.push("This pull request has more than 250 commits, more than GitHub lists, so not every author can be checked. Squash or split it.", "");
  if (todo.length) {
    lines.push("To accept, read the agreement, then post this as a new comment, word for word (edits to a comment are not read):", "", "```", phrase(version), "```", "");
    lines.push(`Still to accept: ${todo.map((u) => `@${u.login}`).join(", ")}`);
  }
  if (unlinked.length) {
    if (todo.length) lines.push("");
    lines.push("These commits have an author email that is not linked to a GitHub account. Add the email to your account (Settings, Emails), or recommit with a linked email, and push again:", "");
    for (const c of unlinked) lines.push(`- ${plain(c)}`);
  }
  return lines.join("\n");
}

const sha256 = (s: string) => createHash("sha256").update(s.replace(/\r\n/g, "\n")).digest("hex");
const failed = (e: unknown, status: number) => (e as { status?: number }).status === status;

// The Octokit client, context and core that actions/github-script passes in.
type Gh = any;

async function load(github: Gh, repo: { owner: string; repo: string }): Promise<{ sigs: Signature[]; sha?: string }> {
  try {
    const { data } = await github.rest.repos.getContent({ ...repo, path: FILE, ref: BRANCH });
    return { sigs: JSON.parse(Buffer.from(data.content, "base64").toString("utf8")).signatures, sha: data.sha };
  } catch (e) {
    if (failed(e, 404)) return { sigs: [] };
    throw e;
  }
}

/** Adds an acceptance as one commit on the records branch, creating the branch (with no history) the first time, and
 *  returns every acceptance, including any another run wrote meanwhile. */
async function record(github: Gh, repo: { owner: string; repo: string }, sig: Signature): Promise<Signature[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { sigs, sha } = await load(github, repo);
    if (sigs.some((s) => s.id === sig.id && s.version === sig.version)) return sigs;
    const next = [...sigs, sig];
    const content = JSON.stringify({ signatures: next }, null, 2) + "\n";
    const message = `CLA ${sig.version}: ${sig.login} (#${sig.pr})`;
    try {
      if (sha) {
        await github.rest.repos.createOrUpdateFileContents({ ...repo, path: FILE, branch: BRANCH, sha, message, content: Buffer.from(content).toString("base64") });
      } else {
        const tree = await github.rest.git.createTree({ ...repo, tree: [{ path: FILE, mode: "100644", type: "blob", content }] });
        const commit = await github.rest.git.createCommit({ ...repo, message, tree: tree.data.sha, parents: [] });
        await github.rest.git.createRef({ ...repo, ref: `refs/heads/${BRANCH}`, sha: commit.data.sha });
      }
      return next;
    } catch (e) {
      // Another acceptance was written first: read it again and retry.
      if (!failed(e, 409) && !failed(e, 422)) throw e;
    }
  }
  throw new Error("could not record the acceptance");
}

/** One run for a pull_request_target or issue_comment event. `root` is the checkout of the default branch. */
export async function run({ github, context, core, root = process.env.GITHUB_WORKSPACE ?? "." }: { github: Gh; context: Gh; core: Gh; root?: string }): Promise<void> {
  const repo = context.repo as { owner: string; repo: string };
  const number: number = context.payload.pull_request?.number ?? context.payload.issue?.number;
  const version = versionOf(readFileSync(join(root, "CLA.md"), "utf8"));
  const file = `cla/v${version}.md`;
  const url = `https://github.com/${repo.owner}/${repo.repo}/blob/${context.payload.repository.default_branch}/${file}`;

  const { data: pr } = await github.rest.pulls.get({ ...repo, pull_number: number });
  if (pr.state !== "open") return; // a closed pull request keeps the status and comment it had
  const commits: Commit[] = await github.paginate(github.rest.pulls.listCommits, { ...repo, pull_number: number, per_page: 100 });
  const { users, unlinked } = authors(commits);
  if (pr.user && !users.some((u) => u.id === pr.user.id)) users.push({ login: pr.user.login, id: pr.user.id });
  const truncated = pr.commits > commits.length; // GitHub lists at most 250
  const ownerId: number = context.payload.repository.owner.id;
  let { sigs } = await load(github, repo);

  // The triggering comment and every unedited comment already on the pull request: GitHub may cancel a queued run, so an
  // acceptance is picked up by whichever later run sees it.
  type Comment = { id: number; body?: string; html_url: string; created_at: string; updated_at: string; user?: { id: number; login: string } };
  const comments: Comment[] = await github.paginate(github.rest.issues.listComments, { ...repo, issue_number: number, per_page: 100 });
  const trigger: Comment | undefined = context.eventName === "issue_comment" ? context.payload.comment : undefined;
  for (const c of [...(trigger ? [trigger] : []), ...comments.filter((c) => c.created_at === c.updated_at)]) {
    if (!c.user || !accepts(c.body ?? "", version)) continue;
    const who = users.find((u) => u.id === c.user!.id);
    if (who && !exempt(who.id, ownerId) && !sigs.some((s) => s.id === who.id && s.version === version)) {
      const sig: Signature = { login: who.login, id: who.id, version, sha256: sha256(readFileSync(join(root, file), "utf8")), pr: number, comment: c.html_url, at: c.created_at };
      sigs = await record(github, repo, sig);
      core.info(`Recorded ${who.login}'s acceptance of version ${version}.`);
    }
  }

  const upstream = (pr.labels ?? []).some((l: { name: string }) => l.name === UPSTREAM);
  const todo = upstream ? [] : missing(users, sigs, version, ownerId);
  const bad = upstream ? [] : unlinked;
  const long = !upstream && truncated;
  const ok = !todo.length && !bad.length && !long;
  const description = upstream ? "Upstream sync: third-party commits, no CLA needed"
    : ok ? `All authors accepted CLA ${version}`
    : [long && "Over 250 commits", todo.length && `${todo.length} author(s) must accept CLA ${version}`, bad.length && `${bad.length} commit(s) with unlinked email`].filter(Boolean).join("; ");
  await github.rest.repos.createCommitStatus({ ...repo, sha: pr.head.sha, state: ok ? "success" : "failure", context: CONTEXT, description, target_url: url });

  // One comment per pull request, updated in place; none at all when no one ever had to sign.
  const mine = comments.find((c) => c.user?.login === "github-actions[bot]" && c.body?.startsWith(MARK));
  const body = upstream ? `${MARK}\nLabelled ${UPSTREAM}: an upstream project's commits under their own license, so no CLA is needed ([Contributor License Agreement](${url}), Section 3(d)).` : report(version, url, todo, bad, long);
  if (mine && mine.body !== body) await github.rest.issues.updateComment({ ...repo, comment_id: mine.id, body });
  else if (!mine && !ok) await github.rest.issues.createComment({ ...repo, issue_number: number, body });
  if (!ok) core.info(description);
}
