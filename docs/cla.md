# Contributor License Agreement: reference implementation

skycake is the reference for how Christopher DeFoe's projects take outside contributions. [`CLA.md`](../CLA.md) is the agreement. This page covers what it does, where each version is kept, how acceptance is enforced and recorded, how to set it up in another repository, what to do if the check stops working, and how the agreement moves to a company Christopher DeFoe forms.

**Status:** adapted without a lawyer and not reviewed by one. Do not describe it as attorney-approved or as having had professional legal review. "Open legal questions" at the end lists its weakest points.

## What the agreement does

- **Ownership stays with the contributor.** Section 2.1(a): the contributor keeps the copyright in a contribution. Nothing is assigned.
- **Rights granted** (Sections 2.1 and 2.2): a perpetual, worldwide, non-exclusive, transferable, royalty-free, irrevocable license, sublicensable through any number of tiers, to use, reproduce, modify, prepare derivative works of, display, perform, distribute, license and otherwise exploit the contribution, alone or in any other work, this project or not, commercial and proprietary products included. The patent license covers the contribution and its contributed functionality in combinations, not unrelated inventions.
- **Relicensing and preservation** (Section 2.3, Harmony Option Five): any license, open source or proprietary, on one condition: each used part of a contribution stays publicly available under its Original License, the license on the day it was submitted (MPL-2.0 for skycake today). See "Keeping contributions available".
- **Authority** (Section 3): the contributor is 18 or older, can grant these rights, has written authorization from an employer or client that may have rights, and marks third-party material, which stays under its own terms.
- **Transfer** (Sections 1, 6.3 and 7): the agreement and the rights can pass to anyone, a company Christopher DeFoe forms included, without contributors accepting again. The assignee must agree in writing (6.3), and a voluntary assignment takes effect only once notice is posted (7.2). See "Moving to a company".
- **One agreement for many projects, past and future** (Section 6.7): accepting covers every contribution to the participating projects, earlier ones included, and future contributions to projects that join later. A project participates if its CONTRIBUTING.md or pull request check refers to the agreement.
- **Venue** (Section 6.1): Arizona law, disputes in Maricopa County state courts or the federal District of Arizona.

Copyright ownership and CLA rights are different things. Christopher DeFoe owns what he writes. For a merged outside contribution he holds a license, and the contributor keeps ownership. Notices must say so (see "Copyright notices").

## Why this template

- **Harmony HA-CLA-I 1.0, Option Five** (Project Harmony, 2011, CC BY 3.0): a reusable template drafted for this, already granting transferable, sublicensable, irrevocable copyright and patent licenses while the contributor keeps ownership, with authority warranties, a moral rights waiver and an assignment clause. Option Five is the outbound choice that allows proprietary licensing. Harmony's [policy](https://www.harmonyagreements.org/policies) allows modified templates but ends the Harmony trademark license for them, so `CLA.md` is titled as our agreement, credits Harmony under CC BY 3.0 and summarizes the changes in "About this document". From 2.2, Sections 2.3, 6.7 and 7 are mostly new drafting, not Harmony's text.
- **Apache ICLA:** the most common base. It lets a foundation sublicense and relicense, but it has no outbound promise to contributors, no transfer clause, and is written for the ASF. Harmony needed fewer changes.
- **Developer Certificate of Origin (DCO):** confirms origin only and grants nothing beyond the project's own license, so it cannot support proprietary relicensing.
- **Copyright assignment:** what skycake required before 2026-12-14. Dropped: the license above gives the needed rights, and contributors keep ownership.

## Versions

Every published version is kept, unchanged, in [`cla/`](../cla/). `CLA.md` is always a word-for-word copy of the newest one.

