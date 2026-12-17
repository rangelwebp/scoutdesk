-- ScoutDesk - configuração Supabase
-- Execute este SQL no SQL Editor do projeto Supabase.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'user' check (role in ('admin', 'user')),
  created_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{"version":1,"leagues":[],"seasons":[],"clubs":[],"players":[],"matches":[],"matchSets":[],"savedSelections":[],"importLogs":[],"rawImports":[]}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;

-- Função auxiliar para evitar recursão em policies de profiles.
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Profiles: cada usuário lê o próprio perfil; admin lê todos.
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);
create policy "profiles_select_admin"
  on public.profiles for select
  using (public.is_admin());

-- O perfil é criado pelo backend com service role. Não permitir insert/update/delete pelo cliente.

-- Workspaces: cada usuário acessa apenas a própria base.
drop policy if exists "workspaces_select_own" on public.workspaces;
create policy "workspaces_select_own"
  on public.workspaces for select
  using (auth.uid() = user_id);

drop policy if exists "workspaces_insert_own" on public.workspaces;
create policy "workspaces_insert_own"
  on public.workspaces for insert
  with check (auth.uid() = user_id);

drop policy if exists "workspaces_update_own" on public.workspaces;
create policy "workspaces_update_own"
  on public.workspaces for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "workspaces_delete_own" on public.workspaces;
create policy "workspaces_delete_own"
  on public.workspaces for delete
  using (auth.uid() = user_id);

-- Cria perfil automaticamente quando um usuário é criado no Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, coalesce(new.email, ''), 'user')
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- IMPORTANTE: depois de criar seu primeiro usuário no Supabase Auth (Authentication > Users),
-- promova-o a administrador executando:
-- update public.profiles set role = 'admin' where email = 'SEU_EMAIL_AQUI';

-- Storage para workspace (recomendado para payload grande).
insert into storage.buckets (id, name, public)
values ('workspaces', 'workspaces', false)
on conflict (id) do nothing;

drop policy if exists "workspaces_objects_select_own" on storage.objects;
create policy "workspaces_objects_select_own"
  on storage.objects for select
  using (bucket_id = 'workspaces' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "workspaces_objects_insert_own" on storage.objects;
create policy "workspaces_objects_insert_own"
  on storage.objects for insert
  with check (bucket_id = 'workspaces' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "workspaces_objects_update_own" on storage.objects;
create policy "workspaces_objects_update_own"
  on storage.objects for update
  using (bucket_id = 'workspaces' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'workspaces' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "workspaces_objects_delete_own" on storage.objects;
create policy "workspaces_objects_delete_own"
  on storage.objects for delete
  using (bucket_id = 'workspaces' and (storage.foldername(name))[1] = auth.uid()::text);
