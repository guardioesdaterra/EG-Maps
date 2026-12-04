#!/usr/bin/env python3
"""Re-apply the current priority rubric (grants.py compute_priority_score,
v2.13: money 7/100, EG context 20) to EVERY row in public.grants.

Why: the scraper only rescores rows it scrapes in a given run. Rows that a
run did not touch (other sources, rolling calls that dropped out of a feed,
manual inserts) keep stale scores from older rubrics. This step runs in CI
(after the grants upsert) so the whole table is on one rubric.

Writes ONLY priority_score and relevance, and only when the value changes.
Never inserts or deletes. Hidden rows are skipped.

Usage:
  rescore_grants_db.py                  # dry-run against the DB (no writes)
  rescore_grants_db.py --apply          # PATCH changed rows
  rescore_grants_db.py --from-json F    # offline: rescore an export file
Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (DB modes only).
"""
import json
import os
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import grants as G  # noqa: E402

COLS = ("id,title,funder,description,categories,country,deadline,amount_max,"
        "amount_min,currency,status,relevance,priority_score,source,grant_link,"
        "highlights,manual_inserted")


def _txt(v) -> str:
    return "" if v is None else str(v)


def rescore_row(r: dict) -> tuple:
    return G.rescore_grant_row(r)


def _req(url, key, method="GET", body=None, extra=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    h.update(extra or {})
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h, method=method), timeout=60) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else None


def fetch_all(base, key):
    rows, start = [], 0
    while True:
        q = f"{base}/rest/v1/grants?select={COLS}&order=id.asc"
        page = _req(q, key, extra={"Range-Unit": "items", "Range": f"{start}-{start + 999}"})
        rows.extend(page or [])
        if not page or len(page) < 1000:
            return rows
        start += 1000


def main(argv) -> int:
    apply_ = "--apply" in argv
    if "--from-json" in argv:
        rows = json.load(open(argv[argv.index("--from-json") + 1]))
        rows = rows.get("grants", rows)
        for r in rows:
            r.setdefault("id", r.get("source_id") or r.get("id"))
        base = key = None
    else:
        base, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not base or not key:
            print("rescore: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing", file=sys.stderr)
            return 1
        rows = fetch_all(base, key)
    changed, skipped, errors, deltas = [], 0, [], []
    for r in rows:
        if _txt(r.get("status")).lower() == "hidden":
            skipped += 1
            continue
        pr, rel = rescore_row(r)
        old_pr, old_rel = r.get("priority_score"), r.get("relevance")
        if old_pr != pr or old_rel != rel:
            changed.append((r.get("id"), pr, rel))
            deltas.append((pr - (old_pr or 0), _txt(r.get("title"))[:60], old_pr, pr))
    print(f"rescore: {len(rows)} rows read, {skipped} hidden skipped, {len(changed)} need a new score")
    deltas.sort(key=lambda d: -abs(d[0]))
    for d, t, o, n in deltas[:8]:
        print(f"  {o} -> {n}  {t}")
    if apply_ and base:
        ok = 0
        for gid, pr, rel in changed:
            try:
                _req(f"{base}/rest/v1/grants?id=eq.{urllib.parse.quote(str(gid))}", key, "PATCH",
                     {"priority_score": pr, "relevance": rel}, {"Prefer": "return=minimal"})
                ok += 1
            except Exception as e:  # noqa: BLE001
                errors.append(f"{gid}: {e}")
        print(f"rescore: applied {ok}/{len(changed)} updates, {len(errors)} errors")
        for e in errors[:10]:
            print("  •", e)
        return 2 if errors else 0
    print("rescore: dry-run, no writes" if base else "rescore: offline mode, no DB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
