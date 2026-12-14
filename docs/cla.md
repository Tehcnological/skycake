# Contributor License Agreement: reference implementation

skycake is the reference for how Christopher DeFoe's projects take outside contributions. [`CLA.md`](../CLA.md) is the agreement. This page covers what it does, where each version is kept, how acceptance is enforced and recorded, how to set it up in another repository, what to do if the check stops working, and how the agreement moves to a company Christopher DeFoe forms.

**Status:** adapted without a lawyer and not reviewed by one. Do not describe it as attorney-approved or as having had professional legal review. "Open legal questions" at the end lists its weakest points.

## What the agreement does

- **Ownership stays with the contributor.** Section 2.1(a): the contributor keeps the copyright in a contribution. Nothing is assigned.
- **Rights granted** (Sections 2.1 and 2.2): a perpetual, worldwide, non-exclusive, transferable, royalty-free, irrevocable license, sublicensable through any number of tiers, to use, reproduce, modify, prepare derivative works of, display, perform and distribute the contribution, plus a matching patent license limited to claims infringed by the contribution alone or combined with the project.
- **Relicensing** (Section 2.3, Harmony Option Five): any license, open source or proprietary, on one condition: the contribution also stays available under the license the project used on the day it was submitted (MPL-2.0 for skycake today). In 2.1, a lapse in that availability breaches the condition only after sixty consecutive days.
- **Authority** (Section 3): the contributor confirms they can grant these rights and that their employer or client approved if it may have rights, and marks third-party material, which stays under its own license.
- **Transfer** (Sections 1, 6.3 and 7): the agreement and the rights can pass to anyone, a company Christopher DeFoe forms included, without contributors accepting again; whoever receives them must agree in writing to the agreement (6.3). See "Moving to a company".
- **One agreement for many projects:** it covers every project whose CONTRIBUTING.md or pull request check refers to it.

Copyright ownership and CLA rights are different things. Christopher DeFoe owns what he writes. For a merged outside contribution he holds a license, and the contributor keeps ownership. Notices must say so (see "Copyright notices").

## Why this template

- **Harmony HA-CLA-I 1.0, Option Five** (Project Harmony, 2011, CC BY 3.0): a reusable template drafted for this, already granting transferable, sublicensable, irrevocable copyright and patent licenses while the contributor keeps ownership, with authority warranties, a moral rights waiver and an assignment clause. Option Five is the outbound choice that allows proprietary licensing. Harmony's [policy](https://www.harmonyagreements.org/policies) allows modified templates but ends the Harmony trademark license for them, so `CLA.md` is titled as our agreement, credits Harmony under CC BY 3.0 and lists every change in "About this document".
- **Apache ICLA:** the most common base. It lets a foundation sublicense and relicense, but it has no outbound promise to contributors, no transfer clause, and is written for the ASF. Harmony needed fewer changes.
- **Developer Certificate of Origin (DCO):** confirms origin only and grants nothing beyond the project's own license, so it cannot support proprietary relicensing.
- **Copyright assignment:** what skycake required before 2026-12-14. Dropped: the license above gives the needed rights, and contributors keep ownership.

## Versions

Every published version is kept, unchanged, in [`cla/`](../cla/). `CLA.md` is always a word-for-word copy of the newest one.

| Version | Date | File | Notes |
|---|---|---|---|
| 1.0 | 2026-12-14 | `cla/v1.0.md` | Short custom text. No one accepted it. |
| 2.0 | 2026-12-14 | `cla/v2.0.md` | Adapted from Harmony HA-CLA-I 1.0, Option Five. Withdrawn 2026-12-14 for revision before anyone accepted it. |
| 2.1 | 2026-12-14 | `cla/v2.1.md` | Section 2.3: sixty-day grace period for temporary unavailability under the Submission Date license. Sections 7.1 and 7.2: notice of an assignment. Contributions before notice go to the assignor and pass in the assignment; after notice, directly to the assignee. |

- `cla/SHA256SUMS` holds each file's SHA-256, taken over the text with LF line ends. `src/cla.test.ts` (run by `npm test` and CI) fails if a version file changes, if a file is missing from the list, or if `CLA.md` differs from the newest version.
- A published version is never edited, even for a typo: publish a new version instead (see "Changing the agreement"). A version counts as published once it is on `main`.
- Each acceptance record names the version and that file's SHA-256, so it points at the exact text accepted.

