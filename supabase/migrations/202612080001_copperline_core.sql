-- Copperline Business Suite: multi-tenant core, private client photos and portal links.
create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Copperline Business',
  created_at timestamptz not null default now()
);
create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','staff')),
  created_at timestamptz not null default now(),
  primary key (organization_id,user_id)
);
create table if not exists public.business_state (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create table if not exists public.client_photos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id text not null,
  project_id text,
  category text not null check (category in ('Before','During','After','Reference','Other')),
  file_name text not null,
  storage_path text not null unique,
  content_type text not null default 'image/jpeg',
  byte_size bigint not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
create index if not exists client_photos_org_client_idx on public.client_photos(organization_id,client_id,created_at desc);
create table if not exists public.portal_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id text not null,
  project_id text,
  token_hash text not null unique,
  snapshot jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  last_accessed_at timestamptz
);
create index if not exists portal_links_org_client_idx on public.portal_links(organization_id,client_id,created_at desc);
create table if not exists public.portal_access_logs (
  id bigint generated always as identity primary key,
  portal_link_id uuid references public.portal_links(id) on delete set null,
  accessed_at timestamptz not null default now(),
  outcome text not null,
  user_agent text
);

-- Create one organization for each newly registered account. Additional members can be added by an owner/admin.
create or replace function public.handle_new_copperline_user()
returns trigger language plpgsql security definer set search_path=public,auth as $$
declare org_id uuid; org_name text;
begin
  org_name := coalesce(nullif(new.raw_user_meta_data->>'business_name',''), 'Copperline Business');
  insert into public.organizations(name) values (org_name) returning id into org_id;
  insert into public.organization_members(organization_id,user_id,role) values (org_id,new.id,'owner');
  insert into public.business_state(organization_id,payload,updated_by) values (org_id,'{}'::jsonb,new.id);
  return new;
end; $$;
drop trigger if exists on_auth_user_created_copperline on auth.users;
create trigger on_auth_user_created_copperline after insert on auth.users
for each row execute procedure public.handle_new_copperline_user();

create or replace function public.is_copperline_member(org uuid)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.organization_members m where m.organization_id=org and m.user_id=auth.uid());
$$;
create or replace function public.is_copperline_admin(org uuid)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.organization_members m where m.organization_id=org and m.user_id=auth.uid() and m.role in ('owner','admin'));
$$;
revoke all on function public.is_copperline_member(uuid) from public;
revoke all on function public.is_copperline_admin(uuid) from public;
grant execute on function public.is_copperline_member(uuid) to authenticated;
grant execute on function public.is_copperline_admin(uuid) to authenticated;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.business_state enable row level security;
alter table public.client_photos enable row level security;
alter table public.portal_links enable row level security;
alter table public.portal_access_logs enable row level security;

drop policy if exists org_select_member on public.organizations;
create policy org_select_member on public.organizations for select to authenticated using (public.is_copperline_member(id));
drop policy if exists members_select_member on public.organization_members;
create policy members_select_member on public.organization_members for select to authenticated using (public.is_copperline_member(organization_id));
drop policy if exists state_select_member on public.business_state;
create policy state_select_member on public.business_state for select to authenticated using (public.is_copperline_member(organization_id));
drop policy if exists state_insert_admin on public.business_state;
create policy state_insert_admin on public.business_state for insert to authenticated with check (public.is_copperline_admin(organization_id));
drop policy if exists state_update_admin on public.business_state;
create policy state_update_admin on public.business_state for update to authenticated using (public.is_copperline_admin(organization_id)) with check (public.is_copperline_admin(organization_id));
drop policy if exists photos_select_member on public.client_photos;
create policy photos_select_member on public.client_photos for select to authenticated using (public.is_copperline_member(organization_id));
drop policy if exists photos_insert_member on public.client_photos;
create policy photos_insert_member on public.client_photos for insert to authenticated with check (public.is_copperline_member(organization_id) and created_by=auth.uid());
drop policy if exists photos_delete_admin on public.client_photos;
create policy photos_delete_member on public.client_photos for delete to authenticated using (public.is_copperline_member(organization_id));
drop policy if exists portal_links_select_admin on public.portal_links;
create policy portal_links_select_admin on public.portal_links for select to authenticated using (public.is_copperline_admin(organization_id));
-- Portal issuance/revocation and anonymous reads happen only through Edge Functions using server-side service role.
drop policy if exists portal_logs_select_admin on public.portal_access_logs;
create policy portal_logs_select_admin on public.portal_access_logs for select to authenticated using (
 exists(select 1 from public.portal_links p where p.id=portal_link_id and public.is_copperline_admin(p.organization_id))
);

grant select on public.organizations,public.organization_members to authenticated;
grant select,insert,update on public.business_state to authenticated;
grant select,insert,delete on public.client_photos to authenticated;
grant select on public.portal_links,public.portal_access_logs to authenticated;

-- Private storage bucket. Object path format: <organization UUID>/<client ID>/<random file name>.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('client-photos','client-photos',false,12582912,array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do update set public=false,file_size_limit=12582912,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists copperline_photo_objects_read on storage.objects;
create policy copperline_photo_objects_read on storage.objects for select to authenticated using (
 bucket_id='client-photos' and public.is_copperline_member((storage.foldername(name))[1]::uuid)
);
drop policy if exists copperline_photo_objects_insert on storage.objects;
create policy copperline_photo_objects_insert on storage.objects for insert to authenticated with check (
 bucket_id='client-photos' and public.is_copperline_member((storage.foldername(name))[1]::uuid)
);
drop policy if exists copperline_photo_objects_delete on storage.objects;
create policy copperline_photo_objects_delete on storage.objects for delete to authenticated using (
 bucket_id='client-photos' and public.is_copperline_member((storage.foldername(name))[1]::uuid)
);

-- Enable cross-device refresh notifications for the single organization state row.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='business_state'
  ) then
    alter publication supabase_realtime add table public.business_state;
  end if;
end $$;
