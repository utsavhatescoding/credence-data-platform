# Credence Data — Admin Import Upgrade

## One-time Supabase upgrade

Open **Supabase → SQL Editor → New query** and run:

```text
supabase/002_admin_imports.sql
```

The migration is designed to be safe to run again if the first attempt is interrupted.

It creates:

- `import_batches`
- `import_rows`
- private Storage bucket `data-imports`
- owner/admin RLS policies
- RPC functions for staging, validation, error exclusion, and publication
- import audit-log entries

## Deploy the updated application

Commit the changed source files to the existing private GitHub repository. Netlify will rebuild `dist/` automatically.

Required changed files:

```text
index.html
styles.css
app.js
admin.js
backend.js
netlify.toml
scripts/build_production.sh
supabase/002_admin_imports.sql
templates/credence-import-template.csv
README.md
```

## Use the interface

1. Log in with an `owner` or `admin` account.
2. Open **Data Imports**.
3. Download the sample template or select an existing CSV/Excel file.
4. Review the automatic mappings and correct them.
5. Validate locally.
6. Choose **Upload to staging**.
7. Review the server-validated batch.
8. Exclude error rows only when it is appropriate to omit them.
9. Choose **Publish to dataset**.

Publication uses an upsert. Matching institution-year-variable observations are updated; new ones are inserted.

## Security notes

- Client analysts and viewers cannot see or use Data Imports.
- Original source files are stored in a private Supabase Storage bucket.
- The service-role key is not used or exposed in the browser.
- PostgreSQL functions repeat authorization and validation checks.
- Uploaded source files are not part of the Netlify site.
