# Retiring item replacement tool - usage

A static browser app. No backend, no build step, no dependencies.

1. **Lookup** — reads Esri's public "Items Retiring in December 2026" table and resolves each
   retiring item (and its listed replacement) to a service URL. The "new version of this item"
   link in the retiring item's description is preferred over the table's replacement column when they differ or the table has none; the
   table's is used only when the description's item cannot be read and the table's can. The
   result says which source was used.
2. **Scan** — after ArcGIS sign-in, searches the signed-in user's items (the whole organization
   for an administrator) and reads each one for retiring item IDs and service URLs.
   Filters: owner (administrators), sharing level, item type, title/tag text.
   When affected items are found, a second, independent pass searches the entire organization's
   accessible, supported items to discover consumers, regardless of those filters.
3. **Fix** — for layers in a Web Map, Web Scene or Group Layer whose replacement is the same
   service type with a compatible schema, offers a swap of item ID and service URL, with an
   optional layer rename. Everything else is reported with its location and the listed replacement.

For administrators, **Owner** is a dropdown of organization users, sorted by username and showing
full names when available. Choose **Whole organization** or a user; typing a username is not
required. Selecting a different owner keeps the current results until **Scan** is clicked.
The list shows its loading status and offers **Retry** if members cannot be retrieved, rather
than silently displaying an incomplete list. The existing member lookup lists up to 10,000
users and reports when that limit is reached.

A replacement can itself be deprecated and link to a newer version. The tool says so, and where
a newer version exists it offers a choice between the next version and the latest; each choice
gets its own schema check.

For a few retiring items neither source gives a replacement but a current item on the same
service exists (the 15 "Sentinel-2 Imagery" renderings, now covered by Sentinel-2 Views). Those
suggestions live in `config.js` and are labelled in the results as the tool's own, not Esri's.

When a replacement item points at the same service as the retiring one, the service is not going
away: layers on it are flagged only if they name the retiring item by ID, and a swap changes the
item ID alone. Because a layer takes settings it does not set itself from the item it was added
from, such a swap also writes the old item's rendering rule into the layer so it draws as before.

## Sign-in lifetime

Sign-in stays in this tab's `sessionStorage`, not persistent browser storage. The app keeps the
OAuth refresh token and renews access tokens within a minute of expiration, before authenticated
requests and when you return to the tab. Concurrent requests share one renewal. Renewing does not
reload the page or clear scan results, filters, or in-memory backups.

The app uses ArcGIS's default refresh-token lifetime (normally two weeks, subject to organization
policy), rather than requesting a two-hour lifetime. If renewal fails, the error is shown and
results stay available to export. An expired or revoked refresh token still requires signing in
again. Sessions created before this change need one new sign-in to obtain a refresh token.
Closing the tab still ends its stored session, and reloading still clears in-memory scan results.

## Where references are looked for

The scanner does not need to know each item type's storage format in advance. For every item it
checks the item URL, then downloads the item data and looks at what it actually is:

| The item data is | What happens |
| --- | --- |
| JSON or other text (web maps, scenes, apps, dashboards, notebooks, most types) | read in full |
| a zip file (Survey123 forms, 360 VR experiences, KMZ) | text files inside are read |
| a 7z archive or other binary | listed as not read |
| larger than 100 MB | not read; listed as not read |

StoryMap, Web Experience, Web Experience Template and QuickCapture Project items also have their
JSON resources read (drafts and saved versions, up to 200 files).

The type picker lists only the item types that exist in the content being scanned, grouped by
kind, with counts. Groups start collapsed, with all offered item types selected.
`types.js` holds the grouping and the types left out of a scan: data files and
packages that carry their own data (CSV, shapefile, tile packages, PDF, Office files and so on),
and formats a browser cannot open (service definitions, map, layer and project packages,
CityEngine web scenes). A type the file does not mention is still offered, under "Other types".

A retirement notice that links "a similar item" instead of a new version means there is no
one-to-one replacement. The tool shows that link as information and does not offer a swap to it.

Items that could not be read are listed after a scan; they are not confirmed clean.

### StoryMap references and saved copies

