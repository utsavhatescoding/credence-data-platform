# Supabase Setup Order

Run the files in this order:

1. `schema.sql` — tables, relationships, functions, indexes, grants, and RLS policies.
2. `seed.sql` — Credence owner organisation, BRICS dataset, 51 banks, 623 periods, and 2,492 normalized observations.
3. Create the first user in Supabase Authentication.
4. Edit and run `bootstrap_owner.sql` for the first Credence administrator.
5. Use `create_client_organization.sql` for each institutional client.

The production browser uses only the Project URL and publishable/anon key. Never expose a secret/service-role key.

The client-side application queries:

- `organization_members`
- `dataset_access`
- `firm_periods`
- nested `firms`
- nested `observations`
- nested `variables`
- `export_templates`
- `export_history`

RLS policies ensure that an authenticated user must be an active member of an organisation with active access to the requested dataset.
