create table if not exists public.pads (
  name text primary key,
  content text not null default '',
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
-- Only the server (secret key) may touch this table.
alter table public.pads enable row level security;
grant select, insert, update, delete on public.pads to service_role;
