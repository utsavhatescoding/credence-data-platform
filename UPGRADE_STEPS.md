# Apply the Data Imports upgrade

1. In Supabase SQL Editor, run `supabase/002_admin_imports.sql`.
2. In the existing private GitHub repository, replace/upload every file in this upgrade bundle using the same folder paths.
3. Do not replace the existing `config.js`; this bundle intentionally excludes it so your live Supabase URL and publishable key remain unchanged.
4. Commit the changes to `main`.
5. Netlify will rebuild automatically.
6. Log in with an owner/admin account and open **Data Imports**.

Before publishing real data, test with `templates/credence-import-template.csv`.