## Enforcement: the CLA check

An in-repository check: [`.github/workflows/cla.yml`](../.github/workflows/cla.yml) runs [`.github/cla/cla.ts`](../.github/cla/cla.ts) through GitHub's own `actions/github-script` (v9, Node 24, pinned to a commit). No third-party service or action, and nothing to pay for on a public repository.

- **When:** on each pull request event (`pull_request_target`: opened, new commits, reopened, labelled or unlabelled, and a change of base branch) and on each new comment on an open pull request (`issue_comment`). Each run rereads every comment, so an acceptance is not lost if GitHub drops a queued run.
- **Who must accept:** the pull request's author and every commit author, matched by GitHub account ID, except the accounts in "Who does not sign". A commit's author is only what its email claims, so the pull request's author, whom GitHub has signed in, must accept too; a commit whose author email is not linked to a GitHub account fails until it is. A pull request with more than 250 commits (more than GitHub lists) fails until it is squashed or split.
- **How to accept:** read `cla/v<version>.md`, then post, word for word (spacing aside), `I have read the Contributor License Agreement version 2.0 and I accept it, and I confirm Section 3.` Only a new comment by the author themselves counts; edits to a comment are not read. The sentence includes the Section 3 authority confirmation.
- **The result:** a commit status named `cla` on the pull request's head commit, `success` or `failure`, required on `main`. The bot keeps one comment on the pull request, saying who still has to accept and how, and updates it when they have. Closed pull requests are left as they were.
- **Safety:** these events give the job a write token even for pull requests from forks, so it checks out only the default branch (`CLA.md`, `cla/`, `.github/cla/`, `package.json`), never the pull request's code, and treats comment text and commit author names as data. Its token has `contents: write`, `pull-requests: write` and `statuses: write` on the whole repository (GitHub cannot narrow them to one branch); the script itself writes only the `cla-signatures` branch, the one comment and the `cla` status.
- **Tests:** `src/cla.test.ts` runs the whole flow against a fake GitHub: asking, accepting, recording with the version's hash, no duplicate records, the owner and bots passing, unlinked commits failing with their names shown as plain text, and the `upstream-sync` label.

Considered and not used:

- **CLA assistant** (cla-assistant.io, SAP): maintained and free, but the records live on SAP's servers (Azure, EU) and stay tied to a Gist on a personal account, contributors sign in to a third-party site, and it collects names and emails.
- **CLA Assistant Lite** (`contributor-assistant/github-action`): the same in-repository idea, but archived on 2026-03-23 and built for Node 20, which GitHub Actions dropped on 2026-09-23.
- **`contributor-license/cla-action`:** a fork of Lite from August 2026 with one maintainer; too new to trust with a write token.

### Who does not sign

- **Bots:** only `dependabot[bot]` and `github-actions[bot]`, listed by numeric account ID in `EXEMPT` in `.github/cla/cla.ts` (a login can be renamed and then taken by someone else). They cannot sign, and their changes are dependency bumps or public domain data. Any GitHub user can make an app whose login ends in `[bot]`, so other bots must accept like people; add one to the list only after deciding to trust it. The Data cycle workflow's pull requests start no other workflows, so `data.yml` sets the `cla` status itself.
- **The owner:** the repository owner's account and `Tehcnological` (also in `EXEMPT`, so the exemption survives a move to an organization). Christopher DeFoe owns his own work and needs no license from himself. `Co-authored-by` trailers (the AI assistants on his commits) are not checked.
- **Upstream synchronization:** commits from an upstream project come with authors who are not our contributors and cannot be asked to sign; their code is under the upstream's license, not this agreement (Section 3(d)). A maintainer labels the pull request `upstream-sync`, names the upstream, commit range and license in its description, and keeps the original authors on the commits. The label (only people with triage access or more can set it) passes the check. Never squash upstream commits under your own name, and never let a sync carry anyone else's changes.
- **Merging `main` into a pull request branch** adds no other authors: the pull request's commit list leaves out commits already on `main`.

