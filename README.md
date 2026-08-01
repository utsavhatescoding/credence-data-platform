# Credence Data — Secure Institutional Pilot

Credence Data is a B2B financial-data workspace for organisation-controlled access, governed firm-level records, configurable exports, and an auditable delivery history.

This package contains two deliberately separate experiences:

- **`demo.html`** — local product preview using the governed BRICS sample dataset.
- **`index.html`** — production entry point. It contains no embedded financial data and requires Supabase authentication and dataset permission.

## What is working

- Email/password institutional authentication
- Persistent authenticated sessions with token refresh
- Organisation membership and user roles
- Dataset licensing/access control
- PostgreSQL Row Level Security policies
- Database-backed bank-year observations
- Data Explorer, bank profiles, comparison, and quality review
- Wide and long client-specific CSV exports
- Institution-level saved export templates
- Export history/audit records
- Production build that excludes the sample workbook and browser data files
- Owner/admin spreadsheet imports with private source storage
- CSV and Excel column mapping, staging, server validation, and controlled publication

## Sample dataset

The governed import contains:

- 51 banks
- 623 unique bank-year periods
- 2,492 normalized observations
- 5 countries
- 2010–2025 reporting coverage
- 548 publication-ready periods
- 75 periods requiring review
- 95 source cells flagged because the workbook used `93` as a placeholder

The placeholder `93` is stored as `NULL`, not as a legitimate financial value.

---

## 1. Preview the product locally

From the project folder:

```bash
python3 -m http.server 8080
```

Open:

```text
http://localhost:8080/demo.html
```

Click **Enter workspace**. Preview mode does not use real authentication.

Do not deploy `demo.html` or the `data/` folder as the paid production product.

---

## 2. Create the Supabase backend

Create a Supabase project and wait for the database to become available.

In **SQL Editor**, run these files in order:

1. `supabase/schema.sql`
2. `supabase/seed.sql`
3. `supabase/002_admin_imports.sql`

The schema creates the organisation, access, dataset, firm, period, observation, export-template, export-history, and audit structures. Row Level Security is enabled on all client-accessible tables.

### Create the first login

In Supabase:

1. Open **Authentication → Users**.
2. Create a user with your work email and a strong temporary password.
3. Open `supabase/bootstrap_owner.sql`.
4. Replace `YOUR_EMAIL@example.com` with that exact email.
5. Run the file in SQL Editor.

This assigns the user as the owner of the Credence Data organisation and grants access to the BRICS dataset.

### Configure the application

Open **Project Settings → API** and copy:

- Project URL
- Publishable key (or legacy anon key)

Edit `config.js`:

```js
window.CREDENCE_CONFIG = {
  mode: 'supabase',
  supabaseUrl: 'https://YOUR_PROJECT_REF.supabase.co',
  supabasePublishableKey: 'YOUR_PUBLISHABLE_KEY',
  datasetSlug: 'brics-bank-credit-risk',
  sessionStorageKey: 'credence.session.v1'
};
```

Never place a secret key or service-role key in browser code.

### Test the secure product locally

```bash
python3 -m http.server 8080
```

Open:

```text
http://localhost:8080/index.html
```

Sign in using the Auth user you created. The application should show your organisation name and `Supabase RLS active`.

---

## 3. Add a client institution

1. Create or invite the client user in **Authentication → Users**.
2. Open `supabase/create_client_organization.sql`.
3. Replace the client name, slug, user email, and role.
4. Run the file.

The user is assigned only to that client organisation. Dataset access is granted through `dataset_access`; the user does not become a member of the Credence Data owner organisation.

Supported roles:

- `owner`
- `admin`
- `analyst`
- `viewer`

---

## 4. Deploy to Netlify

The included `netlify.toml` runs:

```bash
bash scripts/build_production.sh
```

The build creates `dist/` and copies only:

- Production HTML
- Application JavaScript
- Supabase client wrapper
- Runtime configuration
- Styles
- Brand asset
- Redirect rules

It intentionally excludes:

- `demo.html`
- `data/`
- `loan_data_brics.xlsx`
- JSON/JavaScript sample datasets
- SQL files
- scripts and documentation

### Recommended deployment

1. Push this folder to a private GitHub repository.
2. Import the repository into Netlify.
3. Netlify reads `netlify.toml` automatically.
4. Confirm the published directory is `dist`.
5. Deploy.

Security headers include CSP, frame denial, MIME sniffing protection, restricted browser permissions, and no-store HTML caching.

---

## 5. Validate before deployment

Run:

```bash
python3 scripts/validate_data.py
python3 scripts/smoke_test.py
bash scripts/build_production.sh
```

Regenerate the database seed after changing the governed JSON:

```bash
python3 scripts/generate_seed.py
```

---

## Architecture

```text
Institutional user
      │
      ▼
Static Credence web application (Netlify)
      │  email/password auth + access token
      ▼
Supabase Auth
      │
      ▼
PostgREST API ── PostgreSQL Row Level Security
      │
      ├── organisations and members
      ├── dataset licences
      ├── firms and annual periods
      ├── normalized observations
      ├── export templates
      └── export history
```

The Supabase publishable key identifies the project but does not grant unrestricted access. The authenticated user's token and PostgreSQL RLS policies determine which organisation and dataset rows can be returned.

## Data model

The sample workbook is transformed into a canonical structure:

```text
firm
  └── firm_period (one bank + one fiscal year)
        ├── quality status
        ├── quality flags
        └── observations
              ├── Loan Loss Provision
              ├── Total Loans
              ├── NPL Value
              └── NPL Ratio
```

This allows additional financial or ESG variables to be added without redesigning the platform.

## Internal data-import administration

Owners and admins now see **Data Imports** in the product navigation. The workflow is:

1. Upload a CSV, XLSX, or XLS file up to 6 MB.
2. Select the worksheet when the workbook contains multiple sheets.
3. Map source columns to the governed institution, country, year, and financial-variable fields.
4. Review client-side validation results.
5. Upload the original source into the private `data-imports` Storage bucket.
6. Stage normalized rows in `import_rows`.
7. Run database-side validation.
8. Exclude confirmed error rows when appropriate.
9. Publish approved rows using an audited upsert into the live dataset.

Run `supabase/002_admin_imports.sql` before using this interface. It creates the staging tables, private Storage bucket, RLS policies, and publication functions. The source file is not copied into the Netlify deployment.

The included `templates/credence-import-template.csv` provides the standard pilot structure. The mapper can also accept different column names.

## Current product boundary

This is a secure production pilot, not yet a complete enterprise data-management suite. Publication currently supports the four governed pilot variables and uses institution + country code + fiscal year as the upsert key. More complex transformations, multi-currency normalization, approval by two separate analysts, and source-document page citations should be added before scaling to many datasets and teams.

## Official references

- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase Auth: https://supabase.com/docs/guides/auth
- Supabase database seeding: https://supabase.com/docs/guides/local-development/seeding-your-database
- Supabase data import: https://supabase.com/docs/guides/database/import-data
