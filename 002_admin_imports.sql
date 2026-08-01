-- Credence Data migration 002: governed admin data imports
-- Run once in Supabase SQL Editor after the original schema and seed.
-- Safe to re-run: objects and policies are replaced idempotently.

begin;

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  dataset_id uuid not null references public.datasets(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id),
  source_filename text not null,
  storage_path text not null unique,
  file_size bigint not null default 0 check (file_size >= 0),
  mime_type text,
  sheet_name text,
  status text not null default 'draft' check (status in ('draft','staged','validated','published','cancelled','failed')),
  publish_mode text not null default 'upsert' check (publish_mode in ('upsert')),
  mapping jsonb not null default '{}'::jsonb,
  validation_summary jsonb not null default '{}'::jsonb,
  row_count integer not null default 0 check (row_count >= 0),
  valid_count integer not null default 0 check (valid_count >= 0),
  warning_count integer not null default 0 check (warning_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  excluded_count integer not null default 0 check (excluded_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  validated_at timestamptz,
  published_at timestamptz,
  published_by uuid references auth.users(id)
);

create table if not exists public.import_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  row_number integer not null check (row_number > 0),
  raw_data jsonb not null default '{}'::jsonb,
  normalized_data jsonb not null default '{}'::jsonb,
  validation_status text not null default 'pending' check (validation_status in ('pending','valid','warning','error','excluded')),
  issues text[] not null default '{}',
  is_excluded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id,row_number)
);

create index if not exists import_batches_org_created_idx on public.import_batches(organization_id,created_at desc);
create index if not exists import_batches_dataset_status_idx on public.import_batches(dataset_id,status);
create index if not exists import_rows_batch_status_idx on public.import_rows(batch_id,validation_status,is_excluded);

-- Reuse the existing updated-at trigger function.
drop trigger if exists set_updated_at on public.import_batches;
create trigger set_updated_at before update on public.import_batches
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at on public.import_rows;
create trigger set_updated_at before update on public.import_rows
for each row execute function public.set_updated_at();

alter table public.import_batches enable row level security;
alter table public.import_rows enable row level security;

drop policy if exists "import_batches_read_org" on public.import_batches;
create policy "import_batches_read_org" on public.import_batches
for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "import_batches_manage_admin" on public.import_batches;
create policy "import_batches_manage_admin" on public.import_batches
for all to authenticated
using (public.has_org_role(organization_id,array['owner','admin']))
with check (public.has_org_role(organization_id,array['owner','admin']));

drop policy if exists "import_rows_read_org" on public.import_rows;
create policy "import_rows_read_org" on public.import_rows
for select to authenticated
using (
  exists (
    select 1 from public.import_batches b
    where b.id = import_rows.batch_id
      and public.is_org_member(b.organization_id)
  )
);

drop policy if exists "import_rows_manage_admin" on public.import_rows;
create policy "import_rows_manage_admin" on public.import_rows
for all to authenticated
using (
  exists (
    select 1 from public.import_batches b
    where b.id = import_rows.batch_id
      and public.has_org_role(b.organization_id,array['owner','admin'])
  )
)
with check (
  exists (
    select 1 from public.import_batches b
    where b.id = import_rows.batch_id
      and public.has_org_role(b.organization_id,array['owner','admin'])
  )
);

grant select,insert,update,delete on public.import_batches to authenticated;
grant select,insert,update,delete on public.import_rows to authenticated;
grant usage,select on sequence public.import_rows_id_seq to authenticated;

-- Private source-file bucket. Standard browser uploads are capped at 6 MB here.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values (
  'data-imports',
  'data-imports',
  false,
  6291456,
  array[
    'text/csv',
    'application/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream'
  ]::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "data_imports_insert_admin" on storage.objects;
create policy "data_imports_insert_admin" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'data-imports'
  and public.has_org_role(((storage.foldername(name))[1])::uuid,array['owner','admin'])
);

drop policy if exists "data_imports_read_admin" on storage.objects;
create policy "data_imports_read_admin" on storage.objects
for select to authenticated
using (
  bucket_id = 'data-imports'
  and public.has_org_role(((storage.foldername(name))[1])::uuid,array['owner','admin'])
);

drop policy if exists "data_imports_delete_admin" on storage.objects;
create policy "data_imports_delete_admin" on storage.objects
for delete to authenticated
using (
  bucket_id = 'data-imports'
  and public.has_org_role(((storage.foldername(name))[1])::uuid,array['owner','admin'])
);

