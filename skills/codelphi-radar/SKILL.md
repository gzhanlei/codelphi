---
name: codelphi-radar
description: Understand a local Git repository or a public GitHub repository as a product. Generate one self-contained HTML brief with features, scenarios, and source evidence; or, for a CoDelphi product that is enabled for client-side analysis, run the behavior-reconciliation pipeline (prepare → complete → govern → reconcile) that produces a team-facing release reconciliation report and a scenario catalog from the user's own machine, without uploading source files or patches. Use when the user wants to understand what a codebase does, or to reconcile and maintain the behavior ledger of a CoDelphi product.
---

# CoDelphi Radar

Two engines share this skill:

- **Behavior engine** (`behavior …` commands): the reconciliation pipeline for a CoDelphi product. It keeps a canonical feature layer for a module, reconciles each new analysis against it, and renders a team-facing release report (digest, before→now scenario pairs, disposal guidance, scenario catalog). This is the primary flow for updating a product's behavior ledger locally.
- **Extraction engine** (`prepare → complete → finalize`, sections 4-6): one-shot HTML product briefs, and the CoDelphi publish flow (section 7). Unchanged; it stays for briefs and for products whose canonical layer has not been established yet.

Do not turn this into release tracking or a second implementation of someone else's pipeline.

## 1. Resolve the request and language

- Accept a local Git repository path. Optional inputs are a ref (commit), a scope ruling (which directories/files constitute the module), and a work directory.
- The primary language of the user's current invocation controls both the interaction and the report: Chinese -> `--language zh-CN`; English -> `--language en`.
- Do not infer language from repository content, host locale, or model defaults.

## 2. Behavior engine: prepare work orders

