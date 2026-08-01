#!/usr/bin/env python3
"""Static production-safety and application wiring checks."""
from __future__ import annotations
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
errors: list[str] = []

required = [
    'index.html','demo.html','styles.css','app.js','backend.js','config.js',
    'supabase/schema.sql','supabase/seed.sql','supabase/bootstrap_owner.sql',
    'scripts/build_production.sh','data/loan-data.json'
]
for rel in required:
    if not (ROOT / rel).exists():
        errors.append(f'missing required file: {rel}')

subprocess.run(['node','--check',str(ROOT/'app.js')],check=True)
subprocess.run(['node','--check',str(ROOT/'backend.js')],check=True)
subprocess.run(['bash',str(ROOT/'scripts'/'build_production.sh')],check=True)

index = (ROOT/'index.html').read_text(encoding='utf-8')
demo = (ROOT/'demo.html').read_text(encoding='utf-8')
app = (ROOT/'app.js').read_text(encoding='utf-8')
config = (ROOT/'config.js').read_text(encoding='utf-8')

if 'data/loan-data.js' in index:
    errors.append('production index embeds sample data')
if 'data/loan-data.js' not in demo:
    errors.append('demo page does not load sample data')
if "mode: 'supabase'" not in config:
    errors.append('production config is not set to supabase mode')
if 'service_role' in config.lower() or 'secret key' in config.lower() and 'Never place' not in config:
    errors.append('possible privileged key reference in config')

html_ids = set(re.findall(r'id="([A-Za-z0-9_-]+)"',index))
js_ids = set(re.findall(r"\$\('([A-Za-z0-9_-]+)'\)",app))
missing_ids = sorted(js_ids - html_ids)
if missing_ids:
    errors.append('app references missing HTML ids: ' + ', '.join(missing_ids))

dist = ROOT/'dist'
for path in dist.rglob('*'):
    if path.is_file() and (path.suffix.lower() in {'.json','.xlsx','.sql'} or 'loan-data' in path.name):
        errors.append(f'production build leaked data/source file: {path.relative_to(dist)}')

rows = json.loads((ROOT/'data'/'loan-data.json').read_text(encoding='utf-8'))
if len(rows) != 623:
    errors.append(f'expected 623 governed periods, found {len(rows)}')
if len({(r['country'],r['bank'],r['year']) for r in rows}) != len(rows):
    errors.append('duplicate bank-year keys found')
if any(r.get(k) == 93 for r in rows for k in ('llpUsdMn','totalLoansUsdMn','nplValueUsdMn','nplRatioPct')):
    errors.append('placeholder 93 leaked into governed metrics')

seed = (ROOT/'supabase'/'seed.sql').read_text(encoding='utf-8')
if seed.count("insert into public.firm_periods") < 1:
    errors.append('seed has no firm-period inserts')
if seed.count("insert into public.observations") < 1:
    errors.append('seed has no observation inserts')

if errors:
    print('SMOKE TEST FAILED')
    for error in errors:
        print('-',error)
    raise SystemExit(1)

print('SMOKE TEST PASSED')
print(f'HTML IDs wired: {len(js_ids)}')
print(f'Governed periods: {len(rows)}')
print('Production build contains no embedded financial data.')