StoryMap cards count logical references by node and retiring item, not by the number of
saved copies. A node's matching data and explicitly linked resources are grouped across
item data, draft JSON and published JSON. Expand **storage locations** to see every
source document and path. Different nodes stay separate, including when they share a
resource. Unlinked resources remain visible as saved-resource references; unknown
structures and ambiguous service matches are not silently resolved or discarded.

Edit the indicated node in the StoryMap editor, republish, then rescan. A remaining
reference in an older draft or unlinked resource still counts; republishing alone is
not proof that every saved copy is clean. Grouping does not change dependency discovery
or the tool's Web Map, Web Scene and Group Layer swap behavior.

### Publisher replacement guidance

**No replacement item** describes Esri's table, not necessarily the absence of other
official guidance. The report also shows the retiring item's publisher description
and its HTTP(S) links. Retirement/replacement paragraphs are quoted up front when
recognized; **Full publisher description** retains the context and alternative wording.
Links are publisher guidance, not automatically classified as one-to-one replacements.

For example, the Housing Affordability tutorial's description points to the
[ArcGIS Data resources page](https://www.esri.com/en-us/arcgis/products/arcgis-data/resources)
for its replacement data guides even though the table lists no replacement ArcGIS item.
That landing page is not a layer-swap target or a compatibility guarantee.

This uses metadata already fetched for the lookup, without additional scan requests
or an external semantic-analysis service. Descriptions are rebuilt as text and safe
links; scripts, embedded content and publisher styling are not inserted into the app.

## What the schema check decides

The retiring and replacement services are compared layer by layer (the ObjectID field is ignored;
extra fields in the replacement are fine).

- **Not offered:** a layer ID is missing, the geometry type differs, or for image services the
  pixel type, band count or data type differs, or one is tiled and the other dynamic. Each
  reason is given in plain words first, then the property and its two values. "Data type" is
  what the publisher declared; "generic" is a catch-all, so a thematic-to-generic difference
  means the tool cannot tell whether the values mean the same thing, not that they do not.
- **Offered with a note:** a field is missing or has a different type, but the layer's own
  settings do not use it.
- **Offered with a warning:** a field the layer uses has a different type.
- **Offered once you decide:** a field the layer uses is missing. Choose a field to use instead,
  or choose to leave the old name in place. A field with the same alias and type is preselected.
  "Compare values" shows the five most common values of the old field and the chosen one.

`fields.js` lists exactly where a field name is recognised in a layer's settings (renderer and
other `…field…` keys, `{NAME}` in pop-up text, `$feature.NAME` in Arcade, `[NAME]` in label
expressions, and the bare word in `definitionExpression`). Field values are compared only when you
ask; drawing is never compared: open the item after a swap and look at it.

## Items that use an affected item

A web map can be used by a story, dashboard or other app, and that app can filter or style the
map's layers itself. There are two independent scopes:

- **Retirement scan:** the selected owner, sharing, title/tag and item-type filters.
- **Dependencies:** a separate organization-wide search, without any of those filters. It reads all
  accessible, supported item types, including intermediate maps and apps and StoryMap draft
  resources. Successful retirement-scan reads are reused only when the item revision matches.

The second pass starts automatically after the retirement scan if affected items were found.
It does not add other owners' items to the retirement results. Each affected item lists its
consumers with title/link, type, owner, **sharing status** (Public, Organization, Groups only,
Private, or Sharing unknown), and a direct or indirect reference path. Traversal follows the
shortest item-ID path and detects cycles; it has no three-step cutoff.

Progress appears once, alongside the affected-item count and **Export CSV**. During the dependency
scan, the estimated time remaining is calculated from the supported-item count and observed
processing rate, in seconds or minutes. It says "calculating" until there is enough progress to
estimate, and explains when the count request fails. The estimate is approximate, particularly
when cached and uncached items have different processing times.

**Stop** also stops the organization
pass; already discovered consumers remain visible. Missing permissions, unreadable items,
unsupported formats and the existing size/resource limits still apply. The UI lists unsupported
types and incomplete reads in collapsed sections, explains common HTTP read errors, and never
treats a stopped or failed pass as a clean search. A scan that reaches the end but cannot read
some items is labeled **finished with unread content**, with the affected items and reasons in
the summary dropdown. An unrelated unread item no longer adds a generic incomplete-check
warning to every empty dependency result; those results say **No dependencies were found for
this item.** Item-specific ArcGIS dependency API errors remain visible beneath that item's
result. Pending, stopped and failed searches retain distinct messages rather than claiming
no dependencies were found.

