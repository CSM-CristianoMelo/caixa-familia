-- Caixa da Família: cadastro da família pelo próprio app.
-- Cole tudo no SQL Editor do Supabase e clique em "Run". Pode rodar mais de uma vez.

create table if not exists public.familia (
  email text primary key,
  admin boolean not null default false,
  adicionado_em timestamptz default now()
);

-- Quem já tem login hoje entra na família como administrador (pode cadastrar outros).
insert into public.familia (email, admin)
  select lower(email), true from auth.users where email is not null
  on conflict (email) do nothing;

create or replace function public.eh_familia() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.familia where email = lower(auth.jwt() ->> 'email'));
$$;
create or replace function public.eh_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.familia where email = lower(auth.jwt() ->> 'email') and admin);
$$;

-- Só e-mails da lista da família veem e gravam despesas. Quem criar conta sem estar na lista não vê nada.
drop policy if exists familia_despesas on public.despesas;
create policy familia_despesas on public.despesas for all to authenticated using (public.eh_familia()) with check (public.eh_familia());
drop policy if exists familia_config on public.config;
create policy familia_config on public.config for all to authenticated using (public.eh_familia()) with check (public.eh_familia());

alter table public.familia enable row level security;
drop policy if exists familia_ver on public.familia;
create policy familia_ver on public.familia for select to authenticated using (public.eh_familia());
drop policy if exists familia_incluir on public.familia;
create policy familia_incluir on public.familia for insert to authenticated with check (public.eh_admin());
drop policy if exists familia_alterar on public.familia;
create policy familia_alterar on public.familia for update to authenticated using (public.eh_admin()) with check (public.eh_admin());
drop policy if exists familia_remover on public.familia;
create policy familia_remover on public.familia for delete to authenticated using (public.eh_admin() and email <> lower(auth.jwt() ->> 'email'));

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.familia to authenticated;
grant execute on function public.eh_familia(), public.eh_admin() to authenticated;
