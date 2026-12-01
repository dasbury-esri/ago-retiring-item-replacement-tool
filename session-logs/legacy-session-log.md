# Legacy session log

These entries predate adoption of numbered session logs. New sessions use
`YYYY-MM-DD-NNNN-session-log.md` in this directory.

## Dependency caching and presentation - release 2026-11-30d

Deployment requested: 2026-11-30 18:16:17-08:00[America/Los_Angeles].

### Changes

- Keep successful dependency-reference reads in memory within the current tab, isolated by
  organization and account. Requery the organization inventory on every scan; reuse only
  unchanged items and refresh parent titles, owners and sharing status.
- Reread new, changed, failed and timestamp-less items. Evict entries absent from a completed
  inventory. Cache reference IDs rather than raw organization documents; do not persist
  dependency content in browser storage.
- Add **Refresh dependencies (ignore cache)** without clearing retirement results or filters.
- Estimate remaining dependency-scan time in seconds or minutes using supported-item counts
  and measured throughput. Report warmup and count-request failures explicitly.
- Show dependency progress once, beside the affected-item count and **Export CSV**.
- Use **Dependencies - organization-wide** for per-item results, with deduplicated parent
  listings and current sharing status.
- Collapse unsupported-type and unread-item lists, explain common HTTP errors, and clarify
  that dependency discovery ignores retirement filters.
- Remove the UI disclaimer about item-ID mentions not proving active use. For completed
  searches with no matches, display: "No content in the organization was found that references
  this item." Preserve separate pending and incomplete-search messages.
- Update [usage documentation](../docs/USAGE.md) and the displayed release version.

The cache is lost on reload, tab closure or sign-out. Resource changes that do not update item
revision metadata require the ignore-cache refresh. References can occur in active configurations,
drafts or attribution links; the scan does not establish whether readers currently see them.

### Validation

- All 39 tests passed:
  `node --test test/auth.test.mjs test/dependencies.test.mjs test/match.test.mjs`.
- `node --check main.js`, `node --check dependencies.js` and `git diff --check` passed.
- Isolated browser fixtures verified cache reuse, retrying failed reads, current sharing,
  forced rereads without losing retirement results or filters, numeric ETA, collapsed details,
  HTTP explanations, a single summary status on the shared desktop row, and mobile layout.
- Browser fixtures verified explicit count-estimate failures and a completed empty result.
  The final requested empty-result wording is covered by the dependency regression test.
- The production tab and its existing scan results were not reloaded or modified.
- Temporary browser fixtures and the local test server were cleaned up.
- Node reported the existing module-type warning associated with the parent package
  configuration; no dependency or unrelated configuration changes were made.

### Release context

- Earlier commits in this session delivered automatic token renewal (`4f4f39b`) and independent
  organization-wide dependency discovery with collapsed item-type categories (`f810d33`).
- Deployment target: GitHub Pages from `main`, repository root, at
  <https://dasbury-esri.github.io/ago-retiring-item-replacement-tool/>.
- Release verification after pushing: confirm the Pages workflow succeeds and compare the
  deployed application files with the committed files. Do not reload the user's open results
  to perform this check.
- Unrelated local files are excluded from the release.
- No existing session-log or decision-record convention was found. `AGENTS.md`,
  `.github/copilot-instructions.md` and `STATUS.md` were unavailable; existing repository
  patterns and the user's explicit requirements guided the changes.

Release 2026-11-30d was deployed as commit `8048f9b`; Pages run `46560210932` succeeded.
The live configuration, dependency module, main module and stylesheet matched the release files.

## Cache controls and read-failure wording - release 2026-11-30e

Deployment requested: 2026-11-30 18:43:42-08:00[America/Los_Angeles].

- Rename the forced-refresh button to **Clear dependency cache**, place it to the right of
  the user's requested session-cache explanation, and retain its full-reread behavior.
- Distinguish an organization search that finishes with unread items from a search that stops
  or fails: the summary now says **finished with unread content**, retaining counts and reasons.
- Replace the generic incomplete-check warning on empty per-item results with **No dependencies
  were found for this item.** Keep pending, stopped and failed states distinct, and preserve
  item-specific supplemental API errors.
- These are presentation changes, not fixes for server errors or unreadable binary/draft data.
  Cache lifetime, inventory refresh and scan concurrency are unchanged.
