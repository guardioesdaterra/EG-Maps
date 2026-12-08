#!/usr/bin/env python3
"""Translation review worker for EG-Maps (read-only analysis, stdlib only).

Why: all species texts (4615 x 16 languages) and UI strings are AI-generated
and never human-reviewed. This script flags suspect translations using
context, without changing any file.
What: loads species records and locale JSON, runs deterministic checks
(coverage, placeholders, script, untranslated text, scientific name kept,
glossary terms, template consistency across species, source-text context)
and writes report.json / report.md.
Connects to: fix.py (applies glossary-backed fixes to a branch), the
workflow .github/workflows/translation-review.yml, glossary.json.
"""
import glob, json, os, re, sys, collections, statistics

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
HERE = os.path.dirname(os.path.abspath(__file__))
LANGS = ['es','pt','fr','ja','zh','ar','hi','nl','de','it','ko','pl','ru','sv','tr']
SCRIPT = {'ja': r'[\u3040-\u30ff\u4e00-\u9fff]', 'zh': r'[\u4e00-\u9fff]', 'ar': r'[\u0600-\u06ff]',
          'hi': r'[\u0900-\u097f]', 'ko': r'[\uac00-\ud7af]', 'ru': r'[\u0400-\u04ff]'}
FIELDS = ['description', 'endangerment', 'ecosystemNeeds', 'actions', 'region']
PH = re.compile(r'\{\{?\s*[\w.]+\s*\}?\}|%[sd]|\$\{[^}]+\}|<[^>]+>')

def load_species():
    seen, out = set(), []
    for f in sorted(glob.glob(os.path.join(ROOT, 'public/data/species/regions/*.json'))):
        if f.endswith('manifest.json'): continue
        d = json.load(open(f, encoding='utf-8'))
        for r in (d if isinstance(d, list) else []):
            if isinstance(r, dict) and r.get('id') and r['id'] not in seen and 'content' in r:
                seen.add(r['id']); out.append(r)
    return out

def skeleton(text, rec, lang):
    """Replace names with placeholders so equal templates compare equal."""
    t = text
    for k in (rec['scientificName'], rec['commonName']):
        if k: t = t.replace(k, '<N>')
    return t

def flat(d, p=''):
    for k, v in d.items():
        if isinstance(v, dict): yield from flat(v, p + k + '.')
        elif isinstance(v, str): yield p + k, v

