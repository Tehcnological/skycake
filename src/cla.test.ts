// Published CLA versions are immutable (docs/cla.md): each cla/v*.md matches its hash in cla/SHA256SUMS, and CLA.md is the
// newest version word for word. Hashes are over the text with LF line ends, so Windows checkouts pass too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../cla/", import.meta.url);
const text = (url: URL) => readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const sums = new Map(text(new URL("SHA256SUMS", dir)).trim().split("\n").map((l) => {
  const [hash, file] = l.split(/\s+/);
  return [file, hash] as const;
}));
const versions = readdirSync(dir).filter((f) => /^v\d+\.\d+\.md$/.test(f))
  .sort((a, b) => a.slice(1).localeCompare(b.slice(1), undefined, { numeric: true }));

test("every published CLA version is listed and unchanged", () => {
  assert.deepEqual([...sums.keys()].sort(), [...versions].sort());
  for (const f of versions) assert.equal(createHash("sha256").update(text(new URL(f, dir))).digest("hex"), sums.get(f), f);
});

test("CLA.md is the newest version", () => {
  const newest = versions.at(-1)!;
  assert.equal(text(new URL("../CLA.md", import.meta.url)), text(new URL(newest, dir)));
  assert.match(text(new URL(newest, dir)), new RegExp(`^Version ${newest.slice(1, -3).replace(".", "\\.")},`, "m"));
});

// The check itself (.github/cla/cla.ts), against a fake GitHub.
import { accepts, authors, exempt, missing, phrase, run, versionOf, type Signature } from "../.github/cla/cla";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const commit = (login: string | null, id = 0, name = "Someone") =>
  ({ sha: `${login ?? "x"}aaaaaaaa`, author: login ? { login, id } : null, commit: { author: { name } } });
type Call = [string, Record<string, unknown>];

type Opts = { sigs?: Signature[]; labels?: string[]; opener?: { login: string; id: number }; state?: string; total?: number; conflict?: Signature };
function fake(commits: ReturnType<typeof commit>[], { sigs, labels = [], opener = { login: "Tehcnological", id: 2 }, state = "open", total, conflict }: Opts = {}) {
  let stored = sigs;
  const calls: Call[] = [];
  const comments: { id: number; body: string; user: { login: string } }[] = [];
  const github = {
    paginate: async (fn: (a: unknown) => Promise<{ data: unknown }>, a: unknown) => (await fn(a)).data,
    rest: {
      pulls: {
        get: async () => ({ data: { state, user: opener, commits: total ?? commits.length, head: { sha: "head" }, labels: labels.map((name) => ({ name })) } }),
        listCommits: async () => ({ data: commits }),
      },
      repos: {
        getContent: async () => {
          if (!stored) throw Object.assign(new Error("Not Found"), { status: 404 });
          return { data: { sha: "blob", content: Buffer.from(JSON.stringify({ signatures: stored })).toString("base64") } };
        },
        createOrUpdateFileContents: async (a: { content: string }) => {
          if (conflict) { // another run records first
            stored = [...stored!, conflict];
            conflict = undefined;
            throw Object.assign(new Error("Conflict"), { status: 409 });
          }
          stored = JSON.parse(Buffer.from(a.content, "base64").toString()).signatures;
          calls.push(["write", a]);
        },
        createCommitStatus: async (a: Record<string, unknown>) => void calls.push(["status", a]),
      },
      git: {
        createTree: async (a: { tree: { content: string }[] }) => {
          stored = JSON.parse(a.tree[0].content).signatures;
          calls.push(["branch", a]);
          return { data: { sha: "tree" } };
        },
        createCommit: async () => ({ data: { sha: "commit" } }),
        createRef: async () => ({}),
      },
      issues: {
        listComments: async () => ({ data: comments }),
        createComment: async (a: { body: string }) => {
          comments.push({ id: comments.length + 1, body: a.body, user: { login: "github-actions[bot]" } });
          calls.push(["comment", a]);
        },
        updateComment: async (a: { comment_id: number; body: string }) => {
          comments.find((c) => c.id === a.comment_id)!.body = a.body;
          calls.push(["update", a]);
        },
      },
    },
  };
  const context = (comment?: { body: string; user: { id: number } }) => ({
    repo: { owner: "Tehcnological", repo: "skycake" },
    eventName: comment ? "issue_comment" : "pull_request_target",
    payload: {
      repository: { default_branch: "main" },
      ...(comment ? { issue: { number: 7 }, comment: { ...comment, html_url: "https://github.com/c/1", created_at: "2026-12-14T00:00:00Z" } } : { pull_request: { number: 7 } }),
    },
  });
  const go = (comment?: { body: string; user: { id: number } }) => run({ github, context: context(comment), core: { info() {} }, root });
  const status = () => calls.filter((c) => c[0] === "status").at(-1)![1];
  return { go, calls, comments, status, stored: () => stored };
}

const v = versionOf(text(new URL("../CLA.md", import.meta.url)));

