---
name: codelphi-behavior
description: Reconcile a CoDelphi product's behavior ledger after each push, from the user's own machine. Keeps a canonical feature layer for one business module, produces a team-facing release reconciliation report (AI-drafted digest, before→now scenario pairs, disposal guidance, scenario catalog with source-evidence links), and never uploads source files or patches. Use when a CoDelphi product already has a scope ruling and canonical feature layer established, and the user wants to know what this release changed, what needs human confirmation, and what to verify.
---

# CoDelphi Behavior Ledger

Reconcile one business module of a CoDelphi product against its canonical feature layer. One work directory per run; the canonical layer persists across runs and is maintained through recorded governance decisions.

Prerequisites: a **scope ruling** (one business domain, directories + files + exclusions, small enough to yield roughly ≤50 features) and a **canonical feature layer** (established once via the governance review in step 3). If you don't have them yet, run steps 1-3 on the module and establish them first — grouping degrades beyond ~50 candidates, so split the ruling before grouping.

Do not turn this into a generic repo summarizer — that is the radar skill's job. Do not upload source files or patches.

## 1. Prepare work orders

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior prepare <local-repo> --workdir <run-directory> --slug <product-slug> --rev <sha> [--dir <module-directory>]... [--file <file>]... [--exclude <regex>]... [--budget-cny <amount>] [--allow-wider-window]
```

**The server is the source of truth for what is already in the ledger.** Pass `--slug`: prepare asks the server for the ledger's current commit and treats everything changed since then as the window. With no `--dir`/`--file`, the scope is every analysis target in that window; with an explicit scope, prepare refuses files outside the window (`window_scope_mismatch`) — those changes were published before and re-analyzing them puts the same behavior back under new names. Only pass `--allow-wider-window` when you really mean to re-analyze them; publish then widens the release window to match. Local run directories and notes cannot see publishes made from another machine.

Explicit files are subject to the same single analysis-target rule as everything else: stylesheets and UI copy tables (`i18n/`, `locales/`, `lib/ui-strings/`) are skipped with a warning. `--exclude` takes regexes matched against file basenames (e.g. wechat variants of a mail module). `--budget-cny` caps the model spend (default 30; the run stops at the cap). Preparation requires no model API, bridge, token, or `AI_*` variables; only `--slug` needs the upload key from the credentials file. Do not read the whole repository yourself or write a second extraction prompt.

## 2. Complete the extraction

```bash
CODELPHI_SKILL_HOST=<your-host-identity> node "<skill-directory>/scripts/snapshot.cjs" behavior complete --workdir <run-directory> --concurrency 4 --seed <canonical-names.txt> --anchor <previous-run-directory>
```

Model configuration comes from one place for every verb: process environment, then `--env-file`, then the credentials file (`~/.config/codelphi/credentials.env`). `--anchor <previous-run-directory>` turns the previous run's `candidates.json` into seeded anchors (name + summary + full scenario text, with each feature's evidence paths recorded), so the model reuses an existing name only when it is talking about the same thing. Afterwards `complete` writes `quality.json`: a candidate that reuses a seeded name but shares no evidence with that feature is flagged `name-mismatch` (the server keys features by name and a same-name upload replaces the old one wholesale), and a candidate whose every evidence path is a copy table or stylesheet is flagged `non-behavior-evidence`. Flags are suspects, not verdicts: resolve them with a decision (rename, or reject), not by deleting candidates.

Backend detection order: standalone AI configuration (`--env-file` or `AI_API_KEY`/`AI_MODEL`), a host-injected bridge (`CODELPHI_HOST_AI_BRIDGE_URL`/`CODELPHI_HOST_AI_BRIDGE_TOKEN` with `CODELPHI_HOST_MODEL`, or `CODELPHI_HOST_AI_COMMAND` + `CODELPHI_HOST_AI_ARGS_JSON`), then the current host's own headless CLI (matched only against `CODELPHI_SKILL_HOST`). The budget ledger only meters standalone usage. `--seed` names the canonical features (from the previous governance round) so extraction reuses canonical names instead of inventing synonyms — seed whenever a canon exists.

If no backend is available, read `work-orders/*.json` directly and execute each partition with the host model: produce one JSON object per partition with `product/release/changes/features`, every factual item citing an allowed source path with a valid line number, and write it to `results/<partition-id>.json`. Then re-run the same command to validate, merge, and resume.

Existing results are reused by content fingerprint; re-running never re-bills finished work.

## 3. Govern (canonicalization review)

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior govern --workdir <run-directory> [--env-file <credentials>]
```

One grouping call turns free-discovery candidates into grouped proposals with confidence tiers, writing `govern/PROPOSAL.md` and a canonical draft. The review sheet starts with the quality flags from `complete`; settle those first (rename a candidate that borrowed the wrong name, reject one that should not reach the ledger). Review `govern/PROPOSAL.md` **with the user**:

- The atomic unit is **candidate × scenario**: composite candidates must be split by scenario, not merged whole (merge first, ask later — a wrong merge is reversible, a missing capability is silent).
- Record every verdict in `govern/canonical-draft.json` (group memberships + decisions); then finalize it as `canonical.json` in the work directory root. Every in-scope candidate must be covered by the canon or explicitly rejected as a scope decision.
- **Decisions decide what gets uploaded.** `reject-candidate` (or the shorthand `scope-reject`) keeps a candidate out of the proposal; `rename` uploads it under the new name (`name`, `revisedContent.name`, or the canonical group named by `targetCanonicalId`); `confirm-candidate` (or `confirm`) marks a flagged candidate as reviewed and leaves it as is. Merge and keep-independent only shape the local canon. Raw candidates are never edited — corrections go through decision records. If the review changed the canonical names, export them (one per line) for the next extraction seed.

If the medium-confidence queue exceeds 20 groups, stop and split the scope ruling instead of reviewing a giant queue — rubber-stamping is the failure mode to avoid.

## 4. Reconcile the release

After the next push, prepare and complete a new run directory (steps 1-2, same ruling, new commit, seeded from `canonical-names.txt`), then:

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior reconcile --workdir <new-run-directory> --from <previous-run-directory> --digest --title <module-name> --blob-url https://github.com/owner/repo
```

`--from` is the previous run directory whose `candidates.json` is the before side. `--digest` drafts the release summary card with the model; the card is marked "AI 起草 · 待发布负责人核准" until the release owner approves. The deliverable is `<new-run-directory>/reconciliation/reading/index.html`: release digest, per-entry before→now scenario pairs and disposal guidance (who should handle what), the scenario catalog with per-feature change badges, and an explicit verification-status statement (recorded ≠ verified). Return only its clickable path. Suspected disappearances are never reported as deletions; governance decisions are carried into the next reconciliation.

## 5. Publish the incremental proposal to CoDelphi

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior publish --workdir <run-directory> --slug <product-slug> --title <release-title> [--dry-run] [--allow-wider-window] [--allow-flagged]
```

Builds a contract 2.0.0 **incremental** proposal: `window.affectedFeatureKeys` empty (pure-addition module — the server carries the whole previous spec and merges the new features in), privacy-scanned against the module sources, sealed, and uploaded to the CoDelphi server. Because the server keys features by name and a same-name proposal replaces the existing feature wholesale, publish runs three gates and refuses rather than guess: the canon's **decisions** (rejected candidates are not sent, renamed ones go under their new name), unresolved **quality flags** (`unresolved_quality_flags`), and the **release window** — features whose evidence lies entirely outside the changes since the ledger baseline are refused (`window_scope_mismatch`), and a ledger head that moved on since prepare stops the publish (`baseline_moved`). `--allow-wider-window` and `--allow-flagged` acknowledge each case explicitly; with the former the release window is widened so the release still accounts for those features. Requires: the canon finalized (`canonical.json` with a reviewer), the product bound to this repository, and a server deployment that accepts incremental mode (v1.2.0+). `--dry-run` runs every gate and writes `publish-dry-run.json` (summary, what would be uploaded, what was dropped) without uploading.

The release summary is the reconciliation digest card (`reconcile/data.json`, marked "AI 起草 · 待发布负责人核准" until its `reviewedBy` is set) plus the window size; without a digest it says so. The product description is the server's own, echoed back — the server only writes a description when the product has none, so the client must never supply one. The receipt lands in `upload-receipt.json`. Suspected disappearances and identity-carrying features must be reviewed before uploading — the server preserves uncertain disappearances rather than deleting, but the report should not lean on that.

## 6. Standalone AI configuration

Standalone uses `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL` from the process environment, `--env-file`, or the credentials file, in that order; never print those credentials. `AI_TIMEOUT_MS` controls the request timeout; `AI_MAX_TOKENS` the output budget per request (default 16000; raise it when the provider returns `finish_reason=length`). For `https://api.deepseek.com` the client sends `thinking: {type: "disabled"}` — thinking models are not acceptable for this pipeline (measured 3-4x cost with deterministic truncation); `AI_THINKING=on` overrides. For other providers nothing is sent unless `AI_THINKING` says so. `CODELPHI_PRICING_JSON` overrides the built-in price table (verify against the provider's official pricing page); `CODELPHI_BUDGET_CNY` sets the default spend cap.