`Co-authored-by` trailers from other people are not checked either, and the check does not record a comment from someone who is not an author. A maintainer asks those co-authors to post the acceptance sentence, then records each one by hand in `signatures.json` (as in "If the check stops working", step 2) before merging.

## Setting up a repository

1. **Files.** Copy from skycake, unchanged: `.github/workflows/cla.yml`, `.github/cla/cla.ts`, `cla/` (every version and `SHA256SUMS`) and `CLA.md`. If the repository runs `node:test` tests through `tsx`, copy `src/cla.test.ts` too (adjust its import paths; it imports the check without a file extension, which plain `node --test` does not resolve); otherwise run skycake's copy of the check against the files. The repository's `package.json` should say `"type": "module"`; with no `package.json`, Node still detects the module. If it says `"type": "commonjs"`, drop `/package.json` from the sparse checkout in `cla.yml`.
2. **Label.** Create the `upstream-sync` label if the repository ever pulls from an upstream: `gh label create upstream-sync -R Tehcnological/<repo> -d "Upstream commits under their own license; no CLA needed"`.
3. **Docs.** The CONTRIBUTING.md section and pull request template line from "Adopting it in another project".
4. **Merge to the default branch, and allow the events.** `pull_request_target` and `issue_comment` workflows only run from the default branch. GitHub blocks `pull_request_target` on public repositories unless an Actions policy allows it (the run ends in "startup_failure"), so allow both events for this workflow only:

   ```sh
   gh api -X POST repos/Tehcnological/<repo>/actions/policies --input - <<'EOF'
   {"name": "Allow the CLA check", "enforcement": "active",
    "conditions": {"workflow_path": {"include": [".github/workflows/cla.yml"], "exclude": []}},
    "rules": [{"type": "restrict_action_events", "parameters": {"allowed_events": ["pull_request_target", "issue_comment"]}}]}
   EOF
   ```
5. **Test.** From another GitHub account, open a pull request: the bot comments and `cla` fails. Post the sentence: `cla` passes and the `cla-signatures` branch appears with one commit. Close the pull request. (Or let a contributor's first pull request be the test.)
6. **Protect the records branch** from deletion and rewriting (normal commits, which the check makes, still go through):

```sh
gh api -X POST repos/Tehcnological/<repo>/rulesets --input - <<'EOF'
{"name":"cla-signatures","target":"branch","enforcement":"active","conditions":{"ref_name":{"include":["refs/heads/cla-signatures"],"exclude":[]}},"rules":[{"type":"deletion"},{"type":"non_fast_forward"}]}
EOF
```

7. **Require the check** on the default branch. This call replaces the whole protection setting, so list every check the repository already requires (`gh api repos/Tehcnological/<repo>/branches/main/protection` shows them):

```sh
gh api -X PUT repos/Tehcnological/<repo>/branches/main/protection --input - <<'EOF'
{"required_status_checks":{"strict":false,"contexts":["build-and-test","cla"]},"enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null}
EOF
```

Each repository keeps its own records. The agreement itself covers all the projects that use it, so a contributor who accepted in one repository is already bound in another; the check there just asks for the one-line comment again.

## Records

- **Where:** `signatures.json` on the `cla-signatures` branch, a branch with its own history and nothing else on it. Each acceptance is one commit (`CLA 2.0: <login> (#<pr>)`) adding one entry:

```json
{ "login": "alice", "id": 12345, "version": "2.0", "sha256": "<SHA-256 of cla/v2.0.md>", "pr": 7, "comment": "https://github.com/Tehcnological/skycake/pull/7#issuecomment-...", "at": "2026-12-14T00:00:00Z" }
```

- **Which text was accepted:** `version` names the `cla/v<version>.md` file, and `sha256` must equal its line in `cla/SHA256SUMS`.
- **Identity:** `id` is the GitHub account's numeric ID, which survives a change of login. `comment` links the acceptance comment (a link, not a copy: the comment's text is the fixed sentence for that version), and the pull request keeps the bot comment and the `cla` status.
- **Privacy:** nothing beyond what is already public on the pull request: no names or emails.
- **Keeping your own copy:** the branch moves with the repository. For a copy independent of GitHub, after each new acceptance or at least monthly, run `git fetch origin cla-signatures:refs/remotes/origin/cla-signatures && git bundle create cla-<repo>-$(date +%F).bundle origin/cla-signatures` and keep the bundle off GitHub (it holds the full history, commit dates included). `git show origin/cla-signatures:signatures.json` prints the current list.
- **Before merging** an outside pull request, `cla` must be green. If it was ever bypassed, get the acceptance comment first.