Resolve `<skill-directory>` as the directory containing this `SKILL.md`, then run:

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior prepare <local-repo> --workdir <work-directory> --dir <module-directory> --file <file>... --exclude <regex>... --budget-cny <amount>
```

- `--dir` and `--file` come from the **scope ruling**. A ruling must be one business domain small enough to yield roughly ≤50 features — governance grouping degrades beyond that. If a previous run's candidate count exceeded ~50, ask the user to split the ruling.
- `--exclude` takes regexes matched against file basenames (e.g. wechat variants of a mail module).
- `--budget-cny` caps the model spend for this work directory (default 30; the run stops at the cap instead of continuing).
- Add `--rev <sha>` to pin a commit (default HEAD).

Preparation does not require a model API, completion CLI, bridge, token, or `AI_*` variables. Do not read the whole repository yourself or write a second extraction prompt.

## 3. Behavior engine: complete the extraction

```bash
CODELPHI_SKILL_HOST=<your-host-identity> node "<skill-directory>/scripts/snapshot.cjs" behavior complete --workdir <work-directory> --concurrency 4
```

The completion backend is detected in order: explicit standalone AI configuration (`--env-file` or `AI_API_KEY`/`AI_MODEL`), a host-injected bridge (`CODELPHI_HOST_AI_BRIDGE_URL`/`CODELPHI_HOST_AI_BRIDGE_TOKEN` with `CODELPHI_HOST_MODEL`, or `CODELPHI_HOST_AI_COMMAND` + `CODELPHI_HOST_AI_ARGS_JSON`), then the current host's own headless CLI (matched only against `CODELPHI_SKILL_HOST`). Note: the budget ledger only meters standalone usage; host bridges and host CLIs are metered by their own subscriptions.

If it reports no available backend, read `work-orders/*.json` directly and execute each partition with the host model: the work order embeds the partition's sources (line-numbered) and the contract; produce one JSON object per partition with `product/release/changes/features`, every factual item citing an allowed source path with a valid line number, and write it to `results/<partition-id>.json`. Then re-run `behavior complete` to validate, merge, and resume anything missing.

Existing partition results are reused by content fingerprint; re-running never re-bills finished work.

## 4. Behavior engine: govern (canonicalization review)

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior govern --workdir <work-directory>
```

One grouping call turns the free-discovery candidates into grouped proposals with confidence tiers and writes `govern/PROPOSAL.md`. Review it **with the user**:

- For each medium group, decide merge / split / reassign. The atomic unit is **candidate × scenario**: composite candidates must be split by scenario, not merged whole.
- The grouping draft is `govern/canonical-draft.json`. Apply the verdicts (edit group memberships, record decisions) and then finalize it as `canonical.json` — every in-scope candidate must be covered by the canon or explicitly rejected as a scope decision.
- After the canon is finalized, re-run `behavior complete --workdir <work-directory> --seed <work-directory>/govern/canonical-names.txt` so later extractions reuse the canonical names instead of inventing synonyms.

Never overwrite raw candidates: corrections go through decision records, not by editing extraction output.

## 5. Behavior engine: reconcile a release

After the next push, prepare and complete a new work directory (sections 2-3, same scope ruling, new commit), then:

```bash
node "<skill-directory>/scripts/snapshot.cjs" behavior reconcile --workdir <new-work-directory> --from <previous-work-directory> --digest --title <module-name> --blob-url https://github.com/owner/repo
```

`--from` names the previous work directory whose `candidates.json` is the before side. `--digest` drafts the release summary card with the model (it is marked "AI 起草 · 待发布负责人核准" until the release owner approves). The output `<new-work-directory>/reconciliation/reading/index.html` is the deliverable: release digest, per-entry before→now scenario pairs and disposal guidance, the scenario catalog with per-feature change badges, and an explicit verification-status statement (recorded ≠ verified). Return only its clickable path.

## 6. Extraction engine: one-shot product brief

For understanding a repository without a behavior canon, the extraction engine still produces the HTML brief:

```bash
node "<skill-directory>/scripts/snapshot.cjs" prepare <target> --workdir <work-directory> --language <zh-CN|en>
CODELPHI_SKILL_HOST=<your-host-identity> node "<skill-directory>/scripts/snapshot.cjs" complete --workdir <work-directory> --concurrency 4
node "<skill-directory>/scripts/snapshot.cjs" finalize --workdir <work-directory>
```

Preparation does not require a model API. `complete` uses the same backend detection as section 3; if it reports no backend, execute each work order per the old agent flow (read `work-orders/<partition-id>.json`, write `results/<partition-id>.json`, keep the contract semantics). `finalize` validates, merges, and renders `<work-directory>/radar.html`; return only its clickable path.

## 7. Explicit standalone fallback

Use standalone mode only when the user explicitly chooses it or supplies `--env-file`:

```bash
node "<skill-directory>/scripts/snapshot.cjs" <target> --standalone --language <zh-CN|en> --output <report.html>
```

Standalone uses `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`; never print those credentials. `AI_TIMEOUT_MS` controls the request timeout. `AI_MAX_TOKENS` controls the output token budget per request (default 16000); increase it when the provider returns `finish_reason=length`. For `https://api.deepseek.com` the client sends `thinking: {type: "disabled"}`, because DeepSeek turns thinking on by default and a thinking analysis takes minutes per request and usually overruns the output budget; set `AI_THINKING=on` to keep thinking. For other providers nothing is sent unless `AI_THINKING` says so — thinking models are not acceptable for this pipeline (measured 3-4x cost and deterministic truncation). `CODELPHI_USAGE_LOG` records each successful call's usage as JSONL. Do not silently fall back to standalone when host-native work orders are available.

## 8. Publish an analysis to CoDelphi (extraction engine; legacy)

Use this only when the user has a CoDelphi product enabled for client-side analysis **and** the behavior canon has not been established for it. Set up once:

```bash
node "<skill-directory>/scripts/snapshot.cjs" config
```

It asks for the CoDelphi server address and upload key, then for the model provider, key and model name, verifying both with real calls. `config --show` lists what is set without showing keys.

```bash
node "<skill-directory>/scripts/snapshot.cjs" publish <local-repo> --slug <product-slug> --language <zh-CN|en> [--full] [--workdir <work-directory> --prepare | --finalize]
node "<skill-directory>/scripts/snapshot.cjs" status <local-repo> --slug <product-slug>
```

Source files, patches, and source excerpts never leave the machine; text that looks like source code is removed before upload and listed on the terminal. Do not call the CoDelphi API yourself, do not upload anything outside `publish`, and do not paste the proposal into the conversation. (Behavior-engine uploads to the ledger are planned as contract 2.0.1; until then the reconciliation stays local.)
