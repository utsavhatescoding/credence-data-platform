#!/usr/bin/env python3
"""Validate the governed browser/seed dataset using only Python stdlib."""
from __future__ import annotations
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
rows = json.loads((ROOT / 'data' / 'loan-data.json').read_text(encoding='utf-8'))
required = {'country','bank','year','llpUsdMn','totalLoansUsdMn','nplValueUsdMn','nplRatioPct','qualityStatus','qualityFlags'}
keys = [(r['country'],r['bank'],r['year']) for r in rows]
duplicates = [k for k,c in Counter(keys).items() if c > 1]
missing_columns = [(i,sorted(required-set(r))) for i,r in enumerate(rows,1) if required-set(r)]
invalid_status = [(i,r.get('qualityStatus')) for i,r in enumerate(rows,1) if r.get('qualityStatus') not in {'Ready','Review'}]
placeholder_leaks = [(i,k) for i,r in enumerate(rows,1) for k in ('llpUsdMn','totalLoansUsdMn','nplValueUsdMn','nplRatioPct') if r.get(k) == 93]
review_without_flags = [i for i,r in enumerate(rows,1) if r.get('qualityStatus') == 'Review' and not r.get('qualityFlags')]

print(f'Rows: {len(rows)}')
print(f'Banks: {len(set(r["bank"] for r in rows))}')
print(f'Countries: {len(set(r["country"] for r in rows))}')
print(f'Year range: {min(r["year"] for r in rows)}-{max(r["year"] for r in rows)}')
print(f'Ready: {sum(r["qualityStatus"] == "Ready" for r in rows)}')
print(f'Review: {sum(r["qualityStatus"] == "Review" for r in rows)}')
print(f'Quality flags: {sum(len(r.get("qualityFlags") or []) for r in rows)}')

problems = {
    'duplicate bank-year keys': duplicates,
    'missing required columns': missing_columns,
    'invalid quality statuses': invalid_status,
    'placeholder value 93 leaked into governed metrics': placeholder_leaks,
    'review rows without flags': review_without_flags,
}
failed = False
for label,values in problems.items():
    print(f'{label}: {len(values)}')
    if values:
        failed = True
        print('  sample:',values[:5])

raise SystemExit(1 if failed else 0)
