---
schema_version: 2
id: ago-retiring-item-replacement-tool
name: Retiring item replacement tool
domain: work
confidential: false
state: active
health: green
priority: 0
next_action: Validate the deployed report triage controls against a completed organization scan.
updated: 2026-12-01
extra:
  phase: Operational maintenance and backup identification
---

# Retiring item replacement tool

Find and replace retiring Esri content used by ArcGIS Online items.
See [README.md](README.md) for the repository map and [docs/USAGE.md](docs/USAGE.md)
for application behavior.

## Current state

The public static application uses the repository-owned GitHub Pages workflow.
Report triage supports item-type filtering, conditional owner and sharing filters,
dependency and view-count sorting, and CSV export of the selected report.
Local changes revise the report-help wording and name backups with the item title,
item ID and whole-second UTC timestamp. Restore checks recognize both new and older
ID-first filenames. Publication remains intentionally deferred at the owner's request.
Counting, filtering, sorting and backup contents are unchanged. The three focused
backup tests passed, including filename safety and legacy restore recognition.
StoryMap reports consolidate a node's matching data and linked resources across
saved copies while retaining every source location. Separate nodes, unlinked
resources and draft-only leftovers remain visible.

Publisher descriptions and safe links supplement the retirement table, including
non-item replacement guidance. External guide pages are not automatic layer-swap
targets. CSV rows follow logical references and preserve storage evidence and
publisher guidance. Release `2026-12-01b` is deployed; all 14 live application
assets matched the implementation commit and the workflow reported no annotations.
All 50 application tests passed. Isolated browser checks covered the six-location
example, filtered CSV, draft-only and clean rescans, mobile layout and safe
description rendering. The user's production scan was not changed.

The repository follows the work-project tracking layout and is onboarded in the
work registry. The version-aware validator and installed commit hook remain in
place. No tracking-pipeline synchronization has been performed.
See [docs/USAGE.md](docs/USAGE.md) for application behavior.

## Done

- [x] Deploy report triage, alignment and dependency-label improvements.
- [x] Preserve the static application layout and existing usage documentation.
- [x] Add the version-aware tracking template and validation bundle.
- [x] Validate the status file and install the verified template hook.
- [x] Onboard the project with the owner's green health and priority 0.
- [x] Consolidate StoryMap references while preserving saved-location evidence.
- [x] Surface publisher guidance without treating external pages as layer replacements.

## Next

- [ ] Validate the deployed report triage controls against a completed organization scan.

See [session-logs/](session-logs/) for session outcomes.
