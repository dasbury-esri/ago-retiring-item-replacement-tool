---
agent: agent
description: Scaffold or update STATUS.md using its declared schema; new projects use v2.
---

Create or update the `STATUS.md` at the repo root so it conforms to the
project-tracking conventions in `.github/copilot-instructions.md`
(new projects use `schema_version: 2`; existing files use their declared version).

Rules:

- Frontmatter fields and their allowed values are defined in
  `schema/status-vN.yaml` for the declared version. Use them exactly; do not invent fields.
- `domain` is `work`. Use `schema_version: 2` for a new project; preserve an
  existing version unless the owner approves migration. Never downgrade v2.
- Under v2, `next_action` is limited to 400 characters. Do not truncate or
  rewrite an owner's value merely to make validation pass; obtain their decision.
- Set `updated` to today's date.
- You MAY set `id` (only if empty — it is immutable once set), `name`,
  `confidential` (default `false`), and anything under `extra` (e.g. `role`,
  `phase`).
- You MUST NOT fabricate the owner-meaningful fields `state`, `health`,
  `priority`, `next_action`. If they are unset, leave the `[OWNER: ...]`
  placeholder for the owner to fill.
- After the frontmatter, keep the `## Current state`, `## Done`, and `## Next`
  sections. Rewrite `## Current state` so it describes the project **as it is
  now** — it replaces the prose, it is not a changelog entry.

If you are unsure of a value, leave the `[OWNER: ...]` placeholder rather than
guessing. Then show me the diff.