test("acceptance is the exact sentence for the current version", () => {
  assert.ok(accepts(`  ${phrase(v)}\n`, v));
  assert.ok(accepts(phrase(v).replace(/ /g, "\n"), v));
  assert.ok(!accepts(phrase("1.0"), v));
  assert.ok(!accepts(`I agree. ${phrase(v)}`, v));
});

test("the owner and bots never sign; signatures count for their version only", () => {
  assert.ok(exempt("tehcnological", "SomeOrg") && exempt("Dependabot[bot]", "x") && exempt("acme", "acme"));
  assert.ok(!exempt("alice", "x") && !exempt("renovate[bot]", "x") && !exempt("evil[bot]", "x"));
  const { users, unlinked } = authors([commit("alice", 1), commit("alice", 1), commit(null, 0, "Bob <@all>")]);
  assert.deepEqual(users, [{ login: "alice", id: 1 }]);
  assert.equal(unlinked.length, 1);
  const sig = { login: "alice", id: 1, version: "1.0" } as Signature;
  assert.deepEqual(missing(users, [sig], "2.0", "o"), users);
  assert.deepEqual(missing(users, [{ ...sig, version: "2.0" }], "2.0", "o"), []);
});

test("an outside author is asked to accept, and the acceptance is recorded with the version's hash", async () => {
  const gh = fake([commit("alice", 11), commit("Tehcnological", 2), commit("dependabot[bot]", 3)], { opener: { login: "alice", id: 11 } });
  await gh.go();
  assert.equal(gh.status().state, "failure");
  assert.match(gh.comments[0].body, /@alice/);
  assert.ok(gh.comments[0].body.includes(phrase(v)));

  await gh.go({ body: "looks good", user: { id: 11 } });
  await gh.go({ body: phrase(v), user: { id: 99 } }); // not a commit author
  assert.equal(gh.stored(), undefined);

  await gh.go({ body: phrase(v), user: { id: 11 } });
  const [sig] = gh.stored()!;
  assert.deepEqual({ login: sig.login, id: sig.id, version: sig.version, pr: sig.pr }, { login: "alice", id: 11, version: v, pr: 7 });
  assert.equal(sig.sha256, sums.get(`v${v}.md`));
  assert.equal(gh.status().state, "success");
  assert.match(gh.comments[0].body, /Every author has accepted/);
  assert.equal(gh.comments.length, 1);

  await gh.go({ body: phrase(v), user: { id: 11 } }); // again: no second record
  assert.equal(gh.calls.filter((c) => c[0] === "branch" || c[0] === "write").length, 1);
});

test("owner and bot pull requests pass with no comment", async () => {
  const gh = fake([commit("Tehcnological", 2), commit("github-actions[bot]", 4)]);
  await gh.go();
  assert.equal(gh.status().state, "success");
  assert.equal(gh.comments.length, 0);
});

test("a commit with no GitHub account fails, and its author name is shown as plain text", async () => {
  const gh = fake([commit(null, 0, "Eve <img src=x> @everyone [link](http://x)")]);
  await gh.go();
  assert.equal(gh.status().state, "failure");
  assert.equal(gh.comments[0].body.split("\n").at(-1), "- xaaaaaa Eve img srcx everyone linkhttpx");
});

test("an upstream-sync pull request passes without signatures", async () => {
  const gh = fake([commit("upstreamdev", 50), commit(null, 0, "Old Author")], { labels: ["upstream-sync"] });
  await gh.go();
  assert.equal(gh.status().state, "success");
  assert.equal(gh.comments.length, 0);
});

test("the pull request's author must accept even if every commit claims an exempt author", async () => {
  const gh = fake([commit("Tehcnological", 2), commit("dependabot[bot]", 3)], { opener: { login: "mallory", id: 80 } });
  await gh.go();
  assert.equal(gh.status().state, "failure");
  assert.match(gh.comments[0].body, /@mallory/);
});

test("a bot that is not on the list must accept like a person", async () => {
  const gh = fake([commit("evil[bot]", 60)]);
  await gh.go();
  assert.equal(gh.status().state, "failure");
});

test("a closed pull request is left alone", async () => {
  const gh = fake([commit("alice", 11)], { state: "closed", opener: { login: "alice", id: 11 } });
  await gh.go({ body: phrase(v), user: { id: 11 } });
  assert.equal(gh.calls.length, 0);
  assert.equal(gh.stored(), undefined);
});

test("more commits than GitHub lists fails closed", async () => {
  const gh = fake([commit("Tehcnological", 2)], { total: 300 });
  await gh.go();
  assert.equal(gh.status().state, "failure");
  assert.match(gh.comments[0].body, /more than 250 commits/);
});

test("an acceptance written while another run wrote first is retried, and both count", async () => {
  const bob = { login: "bob", id: 12, version: v, sha256: "x", pr: 8, comment: "c", at: "t" };
  const gh = fake([commit("alice", 11), commit("bob", 12)], { sigs: [], opener: { login: "alice", id: 11 }, conflict: bob });
  await gh.go({ body: phrase(v), user: { id: 11 } });
  assert.deepEqual(gh.stored()!.map((s) => s.login), ["bob", "alice"]);
  assert.equal(gh.status().state, "success");
});