## If the check stops working

Acceptances already recorded stay valid: Section 6.6 accepts any electronic acceptance, and the records and texts are in the repository.

1. If the workflow fails for a reason other than a missing acceptance (GitHub API change, Actions outage), remove `cla` from the required checks so pull requests are not blocked (setup step 7 without it).
2. In the meantime, check by hand: the pull request's author and each outside commit author post the acceptance sentence on the pull request. Before merging, add their entry to `signatures.json` on `cla-signatures` yourself, in the same format (`gh api users/<login> --jq .id` gives the ID), one commit per person.
3. Fix `.github/cla/cla.ts` (its tests run with `npm test`), or update the pinned `actions/github-script`, then require `cla` again.

## Changing the agreement

1. Add `cla/v<new>.md` with the new version number and date on its "Version" line; update "About this document" if it departs further from Harmony. Never edit an existing version file.
2. Add its line to `cla/SHA256SUMS` (`tr -d '\r' < cla/v<new>.md | sha256sum`, with the `-` it prints replaced by `v<new>.md`), copy it over `CLA.md`, and add a row to the "Versions" table. `npm test` checks the hashes, the copy and the Version line; check the table yourself.
3. Once it is on `main`, the check asks for the new version's sentence on every later pull request. Section 6.7 keeps earlier contributions under the version they came under.
4. Note it in CHANGELOG.md, and copy the new files to the other projects.

## Adopting it in another project

1. **Check the project can use it.** Section 2.3 relicensing only reaches code you own or receive under this agreement. A project built on someone else's copyleft code, such as `glass-cockpit-web` (a GPL-2.0-or-later port of FlightGear's FG1000, copyright Stuart Buchanan), cannot be relicensed through it. Take contributions there under the project's own license with a DCO sign-off instead, and keep the upstream's notices.
2. Follow "Setting up a repository".
3. Add to CONTRIBUTING.md, with the project's name and outbound license:

```md
## Copyright and the contributor agreement

<project> is published under <license>. Outside pull requests need the [Contributor License Agreement](CLA.md). You keep the copyright in your contribution and grant Christopher DeFoe, and any later holder of the agreement, a license to it, including the right to relicense it under open source or proprietary terms; it also stays available under <license>. On your first pull request a bot comments with the sentence to post; post it, word for word, and the `cla` check passes. Without that, please open an issue describing the change instead.
```

4. Add to the pull request template: `- [ ] Outside contributors: Contributor License Agreement accepted with the acceptance comment on this pull request`.
5. Set the copyright notice (below), and keep every third-party notice and license file as it is.

## Copyright notices

- Before any outside contribution is merged: `Copyright Christopher DeFoe`.
- After: `Copyright Christopher DeFoe and contributors`, with a sentence that contributors keep the copyright in their contributions and license them under `CLA.md`. Never name Christopher DeFoe as the only owner of contributed code, and never move a contributor's name off their own commits or files.
- Third-party code, assets and fonts keep their own notices and licenses (in skycake: three.js under MIT and the airplane model under CC BY 3.0, in NOTICE.md).
- Public domain material (the FAA and USGS data in skycake) is credited, not claimed.
- Copyright covers human authorship. The US Copyright Office's January 2025 report on copyrightability says purely AI-generated material is not protected, while human authorship, selection, arrangement and modification are. A project notice covers the work as a whole; it is not a claim to own each AI-generated line.

## Moving to a company

### How the agreement allows it