- Updated the usage documentation. All 39 regression tests, both module syntax checks and the
  whitespace check passed before deployment.
- Isolated browser checks verified the exact cache-control text, desktop button placement,
  mobile wrapping, forced rereads and preservation of retirement results.
- The production tab was inspected read-only to diagnose the warning; its results were preserved.

Release 2026-11-30e was deployed as commit `b7e9199`; Pages run `46563301922` succeeded.
The live configuration, dependency module, main module and stylesheet matched the release files.

## In-progress dependency wording - release 2026-11-30f

Deployment requested: 2026-11-30 19:07:12-08:00[America/Los_Angeles].

- Change the pending/running empty-result message to: "The dependency scan is currently running.
  No results for this item yet." Remove the duplicated "for" from the requested wording.
- Verify both pending and running states in the existing regression test. All 13 dependency
  tests, dependency/configuration syntax checks and the whitespace check passed.
- No scan, cache or draft-resource handling changes are included. The separate investigation
  reproduced a readable nested draft alongside an unreadable root draft using controlled
  fixtures; it did not establish the actual private draft contents or change resource handling.
- Preserve the open production tab and its existing results during deployment verification.

Release 2026-11-30f was deployed as commit `1d9bbf7`; Pages run `46566203847` succeeded.
The live configuration and dependency module matched the release files.

## Fresh resource reads and Owner dropdown - release 2026-11-30g

Issue reported: 2026-11-30 19:31:24-08:00[America/Los_Angeles].

- Verified that the reported StoryMap's live item data and published resource contained the
  replacement ID, not the retiring ID, at the reported node. The published resource advertised
  an HTTP cache lifetime of 300 seconds.
- Reproduced the stale-reference bug with an isolated browser and real HTTP caching: after the
  fixture server changed the published resource, **Rescan this item** reused the cached old body
  without another resource request and continued reporting the retired ID.
- Make shared ArcGIS reads revalidate the HTTP cache. POST behavior and the in-memory
  dependency-reference cache are unchanged; resource fallback behavior is unchanged.
- With the fix, the same browser scenario revalidated the unchanged cached response, retrieved
  the edited resource after the update, removed the stale reference and reduced the affected
  count to zero. Rescanning did not repeat the organization inventory.
- All 39 regression tests, the ArcGIS module syntax check and whitespace validation passed.
  The existing authenticated-request test now checks HTTP revalidation across read endpoints
  and confirms that write request options remain unchanged.
- Updated the rescan documentation. Validation used an isolated fixture; production results
  were inspected read-only and were not cleared or rescanned.

### Owner dropdown

Change approved: 2026-11-30 19:49:21-08:00[America/Los_Angeles].

- Replace the browser autocomplete field with a standard **Owner** select control containing
  **Whole organization** and the retrieved organization members, sorted by username and
  displaying full names where available. No manual username entry is required.
- Show loading progress and an explicit error with **Retry** when member retrieval fails.
  Add users only after all requested pages succeed, so a failed page does not appear to be a
  complete list. Report the existing 10,000-member lookup limit when reached.
- Verify with an isolated 107-user, two-page fixture: failed second page, successful retry,
  complete sorted options, correct owner-specific and organization-wide queries, and owner
  changes after scanning without automatically scanning or clearing results.
- Verify the picker fits a narrow mobile viewport. Native popup keyboard navigation was not
  verified by browser automation; option-selection and query checks used the select control API.
- All 39 regression tests, the main-module syntax check and whitespace validation passed.
  The pending HTTP-cache fix is retained in this release.

### Release preparation

Deployment requested: 2026-11-30 19:53:52-08:00[America/Los_Angeles].

- Reran all 39 tests and the main, ArcGIS and configuration module syntax checks successfully.
- Include both fixes and their documentation in the release; exclude unrelated local files.
- Temporary browser fixtures and local servers have been cleaned up.
- Deploy from `main` through GitHub Pages and verify the live changed application files against
  the release commit without reloading the user's open results.

Release 2026-11-30g was deployed as commit `d2242b2`; Pages run `46571882554` succeeded.
The live configuration, ArcGIS module, main module and stylesheet matched the release files.

## Repository-owned Pages workflow

Requested: 2026-11-30 19:55:27-08:00[America/Los_Angeles].

