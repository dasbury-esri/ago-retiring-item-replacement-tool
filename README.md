# Retiring item replacement tool

A static browser app for finding references to Esri items retiring in December 2026,
triaging affected ArcGIS Online content, and applying compatible layer replacements.
The browser app has no backend, build step, or runtime dependencies.

[Open the app](https://dasbury-esri.github.io/ago-retiring-item-replacement-tool/)
or read the [usage, limitations, local testing and deployment guide](docs/USAGE.md).

## Repository map

| Path | Role |
| --- | --- |
| [STATUS.md](STATUS.md) | Current project state and next action |
| [index.html](index.html), [main.js](main.js), [style.css](style.css) | Static application entry points |
| [config.js](config.js) | Public OAuth client ID, retirement lookup and app version |
| [test/](test/) | Application regression tests |
| [docs/USAGE.md](docs/USAGE.md) | User guide and application operations |
| [docs/decisions/](docs/decisions/) | Local architecture decisions |
| [docs/resources/](docs/resources/) | Reference material |
| [session-logs/](session-logs/) | Numbered session records and preserved legacy history |
| [AGENTS.md](AGENTS.md) | Stable agent rules |
| [.github/copilot-instructions.md](.github/copilot-instructions.md) | Tracking contract and work-domain boundaries |
| [.github/prompts/](.github/prompts/) | Status-update and session-log prompts |
| [scripts/](scripts/) | Self-contained status validator and hook installation |
| [schema/](schema/) | Released status contracts |
| [.github/workflows/pages.yml](.github/workflows/pages.yml) | GitHub Pages deployment |

## Conventions

This repository follows the work-project tracking template.
[CONVENTIONS.md](CONVENTIONS.md) defines document roles and portable paths.
Current state belongs in [STATUS.md](STATUS.md), not in this README.

## Developer setup

Install the status-validation hook once per clone:

```sh
scripts/install-hooks.sh
```

If the hook cannot find Python with PyYAML, follow the
[validator setup instructions](scripts/README.md). Python tooling validates
tracking files only; it is not a browser-app dependency.

Run application tests from the repository root:

```sh
node --test test/*.mjs
```
