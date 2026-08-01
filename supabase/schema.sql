-- Credence Data: production pilot schema
-- Run this file once in the Supabase SQL Editor before seed.sql.

begin;

create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  status text not null default 'active' check (status in ('active','suspended','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  job_title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner','admin','analyst','viewer')),
  status text not null default 'active' check (status in ('invited','active','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id,user_id)
);

create table if not exists public.datasets (
  id uuid primary key default gen_random_uuid(),
  owner_organization_id uuid not null references public.organizations(id),
  name text not null,
  slug text not null unique,
  description text,
  coverage_start_year integer,
  coverage_end_year integer,
  status text not null default 'active' check (status in ('draft','active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dataset_access (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  dataset_id uuid not null references public.datasets(id) on delete cascade,
  access_level text not null default 'standard' check (access_level in ('preview','standard','enterprise','owner')),
  is_active boolean not null default true,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (organization_id,dataset_id)
);

create table if not exists public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text not null,
  country text not null,
  country_code text not null,
  entity_type text not null default 'bank',
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (normalized_name,country_code)
);

create table if not exists public.variables (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null,
  description text,
  unit text not null,
  data_type text not null default 'numeric' check (data_type in ('numeric','text','boolean','date')),
  frequency text not null default 'annual',
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.data_sources (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets(id) on delete cascade,
  source_name text not null,
  source_type text not null default 'spreadsheet',
  original_filename text,
  source_url text,
  imported_at timestamptz not null default now(),
  imported_by uuid references auth.users(id),
  checksum text,
  metadata jsonb not null default '{}'::jsonb
);

create table if not exists public.firm_periods (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets(id) on delete cascade,
  firm_id uuid not null references public.firms(id) on delete cascade,
  fiscal_year integer not null check (fiscal_year between 1900 and 2200),
  quality_status text not null default 'ready' check (quality_status in ('ready','review')),
  quality_flags text[] not null default '{}',
  source_id uuid references public.data_sources(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dataset_id,firm_id,fiscal_year)
);

create table if not exists public.observations (
  id uuid primary key default gen_random_uuid(),
  firm_period_id uuid not null references public.firm_periods(id) on delete cascade,
  variable_id uuid not null references public.variables(id),
  value numeric,
  reported_unit text,
  verification_status text not null default 'verified' check (verification_status in ('verified','review','estimated')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (firm_period_id,variable_id)
);

create table if not exists public.export_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id),
  name text not null,
  format text not null check (format in ('wide','long')),
  configuration jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.export_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  dataset_id uuid not null references public.datasets(id),
  user_id uuid not null default auth.uid() references auth.users(id),
  template_id uuid references public.export_templates(id) on delete set null,
  filename text not null,
  row_count integer not null default 0 check (row_count >= 0),
  filters jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists organization_members_user_idx on public.organization_members(user_id,status);
create index if not exists dataset_access_org_idx on public.dataset_access(organization_id,is_active);
create index if not exists firm_periods_dataset_year_idx on public.firm_periods(dataset_id,fiscal_year);
create index if not exists firm_periods_firm_idx on public.firm_periods(firm_id);
create index if not exists observations_period_idx on public.observations(firm_period_id);
create index if not exists export_history_org_created_idx on public.export_history(organization_id,created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles(id,full_name)
  values (new.id,coalesce(new.raw_user_meta_data->>'full_name',''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function public.has_org_role(p_organization_id uuid,p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role = any(p_roles)
  );
$$;

create or replace function public.has_dataset_access(p_dataset_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.dataset_access da
    join public.organization_members m on m.organization_id = da.organization_id
    where da.dataset_id = p_dataset_id
      and da.is_active = true
      and (da.ends_at is null or da.ends_at > now())
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function public.can_manage_dataset(p_dataset_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.datasets d
    join public.organization_members m on m.organization_id = d.owner_organization_id
    where d.id = p_dataset_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('owner','admin')
  );
$$;

create or replace function public.is_provider_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.datasets d
    join public.organization_members m on m.organization_id = d.owner_organization_id
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('owner','admin')
  );
$$;

revoke all on function public.is_org_member(uuid) from public;
revoke all on function public.has_org_role(uuid,text[]) from public;
revoke all on function public.has_dataset_access(uuid) from public;
revoke all on function public.can_manage_dataset(uuid) from public;
revoke all on function public.is_provider_admin() from public;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.has_org_role(uuid,text[]) to authenticated;
grant execute on function public.has_dataset_access(uuid) to authenticated;
grant execute on function public.can_manage_dataset(uuid) to authenticated;
grant execute on function public.is_provider_admin() to authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- updated_at triggers
create or replace function public.attach_updated_at_trigger(p_table regclass)
returns void language plpgsql as $$
begin
  execute format('drop trigger if exists set_updated_at on %s',p_table);
  execute format('create trigger set_updated_at before update on %s for each row execute function public.set_updated_at()',p_table);
end;
$$;
select public.attach_updated_at_trigger('public.organizations');
select public.attach_updated_at_trigger('public.profiles');
select public.attach_updated_at_trigger('public.organization_members');
select public.attach_updated_at_trigger('public.datasets');
select public.attach_updated_at_trigger('public.firms');
select public.attach_updated_at_trigger('public.variables');
select public.attach_updated_at_trigger('public.firm_periods');
select public.attach_updated_at_trigger('public.observations');
select public.attach_updated_at_trigger('public.export_templates');
drop function public.attach_updated_at_trigger(regclass);

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.datasets enable row level security;
alter table public.dataset_access enable row level security;
alter table public.firms enable row level security;
alter table public.variables enable row level security;
alter table public.data_sources enable row level security;
alter table public.firm_periods enable row level security;
alter table public.observations enable row level security;
alter table public.export_templates enable row level security;
alter table public.export_history enable row level security;
alter table public.audit_logs enable row level security;

-- Profiles
create policy "profiles_read_self" on public.profiles for select to authenticated using (id = auth.uid());
create policy "profiles_update_self" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Organisations and members
create policy "organizations_read_member" on public.organizations for select to authenticated using (public.is_org_member(id));
create policy "organization_members_read_org" on public.organization_members for select to authenticated using (public.is_org_member(organization_id));
create policy "organization_members_manage_admin" on public.organization_members for all to authenticated using (public.has_org_role(organization_id,array['owner','admin'])) with check (public.has_org_role(organization_id,array['owner','admin']));

-- Dataset catalogue and licences
create policy "datasets_read_licensed" on public.datasets for select to authenticated using (public.has_dataset_access(id));
create policy "datasets_manage_owner" on public.datasets for all to authenticated using (public.has_org_role(owner_organization_id,array['owner','admin'])) with check (public.has_org_role(owner_organization_id,array['owner','admin']));
create policy "dataset_access_read_org" on public.dataset_access for select to authenticated using (public.is_org_member(organization_id));
create policy "dataset_access_manage_owner" on public.dataset_access for all to authenticated using (public.can_manage_dataset(dataset_id)) with check (public.can_manage_dataset(dataset_id));

-- Firm master and variable dictionary
create policy "firms_read_licensed" on public.firms for select to authenticated using (
  exists (select 1 from public.firm_periods fp where fp.firm_id = firms.id and public.has_dataset_access(fp.dataset_id))
);
create policy "firms_manage_provider" on public.firms for all to authenticated using (public.is_provider_admin()) with check (public.is_provider_admin());
create policy "variables_read_authenticated" on public.variables for select to authenticated using (true);
create policy "variables_manage_provider" on public.variables for all to authenticated using (public.is_provider_admin()) with check (public.is_provider_admin());

-- Sources, periods, and observations
create policy "sources_read_licensed" on public.data_sources for select to authenticated using (public.has_dataset_access(dataset_id));
create policy "sources_manage_owner" on public.data_sources for all to authenticated using (public.can_manage_dataset(dataset_id)) with check (public.can_manage_dataset(dataset_id));
create policy "periods_read_licensed" on public.firm_periods for select to authenticated using (public.has_dataset_access(dataset_id));
create policy "periods_manage_owner" on public.firm_periods for all to authenticated using (public.can_manage_dataset(dataset_id)) with check (public.can_manage_dataset(dataset_id));
create policy "observations_read_licensed" on public.observations for select to authenticated using (
  exists (select 1 from public.firm_periods fp where fp.id = observations.firm_period_id and public.has_dataset_access(fp.dataset_id))
);
create policy "observations_manage_owner" on public.observations for all to authenticated using (
  exists (select 1 from public.firm_periods fp where fp.id = observations.firm_period_id and public.can_manage_dataset(fp.dataset_id))
) with check (
  exists (select 1 from public.firm_periods fp where fp.id = observations.firm_period_id and public.can_manage_dataset(fp.dataset_id))
);

-- Client templates and audit trail
create policy "templates_read_org" on public.export_templates for select to authenticated using (public.is_org_member(organization_id));
create policy "templates_insert_org" on public.export_templates for insert to authenticated with check (public.is_org_member(organization_id) and created_by = auth.uid());
create policy "templates_update_owner" on public.export_templates for update to authenticated using (created_by = auth.uid() or public.has_org_role(organization_id,array['owner','admin'])) with check (public.is_org_member(organization_id));
create policy "templates_delete_owner" on public.export_templates for delete to authenticated using (created_by = auth.uid() or public.has_org_role(organization_id,array['owner','admin']));
create policy "exports_read_org" on public.export_history for select to authenticated using (public.is_org_member(organization_id));
create policy "exports_insert_self" on public.export_history for insert to authenticated with check (public.is_org_member(organization_id) and user_id = auth.uid() and public.has_dataset_access(dataset_id));
create policy "audit_read_admin" on public.audit_logs for select to authenticated using (organization_id is not null and public.has_org_role(organization_id,array['owner','admin']));

-- API privileges. RLS remains the enforcement layer.
grant usage on schema public to authenticated;
grant select,insert,update,delete on public.organizations to authenticated;
grant select,insert,update,delete on public.profiles to authenticated;
grant select,insert,update,delete on public.organization_members to authenticated;
grant select,insert,update,delete on public.datasets to authenticated;
grant select,insert,update,delete on public.dataset_access to authenticated;
grant select,insert,update,delete on public.firms to authenticated;
grant select,insert,update,delete on public.variables to authenticated;
grant select,insert,update,delete on public.data_sources to authenticated;
grant select,insert,update,delete on public.firm_periods to authenticated;
grant select,insert,update,delete on public.observations to authenticated;
grant select,insert,update,delete on public.export_templates to authenticated;
grant select,insert on public.export_history to authenticated;
grant select on public.audit_logs to authenticated;
grant usage,select on sequence public.audit_logs_id_seq to authenticated;

commit;
