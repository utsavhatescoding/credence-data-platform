# Annapurna Data — Rebrand Upgrade

This patch changes the visible product brand without changing authentication, database IDs, RLS policies, dataset permissions, or runtime configuration.

## Files to upload to the existing private GitHub repository

Upload everything in this folder and preserve the folder structure. Allow GitHub to replace existing files.

- `index.html`
- `demo.html`
- `styles.css`
- `app.js`
- `assets/mark.svg`
- `assets/annapurna-social-preview.png`
- `assets/apple-touch-icon.png`
- `assets/favicon-32.png`
- `scripts/build_production.sh`

Do not replace or edit `config.js`, `backend.js`, `admin.js`, `netlify.toml`, database schemas, or security policies.

## Supabase

Run `supabase/rename_organization.sql` once in the SQL Editor. It changes only the visible organisation name. The existing slug `credence-data` remains unchanged intentionally.

## Link preview URL

The supplied `index.html` keeps the current canonical Netlify URL `https://credence-data.netlify.app/` so the preview works immediately on the existing site. After you rename the Netlify site or connect a custom domain, replace every occurrence of that URL in `index.html` with the final public URL.

## Technical names intentionally retained

Do not rename `window.CREDENCE_CONFIG`, `CredenceBackend`, event names, local-storage keys, database slugs, or SQL identifiers. They are internal and changing them adds risk without affecting the public brand.