create or replace function public.create_import_batch(
  p_dataset_id uuid,
  p_source_filename text,
  p_storage_path text,
  p_file_size bigint default 0,
  p_mime_type text default null,
  p_sheet_name text default null,
  p_mapping jsonb default '{}'::jsonb
)
returns public.import_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_batch public.import_batches;
begin
  if not public.can_manage_dataset(p_dataset_id) then
    raise exception 'You do not have permission to import into this dataset.' using errcode = '42501';
  end if;

  select owner_organization_id into v_org_id
  from public.datasets
  where id = p_dataset_id;

  if v_org_id is null then
    raise exception 'Dataset not found.' using errcode = 'P0002';
  end if;

  insert into public.import_batches(
    organization_id,dataset_id,created_by,source_filename,storage_path,file_size,mime_type,sheet_name,mapping
  ) values (
    v_org_id,p_dataset_id,auth.uid(),p_source_filename,p_storage_path,coalesce(p_file_size,0),p_mime_type,p_sheet_name,coalesce(p_mapping,'{}'::jsonb)
  ) returning * into v_batch;

  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,metadata)
  values (v_org_id,auth.uid(),'import_batch_created','import_batch',v_batch.id::text,jsonb_build_object('filename',p_source_filename,'dataset_id',p_dataset_id));

  return v_batch;
end;
$$;

create or replace function public.stage_import_rows(
  p_batch_id uuid,
  p_rows jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_item jsonb;
  v_count integer := 0;
begin
  select * into v_batch from public.import_batches where id = p_batch_id;
  if v_batch.id is null then raise exception 'Import batch not found.' using errcode = 'P0002'; end if;
  if not public.has_org_role(v_batch.organization_id,array['owner','admin']) then
    raise exception 'You do not have permission to stage this import.' using errcode = '42501';
  end if;
  if v_batch.status in ('published','cancelled') then
    raise exception 'This import batch is closed.';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows payload must be an array.'; end if;

  for v_item in select value from jsonb_array_elements(p_rows)
  loop
    insert into public.import_rows(batch_id,row_number,raw_data,normalized_data,validation_status,issues,is_excluded)
    values (
      p_batch_id,
      (v_item->>'row_number')::integer,
      coalesce(v_item->'raw_data','{}'::jsonb),
      coalesce(v_item->'normalized_data','{}'::jsonb),
      'pending',
      '{}',
      false
    )
    on conflict (batch_id,row_number) do update set
      raw_data = excluded.raw_data,
      normalized_data = excluded.normalized_data,
      validation_status = 'pending',
      issues = '{}',
      is_excluded = false,
      updated_at = now();
    v_count := v_count + 1;
  end loop;

  update public.import_batches
  set status = 'staged',
      row_count = (select count(*) from public.import_rows where batch_id = p_batch_id),
      valid_count = 0,
      warning_count = 0,
      error_count = 0,
      excluded_count = 0,
      validation_summary = '{}'::jsonb,
      validated_at = null
  where id = p_batch_id;

  return v_count;
end;
$$;

create or replace function public.validate_import_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_row record;
  v_errors text[];
  v_warnings text[];
  v_issues text[];
  v_key text;
  v_value jsonb;
  v_year integer;
  v_duplicate_count integer;
  v_non_null_metrics integer;
  v_valid integer;
  v_warning integer;
  v_error integer;
  v_excluded integer;
  v_summary jsonb;
begin
  select * into v_batch from public.import_batches where id = p_batch_id;
  if v_batch.id is null then raise exception 'Import batch not found.' using errcode = 'P0002'; end if;
  if not public.has_org_role(v_batch.organization_id,array['owner','admin']) then
    raise exception 'You do not have permission to validate this import.' using errcode = '42501';
  end if;
  if v_batch.status = 'published' then raise exception 'Published imports cannot be revalidated.'; end if;

  for v_row in
    select * from public.import_rows where batch_id = p_batch_id order by row_number
  loop
    if v_row.is_excluded then
      update public.import_rows set validation_status='excluded',issues='{}' where id=v_row.id;
      continue;
    end if;

    v_errors := '{}';
    v_warnings := '{}';

    if nullif(btrim(v_row.normalized_data->>'firm_name'),'') is null then
      v_errors := array_append(v_errors,'Institution name is required');
    end if;
    if nullif(btrim(v_row.normalized_data->>'country'),'') is null then
      v_errors := array_append(v_errors,'Country is required');
    end if;
    if coalesce(v_row.normalized_data->>'country_code','') !~ '^[A-Z]{2}$' then
      v_errors := array_append(v_errors,'Country code must contain two uppercase letters');
    end if;

    if coalesce(v_row.normalized_data->>'fiscal_year','') !~ '^[0-9]{4}$' then
      v_errors := array_append(v_errors,'Fiscal year must be a four-digit year');
      v_year := null;
    else
      v_year := (v_row.normalized_data->>'fiscal_year')::integer;
      if v_year < 1900 or v_year > 2200 then
        v_errors := array_append(v_errors,'Fiscal year is outside the accepted range');
      end if;
    end if;

    if jsonb_typeof(v_row.normalized_data->'values') <> 'object' then
      v_errors := array_append(v_errors,'Mapped variable values are missing');
    else
      v_non_null_metrics := 0;
      for v_key,v_value in select key,value from jsonb_each(v_row.normalized_data->'values')
      loop
        if not exists (select 1 from public.variables where code = v_key) then
          v_errors := array_append(v_errors,format('Unknown variable: %s',v_key));
        elsif jsonb_typeof(v_value) not in ('number','null') then
          v_errors := array_append(v_errors,format('%s must be numeric or blank',v_key));
        elsif jsonb_typeof(v_value) = 'number' then
          v_non_null_metrics := v_non_null_metrics + 1;
        end if;
      end loop;
      if v_non_null_metrics = 0 then
        v_errors := array_append(v_errors,'At least one financial variable must contain a value');
      end if;
    end if;

    if jsonb_typeof(v_row.normalized_data->'quality_flags') = 'array'
       and jsonb_array_length(v_row.normalized_data->'quality_flags') > 0 then
      v_warnings := array_append(v_warnings,'One or more source values were withheld and require review');
    end if;

    if v_year is not null and nullif(btrim(v_row.normalized_data->>'firm_name'),'') is not null then
      select count(*) into v_duplicate_count
      from public.import_rows r2
      where r2.batch_id = p_batch_id
        and not r2.is_excluded
        and lower(btrim(r2.normalized_data->>'firm_name')) = lower(btrim(v_row.normalized_data->>'firm_name'))
        and coalesce(r2.normalized_data->>'country_code','') = coalesce(v_row.normalized_data->>'country_code','')
        and coalesce(r2.normalized_data->>'fiscal_year','') = coalesce(v_row.normalized_data->>'fiscal_year','');
      if v_duplicate_count > 1 then
        v_errors := array_append(v_errors,'Duplicate institution-year record exists in this file');
      end if;
    end if;

    v_issues := array(
      select 'ERROR: ' || e from unnest(v_errors) e
      union all
      select 'WARNING: ' || w from unnest(v_warnings) w
    );

    update public.import_rows
    set validation_status = case
          when cardinality(v_errors) > 0 then 'error'
          when cardinality(v_warnings) > 0 then 'warning'
          else 'valid'
        end,
        issues = coalesce(v_issues,'{}'),
        updated_at = now()
    where id = v_row.id;
  end loop;

  select
    count(*) filter (where validation_status='valid'),
    count(*) filter (where validation_status='warning'),
    count(*) filter (where validation_status='error'),
    count(*) filter (where validation_status='excluded')
  into v_valid,v_warning,v_error,v_excluded
  from public.import_rows where batch_id=p_batch_id;

  v_summary := jsonb_build_object(
    'rows',(select count(*) from public.import_rows where batch_id=p_batch_id),
    'valid',v_valid,
    'warnings',v_warning,
    'errors',v_error,
    'excluded',v_excluded
  );

  update public.import_batches
  set status='validated',
      row_count=(v_summary->>'rows')::integer,
      valid_count=v_valid,
      warning_count=v_warning,
      error_count=v_error,
      excluded_count=v_excluded,
      validation_summary=v_summary,
      validated_at=now()
  where id=p_batch_id;

  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,metadata)
  values (v_batch.organization_id,auth.uid(),'import_batch_validated','import_batch',p_batch_id::text,v_summary);

  return v_summary;
