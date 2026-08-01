-- Run after:
--   1) schema.sql
--   2) seed.sql
--   3) creating your first user in Supabase Authentication > Users
-- Replace the email below with the exact Auth user email.

do $$
declare
  v_email text := 'utsav@gmail.com';
  v_user_id uuid;
  v_org_id uuid;
  v_dataset_id uuid;
begin
  select id into v_user_id from auth.users where lower(email) = lower(v_email) limit 1;
  if v_user_id is null then
    raise exception 'No Supabase Auth user found for %', v_email;
  end if;

  select id into v_org_id from public.organizations where slug = 'credence-data';
  select id into v_dataset_id from public.datasets where slug = 'brics-bank-credit-risk';

  insert into public.organization_members(organization_id,user_id,role,status)
  values (v_org_id,v_user_id,'owner','active')
  on conflict (organization_id,user_id)
  do update set role='owner',status='active',updated_at=now();

  insert into public.dataset_access(organization_id,dataset_id,access_level,is_active)
  values (v_org_id,v_dataset_id,'owner',true)
  on conflict (organization_id,dataset_id)
  do update set access_level='owner',is_active=true;

  update public.profiles
  set full_name = coalesce(nullif(full_name,''),'Credence Administrator'),
      job_title = 'Workspace Administrator',
      updated_at = now()
  where id = v_user_id;
end $$;
