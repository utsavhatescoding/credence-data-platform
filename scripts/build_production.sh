#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
rm -rf "$DIST"
mkdir -p "$DIST/assets" "$DIST/templates"
cp "$ROOT/index.html" "$ROOT/styles.css" "$ROOT/app.js" "$ROOT/admin.js" "$ROOT/backend.js" "$ROOT/config.js" "$ROOT/_redirects" "$DIST/"
cp "$ROOT/assets/mark.svg" "$DIST/assets/"
cp "$ROOT/templates/credence-import-template.csv" "$DIST/templates/"
cat > "$DIST/DEPLOYMENT_BUILD.txt" <<TXT
Credence Data production build.
The embedded demo dataset is intentionally excluded.
Data is available only through authenticated Supabase requests governed by RLS.
TXT
echo "Production build created at $DIST"