end;
$$;

create or replace function public.exclude_import_errors(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
begin
  select * into v_batch from public.import_batches where id=p_batch_id;
  if v_batch.id is null then raise exception 'Import batch not found.' using errcode='P0002'; end if;
  if not public.has_org_role(v_batch.organization_id,array['owner','admin']) then
    raise exception 'You do not have permission to modify this import.' using errcode='42501';
  end if;
  if v_batch.status='published' then raise exception 'Published imports cannot be changed.'; end if;

  update public.import_rows
  set is_excluded=true,validation_status='excluded',updated_at=now()
  where batch_id=p_batch_id and validation_status='error';

  return public.validate_import_batch(p_batch_id);
end;
$$;

create or replace function public.publish_import_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_row record;
  v_source_id uuid;
  v_firm_id uuid;
  v_period_id uuid;
  v_variable_id uuid;
  v_key text;
  v_value jsonb;
  v_quality_flags text[];
  v_quality_status text;
  v_published_rows integer := 0;
  v_observations integer := 0;
  v_active_errors integer;
begin
  select * into v_batch from public.import_batches where id=p_batch_id for update;
  if v_batch.id is null then raise exception 'Import batch not found.' using errcode='P0002'; end if;
  if not public.has_org_role(v_batch.organization_id,array['owner','admin']) then
    raise exception 'You do not have permission to publish this import.' using errcode='42501';
  end if;
  if v_batch.status='published' then raise exception 'This import has already been published.'; end if;
  if v_batch.status<>'validated' then raise exception 'Validate the import before publishing.'; end if;

  select count(*) into v_active_errors from public.import_rows
  where batch_id=p_batch_id and not is_excluded and validation_status='error';
  if v_active_errors>0 then raise exception 'Resolve or exclude all error rows before publishing.'; end if;

  insert into public.data_sources(dataset_id,source_name,source_type,original_filename,imported_by,metadata)
  values (
    v_batch.dataset_id,
    v_batch.source_filename,
    'spreadsheet',
    v_batch.source_filename,
    auth.uid(),
    jsonb_build_object('storage_bucket','data-imports','storage_path',v_batch.storage_path,'sheet_name',v_batch.sheet_name,'import_batch_id',v_batch.id)
  ) returning id into v_source_id;

  for v_row in
    select * from public.import_rows
    where batch_id=p_batch_id and not is_excluded and validation_status in ('valid','warning')
    order by row_number
  loop
    insert into public.firms(name,normalized_name,country,country_code,entity_type)
    values (
      btrim(v_row.normalized_data->>'firm_name'),
      lower(regexp_replace(btrim(v_row.normalized_data->>'firm_name'),'\s+',' ','g')),
      btrim(v_row.normalized_data->>'country'),
      upper(v_row.normalized_data->>'country_code'),
      coalesce(nullif(v_row.normalized_data->>'entity_type',''),'bank')
    )
    on conflict (normalized_name,country_code) do update set
      name=excluded.name,
      country=excluded.country,
      updated_at=now()
    returning id into v_firm_id;

    select coalesce(array_agg(value::text),'{}'::text[]) into v_quality_flags
    from jsonb_array_elements_text(coalesce(v_row.normalized_data->'quality_flags','[]'::jsonb));
    v_quality_status := case when v_row.validation_status='warning' or cardinality(v_quality_flags)>0 then 'review' else 'ready' end;

    insert into public.firm_periods(dataset_id,firm_id,fiscal_year,quality_status,quality_flags,source_id)
    values (
      v_batch.dataset_id,
      v_firm_id,
      (v_row.normalized_data->>'fiscal_year')::integer,
      v_quality_status,
      coalesce(v_quality_flags,'{}'),
      v_source_id
    )
    on conflict (dataset_id,firm_id,fiscal_year) do update set
      quality_status=excluded.quality_status,
      quality_flags=excluded.quality_flags,
      source_id=excluded.source_id,
      updated_at=now()
    returning id into v_period_id;

    for v_key,v_value in select key,value from jsonb_each(v_row.normalized_data->'values')
    loop
      select id into v_variable_id from public.variables where code=v_key;
      if v_variable_id is not null then
        insert into public.observations(firm_period_id,variable_id,value,verification_status,note)
        values (
          v_period_id,
          v_variable_id,
          case when jsonb_typeof(v_value)='null' then null else (v_value #>> '{}')::numeric end,
          case when v_quality_status='review' then 'review' else 'verified' end,
          case when v_quality_status='review' then array_to_string(v_quality_flags,'; ') else null end
        )
        on conflict (firm_period_id,variable_id) do update set
          value=excluded.value,
          verification_status=excluded.verification_status,
          note=excluded.note,
          updated_at=now();
        v_observations := v_observations + 1;
      end if;
    end loop;
    v_published_rows := v_published_rows + 1;
  end loop;

  if v_published_rows=0 then raise exception 'No publishable rows remain in this import.'; end if;

  update public.import_batches
  set status='published',published_at=now(),published_by=auth.uid()
  where id=p_batch_id;

  insert into public.audit_logs(organization_id,user_id,action,entity_type,entity_id,metadata)
  values (
    v_batch.organization_id,auth.uid(),'import_batch_published','import_batch',p_batch_id::text,
    jsonb_build_object('rows',v_published_rows,'observations',v_observations,'source_id',v_source_id,'publish_mode',v_batch.publish_mode)
  );

  return jsonb_build_object('batch_id',p_batch_id,'rows_published',v_published_rows,'observations_upserted',v_observations,'source_id',v_source_id);
end;
$$;

revoke all on function public.create_import_batch(uuid,text,text,bigint,text,text,jsonb) from public;
revoke all on function public.stage_import_rows(uuid,jsonb) from public;
revoke all on function public.validate_import_batch(uuid) from public;
revoke all on function public.exclude_import_errors(uuid) from public;
revoke all on function public.publish_import_batch(uuid) from public;

grant execute on function public.create_import_batch(uuid,text,text,bigint,text,text,jsonb) to authenticated;
grant execute on function public.stage_import_rows(uuid,jsonb) to authenticated;
grant execute on function public.validate_import_batch(uuid) to authenticated;
grant execute on function public.exclude_import_errors(uuid) to authenticated;
grant execute on function public.publish_import_batch(uuid) to authenticated;

commit;