- Traced the Node 20 warning to GitHub's generated `dynamic/pages/pages-build-deployment`
  workflow. It was not an application failure; the deployment completed successfully.
- The user approved migrating the Pages publishing source from branch-based publishing to
  GitHub Actions, including committing, pushing and validating the new deployment.
- Add `.github/workflows/pages.yml` using Node 24 checkout, configuration and deployment
  actions, plus the updated Pages artifact uploader. Verified runtime declarations in the
  official action repositories, including the uploader's nested artifact action.
- Retain the existing Docker-based Jekyll builder, `main` trigger, site URL and `github-pages`
  environment. No browser application code or application version changes are included.
- Document the new publishing configuration. Deployment verification must check the workflow
  result and annotations and compare the live app files with the existing release.
- Local YAML parsing and whitespace validation passed; the existing Pages environment permits
  deployment from `main`.
- The CLI account has read-only repository access, so its publishing-source update was rejected.
  The user changed the source using an administrator account; the Pages API then confirmed
  `build_type: workflow`. Git pushes continue to use the repository's existing SSH remote.

## Report triage and scan-control alignment - release 2026-12-01a

Validated: 2026-12-01 12:57:03-08:00[America/Los_Angeles].

- Add report-only item-type filtering, conditional Owner and Sharing filters, and sorting by
  consuming-item count, ArcGIS item views, title or original result arrival order.
- Capture scan scope at the start: Owner appears only for Whole organization scans; Sharing
  appears only for Any sharing. Editing the initial controls afterward does not change the
  report's scope. New scans reset report choices; dependency-cache refreshes retain them.
- The user chose distinct consumers including indirect dependencies, and CSV export of the
  filtered report in its selected order. Used-by ranking checks supplemental ArcGIS records
  for every report item, including hidden and unopened cards, without running layer checks.
  Share deduplicated consumer merging between the report, dependency details and CSV.
- Show unknown view counts and pending dependency counts explicitly. Partial dependency counts
  retain warnings rather than implying a complete zero. Verify `numViews` against the official
  ArcGIS item documentation and a public item response.
- Preserve existing card nodes, expansion state and checks during report changes. Rescanning
  updates owner/view metadata and filtering; resolved cards remain available but are omitted
  from affected counts and CSV. Ignore stale ranking completions after a new scan.
- Top-align only the initial Owner, Sharing and Title controls, with responsive wrapping.
- Update the usage documentation and application version. No commit, push or deployment was
  requested for this change; it remains local.

Validation:

- All 43 tests passed, including four new report regressions for combined scope-aware filters,
  numeric ordering with unknowns, direct/indirect/recorded deduplication and partial counts.
- Syntax checks for the changed modules and whitespace validation passed.
- Isolated browser fixtures verified conditional controls for all four owner/sharing scope
  combinations, pending ranking, combined and empty filters, reset, numeric popularity order,
  preserved cards, hidden-item ranking, supplemental API errors, cache refresh and stale async
  results after a new scan.
- Browser CSV checks verified filtered numeric order and exclusion of resolved items.
  Filtering caused no network reads; individual rescans did not repeat the organization search.
- Desktop control tops all measured 198.0625 CSS pixels. At a 390-pixel viewport, the document
  and report controls remained within the viewport without horizontal overflow.
- Fixture assertions were corrected to account for asynchronous result arrival, scrollbar
  width and the browser's deferred details-toggle event; these were test assumptions, not
  application failures.
- The production page and its running scan were not touched. The existing parent-directory
  Node module-type warning and unrelated local files were left unchanged.

### Deployment request and tracking-onboarding blocker

Deployment requested: 2026-12-01 12:57:52-08:00[America/Los_Angeles].

- The user requested committing and deploying the report-triage changes, then shortened the
  exclusion label to **Not scanned for dependencies:**. The label change was included.
- The user also requested adoption of the work-project tracking template and registry
  onboarding. Required execution of the external onboarding tool and canonical hook tests
  was denied permission. Explicit follow-up approval was unavailable, so the restriction was
  not bypassed. No tracking scaffold or registry entry was written; owner-meaningful status
  values were not invented. That portion remains blocked pending approval and owner values.
- All 43 application tests, changed-module syntax checks and whitespace validation passed
  again before preparing this release. The existing application structure and Pages workflow
  were preserved. Unrelated local files were excluded.
