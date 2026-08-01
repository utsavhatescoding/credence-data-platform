# Security Notes

## Enforced controls

- No sample or licensed dataset is copied to the production `dist/` folder.
- Authentication uses Supabase Auth access and refresh tokens.
- Database reads are restricted using PostgreSQL Row Level Security.
- Users must have an active organisation membership.
- Organisations must have an active dataset-access record.
- Dataset owner/admin permissions are separate from client analyst/viewer permissions.
- The browser receives only a Supabase publishable/anon key.
- Export actions are recorded in `export_history` in live mode.
- Production security headers deny framing and restrict scripts, connections, forms, and browser capabilities.

## Never do this

- Never put a Supabase secret/service-role key in `config.js`.
- Never deploy the entire source folder as the production publish directory.
- Never disable RLS to make a query work.
- Never give a client membership in the dataset-owner organisation.
- Never treat the workbook placeholder `93` as a real value.

## Before accepting paying clients

- Enable MFA for owner/admin accounts.
- Configure custom SMTP for authentication emails.
- Move to a paid plan with production backup requirements.
- Add error monitoring and security event alerts.
- Conduct a separate RLS and penetration review.
- Define data-retention, correction, and incident-response procedures.