| Need | Where |
|---|---|
| The rights themselves can be moved | 2.1(b), 2.2: the licenses are "transferable" and sublicensable through multiple tiers. |
| The agreement can be moved without asking contributors | 7.1: advance consent to assign the agreement and any or all rights to any person or entity, without further consent, and without notice except as 7.2 states, naming an entity Christopher DeFoe controls or forms and a successor or acquirer as examples. |
| The company becomes the contracting party | 1 and 7.2: "We" means the assignee after an assignment. |
| Earlier and later contributions both covered | 7.2: contributions before the assignment pass to the assignee whether or not notice is given; those submitted after the assignment but before notice are granted to the assignor and included in the assignment; after notice is posted in the repository or given to the contributor, later contributions are covered directly for the assignee, without accepting again. 6.7 does not require a new version. |
| Not yet formed | The contracting party until then is Christopher DeFoe personally, so no one contracts for an entity that does not exist; 7.1 covers whatever entity he forms, even under another name. |
| Onward transfers | 7.1 applies again after the move, to anyone; 7.3 binds successors, including an estate. |
| Protection for contributors | 6.3: every assignee must agree in writing to all the agreement's rights and obligations, including the Section 2.3 condition. |

What it cannot guarantee: that a court in a contributor's country enforces advance consent to transfer a non-exclusive license. That is the first item under "Open legal questions".

### Procedure

1. Form the company.
2. Sign a written IP assignment from Christopher DeFoe to the company covering his copyrights in each project, his rights under every accepted CLA (Section 7.1), and the acceptance records, in which the company agrees to abide by the CLA (Section 6.3). Keep it with the records.
3. Take a bundle of each `cla-signatures` branch (see "Records") and keep it with the assignment.
4. Post notice of the assignment in each project's CONTRIBUTING.md on the day of the assignment (Section 7.2: until then, new contributions are granted to Christopher DeFoe and pass to the company through the assignment, so word the assignment to include them), for example: `On <date>, Christopher DeFoe assigned the Contributor License Agreement and the rights granted under it to <company>. Under Section 7.2, "We" and "Us" now mean <company>.` Publish a new version naming the company as "We" in the opening line (see "Changing the agreement") on the day of the assignment, and update the grantee named in the bot comment (`report()` in `.github/cla/cla.ts`), CONTRIBUTING.md and README.md to match. Contributors who accepted earlier versions are covered for those contributions through the assignment and Section 7.2; the `cla` check asks them for the new version's sentence on their next pull request. Until the new version is published, anyone who accepts the old one contracts with Christopher DeFoe personally, so include those acceptances in the assignment too. Note the assignment in each project's CHANGELOG.md.
5. Change notices for assigned works to `Copyright <company> and contributors`.
6. Move the repositories to the company's GitHub organization. The `cla-signatures` branch, its history and the check move with them; nothing needs relinking. `Tehcnological` stays exempt through `EXEMPT`.

## Open legal questions

No lawyer has reviewed the agreement, and none is retained. These are its weakest points: the list for model review now, and the place to start if a lawyer or a free law school clinic ever looks at it. With no outside contributors yet, none of them has been tested.

- **Section 7 and transfers:** US courts often treat a non-exclusive copyright or patent license as personal, not transferable without the licensor's consent. Section 7.1 gives that consent in advance, for a transfer to anyone, and Sections 2.1 and 2.2 say "transferable", but whether that binds contributors, in their own countries, for an entity not yet formed or an unrelated buyer, is untested. Also check the Section 6.3 written agreement and the IP assignment itself.
- **Section 2.1(b) changes:** "use", "prepare derivative works" and "any work based on the Material" go beyond Harmony's text.
- **Section 2.3 condition:** relicensing depends on keeping each contribution available under the license used on its submission date. Confirm this is wanted for proprietary products.
- **Electronic acceptance (Section 6.6):** acceptance by posting a fixed sentence as a GitHub pull request comment, under the federal E-SIGN Act and Arizona's Electronic Transactions Act, with the GitHub account as the only identity, and the records kept in the repository as evidence.
- **Employees, contractors and companies:** there is no entity version (Harmony HA-CLA-E). A contribution owned by an employer is covered only by the contributor's statement of approval.
- **Minors** (Section 3(c)), the **moral rights waiver** (Section 2.4) and the **patent license** scope outside the US.
- **Arizona law** (Section 6.1) for contributors in other countries, and the exclusion of the UN Convention.
- **Section 6.7 versions:** that accepting a new version does not change terms for earlier contributions.
- **Upstream syncs** passed by the `upstream-sync` label, and how third-party code is recorded.
- **Privacy:** the records hold only public GitHub data (login, numeric ID, comment link), kept in a public branch. Check whether EU contributors still need a notice.
- **Copyright in AI-assisted code,** for the notices above.