| Version | Date | File | Notes |
|---|---|---|---|
| 1.0 | 2026-12-14 | `cla/v1.0.md` | Short custom text. No one accepted it. |
| 2.0 | 2026-12-14 | `cla/v2.0.md` | Adapted from Harmony HA-CLA-I 1.0, Option Five. Withdrawn 2026-12-14 for revision before anyone accepted it. |
| 2.1 | 2026-12-14 | `cla/v2.1.md` | Section 2.3: sixty-day grace period for temporary unavailability under the Submission Date license. Sections 7.1 and 7.2: notice of an assignment. Contributions before notice go to the assignor and pass in the assignment; after notice, directly to the assignee. Gist revision `f7b132b817266464b78fe58916d78ce18c7a40b3`. Replaced by 2.2 before anyone accepted it. |
| 2.2 | 2026-12-14 | `cla/v2.2.md` | Rewritten Sections 2.3 (Original License, public preservation, suspension and reinstatement), 3 (adults only), 5 (misconduct exception), 6.1 (forum), 6.6 (evidence of acceptance), 6.7 (covers past contributions) and 7 (assignment takes effect on notice; central notice location). Gist revision `865502e54cdb74a037754bdf2a9681369982a514`. |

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
- **When the agreement changes:** a new Gist revision makes CLA assistant ask everyone to sign again on their next pull request. Under 2.2's Section 6.7, accepting a newer version also grants its rights for earlier contributions, from the day of acceptance, while each contribution keeps the Original License of its submission date. Until someone accepts it, the version they accepted earlier still governs.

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
- **Keeping your own copy:** CLA assistant exports the list as a CSV. Export after each new signature or at least monthly, and before and after a new version or an assignment. Keep the file private, off GitHub, with the agreement texts, and named `cla-<date>.csv`; never overwrite a good export with an empty or failed one. The pull requests keep CLA assistant's comment and the `license/cla` status as well. This is good practice, not a promise: 2.2's Section 6.6 says what can evidence an acceptance and commits to keeping none of it.
- **Before merging** an outside pull request, `license/cla` must be green. If it was ever bypassed, get the signature first.
- **Code from issues and review comments:** posting it is not acceptance (Section 6.6). A bug report or idea can inform your own fix, but do not copy someone's snippet on the strength of the agreement unless they have accepted it; ask them to open a pull request and sign, and never open the pull request for them in their place.

## Keeping contributions available (Section 2.3)

Proprietary use of a contribution depends on each used part staying public under its Original License.

- **What counts:** any public repository, mirror, snapshot or archive, free and without approval, in source form with enough context to identify the part and its license and notices. The issue or pull request thread itself need not survive. One copy covers every contribution in it.
- **For skycake:** the public GitHub repository is the copy. Making it private, deleting it, or losing the account starts the clock.
- **The clock:** sixty consecutive days without any qualifying copy, counted whatever the cause and whether or not anyone noticed. After that the copyright and patent licenses for the affected parts are suspended until a copy is back; nothing exercised during the gap is excused. Licenses and sublicenses already granted, and the MPL-2.0 itself, are unaffected (2.3(e)).
- **A second copy:** keep a public mirror on another host, and archive releases with Software Heritage ("Save code now", https://www.softwareheritage.org/how-to-archive-reference-code/). Check that the visit completed; a request alone proves nothing. Only for public repositories, and never with secrets or material not cleared for permanent publication.
- **A license is needed first** (2.3(a)): a repository with no clear license cannot use contributions under the agreement until each contributor agrees in writing to terms that allow public preservation.

## If CLA assistant stops working or shuts down

Signatures already made stay valid: Section 6.6 accepts any electronic acceptance, and the exported records and the texts in `cla/` are the evidence.

1. Export the CSV if the site still answers.
2. Remove `license/cla` from the required checks so pull requests are not blocked: `gh api -X DELETE repos/Tehcnological/<repo>/branches/main/protection/required_status_checks/contexts --input - <<<'{"contexts":["license/cla"]}'`.
3. In the meantime, check by hand: each outside commit author accepts in writing on the pull request (for example, a comment saying they have read and accept the Contributor License Agreement version `<version>` and confirm Section 3), and the maintainer adds them to the kept records before merging.
4. To replace it, restore the in-repository check from git history (`git show 3a712ea:.github/cla/cla.ts` and `git show 3a712ea:.github/workflows/cla.yml`, documented in `docs/cla.md` at that commit), seed its records from the export, and require its `cla` status.

## Changing the agreement

1. Add `cla/v<new>.md` with the new version number and date on its "Version" line; update "About this document" if it departs further from Harmony. Never edit an existing version file.
2. Add its line to `cla/SHA256SUMS` (`tr -d '\r' < cla/v<new>.md | sha256sum`, with the `-` it prints replaced by `v<new>.md`), copy it over `CLA.md`, and add a row to the "Versions" table. `npm test` checks the hashes, the copy and the Version line; check the table yourself.
3. Once it is on `main`, replace the Gist's `CLA.md` with the new text (one Gist revision per version), and record that revision in the "Versions" table. CLA assistant then asks everyone to sign again on their next pull request. Whatever version someone accepted last governs until they accept the new one (Section 6.7).
4. Note it in CHANGELOG.md, and copy the new files to the other projects.

## Adopting it in another project

1. **Check the project can use it.** Section 2.3 relicensing only reaches code you own or receive under this agreement. A project built on someone else's copyleft code, such as `glass-cockpit-web` (a GPL-2.0-or-later port of FlightGear's FG1000, copyright Stuart Buchanan), cannot be relicensed through it. Take contributions there under the project's own license with a DCO sign-off instead, and keep the upstream's notices.
2. Follow "Setting up a repository".
3. Add to CONTRIBUTING.md, with the project's name and outbound license:

