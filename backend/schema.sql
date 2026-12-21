-- Run once in the Supabase SQL Editor
create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text unique not null,
  created_at timestamptz default now());
create table users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  email text unique not null,
  password_hash text not null,
  role text not null check (role in ('owner','member')),
  created_at timestamptz default now());
create table files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  created_by uuid,
  created_at timestamptz default now(),
  unique (tenant_id, name));
create table versions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references files(id) on delete cascade,
  tenant_id uuid not null,
  version int not null,
  storage_path text not null,
  size bigint not null,
  mime text,
  uploaded_by_email text,
  created_at timestamptz default now());
create table shares (
  token text primary key,
  file_id uuid not null references files(id) on delete cascade,
  tenant_id uuid not null,
  expires_at timestamptz not null);
create table activity (
  id bigserial primary key,
  tenant_id uuid not null,
  user_email text,
  action text,
  detail text,
  created_at timestamptz default now());

alter table tenants enable row level security;
alter table users enable row level security;
alter table files enable row level security;
alter table versions enable row level security;
alter table shares enable row level security;
alter table activity enable row level security;

-- The backend uses the service_role key, so it needs these privileges
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;