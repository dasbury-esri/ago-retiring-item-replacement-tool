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
  phase: Operational maintenance and report triage
---

# Retiring item replacement tool

Find and replace retiring Esri content used by ArcGIS Online items.
See [README.md](README.md) for the repository map and [docs/USAGE.md](docs/USAGE.md)
for application behavior.

## Current state

The public static application is deployed through the repository-owned GitHub Pages
workflow. Report triage supports item-type filtering, conditional owner and sharing
filters, dependency and view-count sorting, and CSV export of the selected report.
The dependency exclusion label reads "Not scanned for dependencies:".

The repository follows the work-project tracking layout without moving the
browser entry points or changing the deployment workflow. The complete generic
validator bundle is present and its executable commit hook is installed.
Application documentation is preserved in
[docs/USAGE.md](docs/USAGE.md), and earlier session history is preserved in
[session-logs/legacy-session-log.md](session-logs/legacy-session-log.md).
Status validation, the template's 67 hook tests and all 43 application tests passed.

The project is onboarded in the work registry. The canonical project-specific
dry run and enrollment checks passed after the owner changed the runtime
permission setting. No tracking-pipeline synchronization has been performed.

## Done

- [x] Deploy report triage, alignment and dependency-label improvements.
- [x] Preserve the static application layout and existing usage documentation.
- [x] Add the version-aware tracking template and validation bundle.
- [x] Validate the status file and install the verified template hook.
- [x] Onboard the project with the owner's green health and priority 0.

## Next

- [ ] Validate the deployed report triage controls against a completed organization scan.

See [session-logs/](session-logs/) for session outcomes.