```md
## Copyright and the contributor agreement

<project> is published under <license>. Outside pull requests need the [Contributor License Agreement](CLA.md). You keep the copyright in your contribution and grant Christopher DeFoe, and any later holder of the agreement, a license to it, including the right to relicense it under open source or proprietary terms; it also stays available under <license>. On your first pull request, CLA assistant comments with a link; sign in with GitHub there and agree, and the `license/cla` check passes. One acceptance covers all of Christopher DeFoe's projects that use the agreement. You must be 18 or older to sign; anyone can open issues. Without that, please open an issue describing the change instead.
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
| The agreement can be moved without asking contributors | 7.1: advance consent to assign the agreement and any or all rights to any person or entity, without further consent, naming an entity Christopher DeFoe forms or controls and an acquirer as examples. Particular projects or rights can move while others are kept. |
| When it takes effect | 7.2: once three things are true: the assignee's written assumption (6.3) is effective, notice is posted, and any later effective date in the notice has arrived. Until then nothing has moved, and new contributions go to Christopher DeFoe. |
| Where notice goes | 7.2: in the project's repository, or at a public central notice location that the project's repository designates. One central notice can name every project. The notice names the assignee, the effective date and the scope, including who receives future contributions. Keep a dated record of every notice. |
| The company becomes the contracting party | 1 and 7.2: after the assignment takes effect, "We" means the assignee to the extent transferred, earlier contributions included, and future contributions to a transferred project go to it under existing acceptances. 6.7 does not require a new version. |
| Not yet formed | The contracting party until then is Christopher DeFoe personally, so no one contracts for an entity that does not exist; 7.1 covers whatever entity he forms, even under another name. |
| Onward transfers | 7.1 applies again after the move, to anyone; 7.5 binds successors, including an estate. 7.2 covers a merger or other succession by law. |
| Christopher DeFoe released | 7.4: after a complete transfer of particular rights, with the obligations assumed, he is released from their future obligations once he no longer holds or uses them. Past conduct and retained rights stay his. |
| Protection for contributors | 6.3 and 7.3: every assignee agrees in writing to the obligations of what it receives, including Section 2.3; an assignment does not reset a sixty-day clock or lift a suspension. |

What it cannot guarantee: that a court in a contributor's country enforces advance consent to transfer a non-exclusive license. That is the first item under "Open legal questions".

### Procedure

1. Form the company.
2. Sign a written IP assignment from Christopher DeFoe to the company covering his copyrights in each project, his rights under every accepted CLA (Section 7.1), and the acceptance records, in which the company agrees to abide by the CLA (Section 6.3). Keep it with the records.
3. Export CLA assistant's records (see "Records") and keep them with the assignment.
4. Post the notice (Section 7.2): the assignment takes effect only once it is up, so post it the same day the assumption is signed, or state a later effective date in both. Post it in each project's CONTRIBUTING.md, or, if every project's CONTRIBUTING.md already links a central notice location (a public Gist or page, never the signing Gist), post one notice there naming every project. Give the date, the assignee, the scope and who receives future contributions, for example: `Effective <date>, Christopher DeFoe assigned the Contributor License Agreement and the rights granted under it for <projects> to <company>, which assumed its obligations in writing. From then, "We" and "Us" mean <company>, and contributions to these projects are granted to <company>.` No private address. Keep a dated copy of the notice with the records.
5. Publish a new version naming the company as "We" in the opening line (see "Changing the agreement") on the effective date, and update the grantee named in CONTRIBUTING.md and README.md to match. Earlier acceptances keep covering contributions, for the company, under Section 7.2; CLA assistant asks people to sign the new version on their next pull request. Note the assignment in each project's CHANGELOG.md.
6. Change notices for assigned works to `Copyright <company> and contributors`.
7. Move the repositories to the company's GitHub organization, then relink each one in CLA assistant to the same Gist (or link the organization), with "Share the Gist" ticked and `Tehcnological` still on the allowlist. Export the records first. A Gist cannot move between accounts; if the company publishes the agreement from its own Gist, everyone signs again.

## Open legal questions

No lawyer has reviewed the agreement, and none is retained. These are its weakest points: the list for model review now, and the place to start if a lawyer or a free law school clinic ever looks at it. With no outside contributors yet, none of them has been tested.

- **Section 7 and transfers:** US courts often treat a non-exclusive copyright or patent license as personal, not transferable without the licensor's consent. Section 7.1 gives that consent in advance, for a transfer to anyone, and Sections 2.1 and 2.2 say "transferable", but whether that binds contributors, in their own countries, for an entity not yet formed or an unrelated buyer, is untested. Also check the Section 6.3 written agreement and the IP assignment itself.
- **Section 7.2 and 7.4:** an assignment that takes effect only on notice, a central notice location, and the release of the assignor after a complete transfer.
- **Section 2.1(b) and 2.2 changes:** use in any work, unrelated and proprietary products included, and the patent scope limited to contributed functionality, go beyond Harmony's text.
- **Section 2.3 condition:** a conditional license with automatic suspension after sixty days and reinstatement once a public copy is back, plus a contractual preservation duty even where no copyright exists. Untested drafting, and the main risk to proprietary use.
- **Electronic acceptance (Section 6.6):** acceptance by clicking "I agree" on CLA assistant after signing in with GitHub, under the federal E-SIGN Act and Arizona's Electronic Transactions Act, with the GitHub account as the only identity, and a third party's records (plus exports) as evidence.
- **Employees, contractors and companies:** there is no entity version (Harmony HA-CLA-E). A contribution owned by an employer is covered only by the contributor's statement of approval.
- **Adults only** (Section 3(a)): a self-declaration with no check, the **moral rights waiver** (Section 2.4) and the **patent license** scope outside the US.
- **Arizona law and the Maricopa County forum** (Section 6.1) for contributors in other countries, the exclusion of the UN Convention, and replacing an earlier version's forum for past contributions (6.7(d)).
- **Section 5 exception:** contributor liability for fraud or knowingly unauthorized submissions.
- **Section 6.7 versions:** acceptance granting rights for past contributions, and a newer version's Section 2.3 conditions governing rights granted under an earlier one.
- **Upstream syncs** merged by an admin past `license/cla`, and how third-party code is recorded.
- **Privacy:** CLA assistant (SAP) holds the records and can see contributors' GitHub profile data, including email. Check whether contributors, EU ones in particular, need a privacy notice from you as well as SAP's.
- **Copyright in AI-assisted code,** for the notices above.
