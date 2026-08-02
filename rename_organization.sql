-- Visible rebrand only. Keep the existing slug and all permissions intact.
update public.organizations
set name = 'Annapurna Data',
    updated_at = now()
where slug = 'credence-data';