### Dependency cache

Successful dependency reads are cached **in memory in the current tab**, scoped to the signed-in
account and organization. No dependency content is written to browser storage. Each pass still
queries the organization inventory and uses current titles, owners and sharing status. It reuses
the referenced item IDs only when the item's modification timestamp, type and URL match; new,
changed, failed and timestamp-less items are read again. Items no longer in a completed inventory
are removed from the cache. Stopped/failed inventories never turn cached items into confirmed
current dependencies: only items returned by the new search are displayed.

**Clear dependency cache** clears the cached dependency reads and immediately rereads organization content without clearing the
retirement results or changing their filters. Use it if a draft/resource was changed without an
updated item modification timestamp. A normal **Scan** benefits from the cache while refreshing
the retirement results. Reloading, closing the tab or signing out ends the in-memory cache.
The completed dependency status reports how many items were reused.

ArcGIS-recorded dependencies supplement the content matches when an item is opened, exported,
or ranked using a **Used by** sort.
Those parents are restricted to the same organization and also show sharing status. Failures to
read the dependency API or parent metadata are displayed explicitly. A response reaching the
supplemental API's requested 100-item limit is flagged as potentially incomplete.

When a swap involves a missing or retyped field, the text of each of those items is searched for
the field name and the items that mention it are listed. They are never changed by a swap.

An organization search can only see items accessible to the signed-in account; even an
administrator's search is not a search of other organizations or external websites. A matching
item ID may be in an active map configuration, a draft, or an attribution hyperlink. The scanner
does not determine whether that reference is currently displayed to readers. References
containing only a service URL rather than the affected item's ID may
not be associated with that item.

## Rescanning one item

Each listed item has "Rescan this item". It reads that item again — details, data and resources —
and redraws its entry, so changes made outside this tool show without a full scan. ArcGIS reads
revalidate the browser's HTTP cache, including published and draft resource files: a response
still within its cache lifetime is not silently reused without checking the server. This is
separate from the tab's dependency-reference cache, which still reuses unchanged items.
An item with
nothing left to fix stays listed as "no references left" and drops out of the count and the CSV.
An item the scan did not list cannot be rescanned this way; run a scan filtered to it instead.
Rescanning one item does not repeat the organization inventory; run **Scan** again or use
**Clear dependency cache** to refresh organization-wide consumer discovery.

## Report triage

The report has its own filters and sorting; changing them does not run another scan:

- **Item type** filters the items already found.
- **Owner** appears only when the retirement scan started with **Whole organization**.
- **Sharing** appears only when the retirement scan started with sharing set to **Any**.
  Changing the initial scan controls afterward does not change these report options.
- **Used by** sorts by the number of distinct consuming items, including indirect consumers.
  It waits for the organization scan and checks supplemental ArcGIS dependency records for
  every report item, not just opened or currently visible cards. Duplicate consumers count once.
  Pending counts are not treated as zero. **At least** marks counts with pending checks or
  unread content; scan and item details retain the reasons.
