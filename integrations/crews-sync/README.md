# Crews sync (Google Sheet <-> Supabase)

Status: code only. Nothing here is deployed and nothing writes to the live database until the owner approves the dry-run report.

## Pieces

| File | Where it runs | What it does |
|---|---|---|
| `apps-script/SheetInspector.gs` | Apps Script in the master spreadsheet | Lists every tab, the real data range, header row, every cell with display value, formula, note and hyperlinks (including rich text link runs). Read-only. |
| `apps-script/CrewsSync.gs` | same project | Reads all crew tabs, calls the edge function. Menu "EG Crews": inspect, dry run, apply. |
| `edge-function/index.ts` (deploy as `supabase/functions/crews-sync/`) | Supabase edge function (one) | Methods: `ping`, `reconcile`, `upsert`, `pull`, `geocode_probe`, `set_fields`. |
| `migrations/20261205000000_crews_sync.sql` | Postgres, via CI | Stable key column, private table, audit log, public view. |

## Secrets (never in the sheet, the code or chat)

Apps Script, Project Settings > Script properties: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CREWS_SYNC_SECRET`.
Edge function secrets: `CREWS_SYNC_SECRET` (same random value). `SUPABASE_SERVICE_ROLE_KEY` is injected by Supabase inside the function and is never given to Apps Script.
Calls carry the anon key (gateway) plus `x-sync-secret` (authorizes writes, compared in constant time).

## How "0 duplicated, 0 missing" is enforced

1. Every crew row in every tab gets a permanent `eg_uid` (uuid) in a machine column. DB column `sheet_uid` has a unique index. Row numbers and names are not identity.
2. `reconcile` matches in this order: `sheet_uid`, then name + country (empty country on one side is a wildcard), then legacy source row. If more than one DB row fits, the crew is listed as ambiguous and is NOT written.
3. The report lists: rows to insert (missing in DB), DB rows with no sheet row (missing in sheet), ambiguous matches, duplicate keys in the sheet, duplicate keys in the DB, and DB rows that are really section headers or totals ("USA", "Total"). `zero_dup_zero_missing` is true only when all of them are zero.
4. Nothing is ever deleted. Duplicates and header rows are reported for a human decision.
5. Section header rows in the sheet (a country name alone on a row) set the country for the rows below and are not crews.

Self-test against the current DB snapshot (246 rows): 65 rows are section headers or totals, 10 duplicate groups remain among the real 181 (Madagascar x3, Cameroon x4, Kenya, Tanzania, Togo, Benin, DR Congo, Uzbekistan, Burkina Faso and others), because the English and French tabs list the same crew twice.

## Two-way sync, who owns what

- Sheet owns: crew_name, country, region, state_province, city, town, status, sensitive fields, and lat/lng when a person types them (then `geo_source = sheet`).
- DB owns: `db_id`, `geo_source`, `sync_status`, coordinates found by `geocode_probe` (written back into the `lat`/`lng` machine columns unless a person typed them).
- `exposure` is never changed by the sheet. New crews start as `internal`.
- Several tabs: all tabs with a recognizable crew name column are read. Skipped tabs are listed in the log tab `_sync_log`. Header names are matched by aliases (English, Portuguese, French), see `ALIASES` in `CrewsSync.gs`.

## Data levels and RLS

- Public (map, grants map crew details): only through view `eg_crews_public`, columns: id, crew_name, country, region, state_province, city, town, status, latitude, longitude, geo_source, only rows with `exposure = 'public'` and coordinates. Current data has every row `internal`, so the public view is empty until rows are marked public by the owner.
- Sensitive (phone, email, member list): table `eg_crew_private`, RLS on, no policies, so only the service role (this function) reads or writes it. Add a manager read policy only with the project's own manager helper.
- Audit: `eg_crews_sync_log`, same lockdown.
- The migration stops with an error if the assumed columns of `eg_intern_crews` are missing, so run it first through a CI dry run.

## Rollout (each step needs the owner's OK)

1. Merge this PR (no runtime effect).
2. CI: apply the migration (additive), deploy the function, set `CREWS_SYNC_SECRET`.
3. In the sheet: paste both `.gs` files, set the script properties, run "Inspect all tabs", then "Sync: dry run". Read the diff.
4. Decide duplicates and header rows. Then "Sync: apply".
5. Optional: `probePlaces()` for crews without coordinates (Nominatim, 1 request per second, up to 40 per run, writes only with `write=true`).

## Limits, honestly

- Not run against the real spreadsheet or the live database: I have no access to the sheet, and DB writes go through CI only. Matching logic was tested against a snapshot of the DB, not against the sheet.
- Column names of the live `eg_intern_crews` beyond the 13 listed in the migration are not assumed.
- Nominatim gives place-level coordinates (city centre), not street addresses.
