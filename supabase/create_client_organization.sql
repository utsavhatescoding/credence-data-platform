-- Template: provision a client organisation and one licensed user.
-- First create/invite the user in Supabase Authentication > Users.
-- Then replace the four values below and run this file.

do $$
declare
  v_client_name text := 'Pilot Financial Institution';
  v_client_slug text := 'pilot-financial-institution';
  v_user_email text := 'CLIENT_USER@example.com';
  v_user_role text := 'analyst'; -- owner | admin | analyst | viewer
  v_user_id uuid;
  v_org_id uuid;
  v_dataset_id uuid;
begin
  select id into v_user_id from auth.users where lower(email)=lower(v_user_email) limit 1;
  if v_user_id is null then
    raise exception 'No Supabase Auth user found for %',v_user_email;
  end if;

  insert into public.organizations(name,slug,status)
  values (v_client_name,v_client_slug,'active')
  on conflict (slug) do update set name=excluded.name,status='active',updated_at=now()
  returning id into v_org_id;

  select id into v_dataset_id from public.datasets where slug='brics-bank-credit-risk';

  insert into public.organization_members(organization_id,user_id,role,status)
  values (v_org_id,v_user_id,v_user_role,'active')
  on conflict (organization_id,user_id)
  do update set role=excluded.role,status='active',updated_at=now();

  insert into public.dataset_access(organization_id,dataset_id,access_level,is_active)
  values (v_org_id,v_dataset_id,'standard',true)
  on conflict (organization_id,dataset_id)
  do update set access_level='standard',is_active=true;
end $$;