def main():
    sp = load_species()
    flags = []
    def flag(kind, sev, where, lang, detail, extra=None):
        flags.append({'kind': kind, 'severity': sev, 'where': where, 'lang': lang, 'detail': detail, **(extra or {})})
    # ---- species
    ratio = collections.defaultdict(list)
    for r in sp:
        en = r['content'].get('en', {})
        for l in LANGS:
            c = r['content'].get(l)
            if not c: flag('missing-lang', 'high', r['id'], l, 'no content'); continue
            for f in FIELDS:
                s, e = c.get(f, ''), en.get(f, '')
                if not s.strip(): flag('empty', 'high', r['id'], l, f); continue
                if l in SCRIPT and not re.search(SCRIPT[l], s) and f != 'region':
                    flag('wrong-script', 'high', r['id'], l, f)
                if s.strip() == e.strip() and len(e) > 25:
                    flag('untranslated', 'high', r['id'], l, f)
                if f == 'description' and r['scientificName'] and r['scientificName'] in e and r['scientificName'] not in s:
                    flag('sci-name-altered', 'high', r['id'], l, 'scientific name missing in description')
                if e: ratio[(l, f)].append((len(s) / len(e), r['id']))
                if re.search(r'\bundefined\b|\bnull\b|\[object|TODO|\{\{', s): flag('artifact', 'high', r['id'], l, f)
    for (l, f), v in ratio.items():
        med = statistics.median(x for x, _ in v)
        for x, i in v:
            if x > med * 2.2 or x < med / 2.2: flag('length-outlier', 'low', i, l, f, {'ratio': round(x / med, 2)})
    # template consistency: group by english skeleton, majority translation wins
    glossary = {}
    for l in LANGS:
        for f in ['description', 'endangerment', 'ecosystemNeeds', 'actions']:
            groups = collections.defaultdict(collections.Counter)
            members = collections.defaultdict(list)
            for r in sp:
                c = r['content'].get(l); en = r['content'].get('en', {})
                if not c or f not in c: continue
                reg = en.get('region', ''); reg_l = c.get('region', '')
                ske = skeleton(en[f], r, 'en')
                key = (f, ske)
                tr = skeleton(c[f], r, l)
                groups[key][tr] += 1; members[(key, tr)].append(r['id'])
            for key, cnt in groups.items():
                total = sum(cnt.values())
                if total < 5 or len(cnt) == 1: continue
                top, n = cnt.most_common(1)[0]
                if n / total < 0.9: continue
                for tr, k in cnt.items():
                    if tr == top: continue
                    for i in members[(key, tr)]:
                        flag('template-variant', 'low', i, l, key[0], {'majority': top[:200], 'actual': tr[:200], 'support': f'{n}/{total}'})
    # context check on SOURCE text (en): marine/ecosystem vs wording
    for r in sp:
        e = r['content'].get('en', {})
        txt = ' '.join(e.get(f, '') for f in FIELDS).lower()
        if re.search(r'inhabiting marine|marine ecosystems', e.get('description','').lower()) and re.search(r'reforestation|forest', e.get('actions', '').lower()):
            flag('source-context', 'medium', r['id'], 'en', 'marine species but action text mentions forests/reforestation; fix the English source, then retranslate')
    # ---- UI locales
    gl = json.load(open(os.path.join(HERE, 'glossary.json'), encoding='utf-8'))
    allow_verbatim = set(gl.get('allow_verbatim_keys', []))
    base = json.load(open(os.path.join(ROOT, 'locales/en.json'), encoding='utf-8'))
    bf = dict(flat(base))
    for l in LANGS:
        p = os.path.join(ROOT, 'locales', l + '.json')
        if not os.path.exists(p): flag('missing-locale', 'high', 'locales', l, 'file'); continue
        lf = dict(flat(json.load(open(p, encoding='utf-8'))))
        for k in bf:
            if k not in lf: flag('ui-missing-key', 'high', 'ui:' + k, l, 'key absent'); continue
            s, e = lf[k], bf[k]
            if sorted(PH.findall(s)) != sorted(PH.findall(e)): flag('ui-placeholder', 'high', 'ui:' + k, l, 'placeholders differ', {'en': e[:120], 'tr': s[:120]})
            if k not in allow_verbatim:
                if re.match(r'^[a-z][a-z0-9]*([A-Z][a-z0-9]*)+$', s):
                    flag('ui-raw-key', 'high', 'ui:' + k, l, 'value is the raw camelCase key')
                if s == e and len(e) > 12 and re.search('[a-z]{4}', e) and l not in ('de','nl','sv','it','fr','es','pt','pl','tr'):
                    flag('ui-untranslated', 'medium', 'ui:' + k, l, e[:80])
                if l in SCRIPT and re.search('[A-Za-z]{4}', s) and not re.search(SCRIPT[l], s) and len(s) > 12:
                    flag('ui-wrong-script', 'medium', 'ui:' + k, l, s[:80])
        for k in lf:
            if k not in bf: flag('ui-extra-key', 'low', 'ui:' + k, l, 'not in en')
    # ---- glossary check (curated terms must appear; any listed variant counts)
    for term, per in gl['terms'].items():
        for l, want in per.items():
            wants = want if isinstance(want, list) else [want]
            for k, e in bf.items():
                if k in allow_verbatim: continue
                if re.search(r'\b' + re.escape(term) + r'\b', e, re.I):
                    s = dict(flat(json.load(open(os.path.join(ROOT, 'locales', l + '.json'), encoding='utf-8')))).get(k, '') if os.path.exists(os.path.join(ROOT, 'locales', l + '.json')) else ''
                    if s and not any(w.lower() in s.lower() for w in wants):
                        flag('glossary', 'medium', 'ui:' + k, l, f'"{term}" should be one of {wants}')
    # ---- output
    flags.sort(key=lambda f: ({'high': 0, 'medium': 1, 'low': 2}[f['severity']], f['kind']))
    out = os.environ.get('REPORT_DIR', os.path.join(HERE, 'out'))
    os.makedirs(out, exist_ok=True)
    json.dump(flags, open(os.path.join(out, 'report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    by = collections.Counter((f['kind'], f['severity']) for f in flags)
    bl = collections.Counter(f['lang'] for f in flags)
    md = ['# Translation review report', '', f'Species: {len(sp)} | Languages: {len(LANGS)} | Flags: {len(flags)}', '', '## By kind', '']
    md += [f'- {k} ({s}): {n}' for (k, s), n in sorted(by.items())]
    md += ['', '## By language', ''] + [f'- {l}: {n}' for l, n in bl.most_common()]
    md += ['', '## Samples (up to 3 per kind)', '']
    shown = collections.Counter()
    for f in flags:
        if shown[f['kind']] < 3:
            shown[f['kind']] += 1; md.append('- `' + json.dumps(f, ensure_ascii=False)[:420] + '`')
    open(os.path.join(out, 'report.md'), 'w', encoding='utf-8').write('\n'.join(md) + '\n')
    print('\n'.join(md[:40]))
    return 1 if os.environ.get('FAIL_ON_HIGH') and any(f['severity'] == 'high' for f in flags) else 0

if __name__ == '__main__':
    sys.exit(main())
