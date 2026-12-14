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
| 2.1 | 2026-12-14 | `cla/v2.1.md` | Section 2.3: sixty-day grace period for temporary unavailability under the Submission Date license. Sections 7.1 and 7.2: notice of an assignment. Contributions before notice go to the assignor and pass in the assignment; after notice, directly to the assignee. Gist revision `f7b132b817266464b78fe58916d78ce18c7a40b3`. |

- `cla/SHA256SUMS` holds each file's SHA-256, taken over the text with LF line ends. `src/cla.test.ts` (run by `npm test` and CI) fails if a version file changes, if a file is missing from the list, or if `CLA.md` differs from the newest version.
- A published version is never edited, even for a typo: publish a new version instead (see "Changing the agreement"). A version counts as published once it is on `main`.
- CLA assistant shows the agreement from a public Gist (`CLA.md`, word for word) and records which Gist revision each person signed. When a version is published, add its Gist revision to the "Notes" column, so every signature maps to a `cla/v<version>.md` file and its hash.

## Enforcement: CLA assistant

[CLA assistant](https://cla-assistant.io) (SAP, free, Apache-2.0 source at `cla-assistant/cla-assistant`) checks every pull request in each linked repository. Nothing runs in this repository: no workflow, no token, no code to maintain.

- **When:** GitHub sends it each pull request event; it comments and sets the status within seconds. Its comment has a "recheck" link if a status looks stale.
- **Who must accept:** every commit author on the pull request, matched by GitHub account, except the accounts on the allowlist. A commit whose author email is not linked to a GitHub account cannot sign until the email is added to the account or the commit is redone.
- **How to accept:** the comment links to the agreement on cla-assistant.io. The contributor signs in with GitHub and clicks "I agree". The agreement's own text (opening paragraph, Section 3) carries the authority confirmation.
- **The result:** a commit status named `license/cla`, `success` or `pending`, required on `main`. The comment lists who still has to sign and is updated as they do.
- **One acceptance for all projects:** every repository links the same Gist with "Share the Gist" ticked, so someone who signed in one repository is not asked again in another, as the agreement already provides (it covers every project that refers to it).
- **When the agreement changes:** a new Gist revision makes CLA assistant ask everyone to sign again on their next pull request. Section 6.7 keeps their earlier contributions under the version they came under.

Earlier choices: version 2.0 was enforced by an in-repository GitHub Actions check (`.github/cla/cla.ts` and `.github/workflows/cla.yml`, removed in the 2.1 change and kept in git history at `3a712ea`). It recorded acceptances on a `cla-signatures` branch and needed per-repository setup, an Actions policy, and its own code to maintain. CLA assistant replaces it for the shared signatures across projects. Its costs: the records live on SAP's servers, the agreement is shown from a Gist on a personal account, contributors sign in to a third-party site, and it can see contributors' GitHub profile data, including email.

### Who does not sign

The allowlist in each repository's CLA assistant settings:

- **Bots:** `dependabot[bot]` and `github-actions[bot]`. They cannot sign, and their changes are dependency bumps or public domain data. The Data cycle workflow's pull requests come from `github-actions[bot]`; CLA assistant sees them through its webhook even though they start no workflows. Add another bot only after deciding to trust it.
- **The owner:** `Tehcnological`. Christopher DeFoe owns his own work and needs no license from himself. `Co-authored-by` trailers (the AI assistants on his commits) are not treated as commit authors.
- **Upstream synchronization:** commits from an upstream project come with authors who are not our contributors and cannot be asked to sign; their code is under the upstream's license, not this agreement (Section 3(d)). Name the upstream, commit range and license in the pull request's description, keep the original authors on the commits, and merge as an admin past the pending `license/cla` (branch protection does not bind admins: `enforce_admins` is false). Never squash upstream commits under your own name, and never let a sync carry anyone else's changes.

`Co-authored-by` trailers from other people are not checked. A maintainer asks those co-authors to sign through the same link before merging.

## Setting up a repository

Christopher DeFoe does these himself; they need his GitHub sign-in.

1. **Files.** Copy from skycake, unchanged: `cla/` (every version and `SHA256SUMS`) and `CLA.md`. If the repository runs `node:test` tests through `tsx`, copy `src/cla.test.ts` too, so the version files stay immutable; otherwise rely on skycake's copy.
2. **The Gist** (once, shared by every repository; skycake's is https://gist.github.com/Tehcnological/a08c8b243278d8a6633bc875e55f18e9): a public Gist on `Tehcnological` with one file, `CLA.md`, holding the current version word for word: `gh gist create --public -d "Contributor License Agreement" CLA.md`. Never edit it except to publish a new version (see "Changing the agreement").
3. **Sign in** at [cla-assistant.io](https://cla-assistant.io) with GitHub, and install the [CLA assistant GitHub App](https://github.com/apps/cla-assistant) on `Tehcnological` for the repositories that use the agreement (it has its own rate limits, which the project recommends over its OAuth access).
4. **Link the repository** to the Gist in CLA assistant. In the link's settings, tick "Share the Gist" and set the allowlist ("Specify usernames ... exempt from signing"): `Tehcnological,dependabot[bot],github-actions[bot]`. Do not use the `*[bot]` wildcard: anyone can make an app whose name ends in `[bot]`.
5. **Docs.** The CONTRIBUTING.md section and pull request template line from "Adopting it in another project".
6. **Test.** From another GitHub account, open a pull request: CLA assistant comments and `license/cla` is pending. Sign through the link: it passes. Close the pull request. (Or let a contributor's first pull request be the test.)
7. **Require the check** on the default branch. If the branch already requires status checks (`gh api repos/Tehcnological/<repo>/branches/main/protection` shows them), add it without touching the rest of the setting:

```sh
gh api -X POST repos/Tehcnological/<repo>/branches/main/protection/required_status_checks/contexts --input - <<<'{"contexts":["license/cla"]}'
```

If the branch has no protection yet, this sets it up with the CI check and `license/cla`, leaving admins able to push (a PUT replaces the whole setting, so never run it on a branch that already has one):

```sh
gh api -X PUT repos/Tehcnological/<repo>/branches/main/protection --input - <<'EOF'
{"required_status_checks":{"strict":false,"contexts":["build-and-test","license/cla"]},"enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null}
EOF
```

## Records

- **Where:** in CLA assistant, per Gist: each signer's GitHub login, the repository and pull request they signed from, the date and time, and the Gist revision. Its "Signed CLAs" view lists them for each version.
- **Which text was accepted:** the Gist revision, mapped to a `cla/v<version>.md` file in the "Versions" table.
- **Keeping your own copy:** CLA assistant exports the list as a CSV. Export after each new signature or at least monthly, keep the file off GitHub and with the agreement texts, and name it `cla-<date>.csv`. The pull requests keep CLA assistant's comment and the `license/cla` status as well.
- **Before merging** an outside pull request, `license/cla` must be green. If it was ever bypassed, get the signature first.

## If CLA assistant stops working or shuts down

Signatures already made stay valid: Section 6.6 accepts any electronic acceptance, and the exported records and the texts in `cla/` are the evidence.

1. Export the CSV if the site still answers.
2. Remove `license/cla` from the required checks so pull requests are not blocked: `gh api -X DELETE repos/Tehcnological/<repo>/branches/main/protection/required_status_checks/contexts --input - <<<'{"contexts":["license/cla"]}'`.
3. In the meantime, check by hand: each outside commit author accepts in writing on the pull request (for example, a comment saying they have read and accept the Contributor License Agreement version `<version>` and confirm Section 3), and the maintainer adds them to the kept records before merging.
4. To replace it, restore the in-repository check from git history (`git show 3a712ea:.github/cla/cla.ts` and `git show 3a712ea:.github/workflows/cla.yml`, documented in `docs/cla.md` at that commit), seed its records from the export, and require its `cla` status.

## Changing the agreement

1. Add `cla/v<new>.md` with the new version number and date on its "Version" line; update "About this document" if it departs further from Harmony. Never edit an existing version file.
2. Add its line to `cla/SHA256SUMS` (`tr -d '\r' < cla/v<new>.md | sha256sum`, with the `-` it prints replaced by `v<new>.md`), copy it over `CLA.md`, and add a row to the "Versions" table. `npm test` checks the hashes, the copy and the Version line; check the table yourself.
3. Once it is on `main`, replace the Gist's `CLA.md` with the new text (one Gist revision per version), and record that revision in the "Versions" table. CLA assistant then asks everyone to sign again on their next pull request. Section 6.7 keeps earlier contributions under the version they came under.
4. Note it in CHANGELOG.md, and copy the new files to the other projects.

## Adopting it in another project

1. **Check the project can use it.** Section 2.3 relicensing only reaches code you own or receive under this agreement. A project built on someone else's copyleft code, such as `glass-cockpit-web` (a GPL-2.0-or-later port of FlightGear's FG1000, copyright Stuart Buchanan), cannot be relicensed through it. Take contributions there under the project's own license with a DCO sign-off instead, and keep the upstream's notices.
2. Follow "Setting up a repository".
3. Add to CONTRIBUTING.md, with the project's name and outbound license:

```md
## Copyright and the contributor agreement

<project> is published under <license>. Outside pull requests need the [Contributor License Agreement](CLA.md). You keep the copyright in your contribution and grant Christopher DeFoe, and any later holder of the agreement, a license to it, including the right to relicense it under open source or proprietary terms; it also stays available under <license>. On your first pull request, CLA assistant comments with a link; sign in with GitHub there and agree, and the `license/cla` check passes. One acceptance covers all of Christopher DeFoe's projects that use the agreement. Without that, please open an issue describing the change instead.
```

4. Add to the pull request template: `- [ ] Outside contributors: Contributor License Agreement signed through the CLA assistant link on this pull request`.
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
3. Export CLA assistant's records (see "Records") and keep them with the assignment.
4. Post notice of the assignment in each project's CONTRIBUTING.md on the day of the assignment (Section 7.2: until then, new contributions are granted to Christopher DeFoe and pass to the company through the assignment, so word the assignment to include them), for example: `On <date>, Christopher DeFoe assigned the Contributor License Agreement and the rights granted under it to <company>. Under Section 7.2, "We" and "Us" now mean <company>.` Publish a new version naming the company as "We" in the opening line (see "Changing the agreement") on the day of the assignment, and update the grantee named in CONTRIBUTING.md and README.md to match. Contributors who accepted earlier versions are covered for those contributions through the assignment and Section 7.2; CLA assistant asks them to sign the new version on their next pull request. Until the new version is published, anyone who accepts the old one contracts with Christopher DeFoe personally, so include those acceptances in the assignment too. Note the assignment in each project's CHANGELOG.md.
5. Change notices for assigned works to `Copyright <company> and contributors`.
6. Move the repositories to the company's GitHub organization, then relink each one in CLA assistant to the same Gist (or link the organization), with "Share the Gist" ticked and `Tehcnological` still on the allowlist. Export the records first. A Gist cannot move between accounts; if the company publishes the agreement from its own Gist, everyone signs again.

## Open legal questions

No lawyer has reviewed the agreement, and none is retained. These are its weakest points: the list for model review now, and the place to start if a lawyer or a free law school clinic ever looks at it. With no outside contributors yet, none of them has been tested.

- **Section 7 and transfers:** US courts often treat a non-exclusive copyright or patent license as personal, not transferable without the licensor's consent. Section 7.1 gives that consent in advance, for a transfer to anyone, and Sections 2.1 and 2.2 say "transferable", but whether that binds contributors, in their own countries, for an entity not yet formed or an unrelated buyer, is untested. Also check the Section 6.3 written agreement and the IP assignment itself.
- **Section 2.1(b) changes:** "use", "prepare derivative works" and "any work based on the Material" go beyond Harmony's text.
- **Section 2.3 condition:** relicensing depends on keeping each contribution available under the license used on its submission date. Confirm this is wanted for proprietary products.
- **Electronic acceptance (Section 6.6):** acceptance by clicking "I agree" on CLA assistant after signing in with GitHub, under the federal E-SIGN Act and Arizona's Electronic Transactions Act, with the GitHub account as the only identity, and a third party's records (plus exports) as evidence.
- **Employees, contractors and companies:** there is no entity version (Harmony HA-CLA-E). A contribution owned by an employer is covered only by the contributor's statement of approval.
- **Minors** (Section 3(c)), the **moral rights waiver** (Section 2.4) and the **patent license** scope outside the US.
- **Arizona law** (Section 6.1) for contributors in other countries, and the exclusion of the UN Convention.
- **Section 6.7 versions:** that accepting a new version does not change terms for earlier contributions.
- **Upstream syncs** merged by an admin past `license/cla`, and how third-party code is recorded.
- **Privacy:** CLA assistant (SAP) holds the records and can see contributors' GitHub profile data, including email. Check whether contributors, EU ones in particular, need a privacy notice from you as well as SAP's.
- **Copyright in AI-assisted code,** for the notices above.