- **Views** sorts numerically by ArcGIS's item `numViews` metadata, not unique visitors or
  recent activity. Missing counts say **Views unknown** and sort last in both directions.
  See the [ArcGIS item documentation](https://developers.arcgis.com/rest/users-groups-and-items/item/).
- **Title** sorts alphabetically. **Scan order** preserves the order results arrived.
  **Reset report filters** clears all report filters and restores scan order.

The report shows how many items match. Filtering and sorting retain existing cards, expansion
state, checks and in-memory backups. Rescanning an item updates its metadata and place in the
report. Clearing the dependency cache retains report filters and recomputes dependency ranking.

## CSV export

"Export CSV" exports the affected items matching the report filters, in the selected sort order.
It captures those selections when clicked; subsequent control changes do not change that export.
It first runs the checks for matching items not yet opened, a few at a time, so
each row has a real status; the button shows progress. The file is named with the date and time
in UTC, for example `2026-11-15T0019Z_ago-retiring-item-references.csv`. One row per reference.
StoryMap rows use the same logical references as the cards. `story_node` identifies the
node, and `storage_locations` contains JSON with every matching document and path.
`source_document` and `source_location` retain a representative location.
`publisher_guidance` contains the publisher description as text, with its safe link URLs.
`layer_settings` lists what a layer sets itself (rendering rule, mosaic rule, band selection,
renderer, filter, pop-up) or `none`; it is blank where the reference is not a layer this tool
could change. A "Not compatible" row with `none` is a layer with nothing of its own to carry over.
Export waits for the organization pass to finish or stop. `used_by` contains the discovered
consumer IDs, `used_by_details` contains JSON with their titles, types, owners, sharing and paths,
and `used_by_coverage` records the scope and incomplete-lookup warnings.

## Which layer of the replacement service

Layer numbers do not carry over between services (layer 9 of one can be layer 1 of another), so
a swap of one layer finds its counterpart by name: the layer with the same number and name, else
the only layer with the same name, else the only layer there is. Where the replacement service
has several layers a "Layer in the replacement service" list shows them, with the match
preselected; where nothing matches, nothing is offered until you choose. A replacement layer
whose name differs from the retiring one carries a warning to confirm it is the same layer.

## Several listed replacements

Where Esri's table lists more than one replacement for an item (one layer split into several),
the layer shows a "Replace with" list of them. The one you pick gets the usual checks and the
layer becomes that item only; add the others to the map by hand if you need them.

## Choosing your own replacement

Each layer has "Use a different replacement item". Paste an item ID or item page address; the
item gets the same checks as a listed replacement and is labelled as your choice, not Esri's.
This is the only way to swap a layer whose retiring item has no replacement listed.

## What a swap does

Re-reads the item and stops if it changed since it was last read (rescan it to carry on); the first time an item is changed,
downloads its current data as a backup file and keeps a copy in memory; changes only `url`,
`itemId`, (if ticked) `title` and (if you mapped a field) the settings that name that field, on
that one layer; saves; reads the item back and confirms the new values. "Apply all swaps that are
ready" does the same for every ready layer of an item in one save.

Backup filenames contain the item title, item ID and a UTC timestamp without fractional
seconds, for example
`Library Access Map - Small Scale_9657bb8ea8aa471b9793ad49814eb7cf_before-2026-12-01T22-54-17Z.json`.
Copies downloaded before a restore use `before-restore` instead of `before`.
Filename-unsafe title characters are replaced with hyphens; very long titles are shortened
so the ID and timestamp remain intact.

**Undo.** "Undo: restore the backup" writes the in-memory backup back, returning the item to how
it was before the first swap in this page session. After a reload, "Restore from a backup file…"
does the same from the downloaded file. Both replace the whole item data, so later changes made
elsewhere are lost; a copy of anything the tool does not already hold is downloaded first.
The filename check recognizes both title-first backups and older ID-first backups, even
after the item is renamed. It warns about unrecognized or mismatched filenames; the name
is only an identification aid, not proof of the backup's contents.

## Limits

- A service URL shared by several retiring items is matched as "one of N" unless the layer also
  carries a retiring item ID.
- Numbered hosts are matched exactly (`demographics5` is not treated as `demographics1`).
- After any swap, settings the layer never set itself (pop-ups, styling) come from the new item.
- Layers that change service type (for example MapServer to FeatureServer) are reported, not swapped.

## Run and test

Run these commands from the repository root and serve that folder from any static host.
The page's own address must be registered as a redirect
URL on the OAuth credentials whose client ID is in `config.js`.

```sh
python3 -m http.server 8010   # then open http://localhost:8010/ (not 127.0.0.1)
node --test test/*.mjs
```

## GitHub Pages deployment

[The Pages workflow](../.github/workflows/pages.yml) deploys pushes to `main` and can also be run
manually from GitHub Actions. The repository's **Settings > Pages > Source** must be
**GitHub Actions**, not branch-based publishing.

The workflow retains GitHub's Jekyll builder so existing static assets and generated Markdown
pages keep the same publishing behavior. Checkout, Pages configuration and deployment use
Node 24 actions; the Pages artifact uploader also uses a Node 24 artifact action internally.
This replaces GitHub's generated branch-publishing workflow, whose older artifact action
produced the Node 20 deprecation warning. The browser app does not require Node at runtime.

Deployment uses the existing `github-pages` environment and requires only repository-content
read access, Pages write access and an OIDC deployment token. Deployments are serialized without
cancelling an in-progress deployment.
