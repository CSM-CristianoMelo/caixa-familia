-- Caixa da Família: cole tudo isto no SQL Editor do Supabase e clique em "Run".

create table if not exists public.despesas (
  id text primary key,
  data date,
  valor_centavos bigint,
  descricao text,
  local text,
  categoria text,
  metodo text,
  autor text,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false
);
create index if not exists despesas_atualizado_idx on public.despesas (atualizado_em);

create table if not exists public.config (
  id text primary key,
  valor jsonb,
  atualizado_em timestamptz default now()
);

-- O horário de alteração é sempre o do servidor (a sincronização depende disso).
create or replace function public.marca_atualizacao() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := clock_timestamp();
  return new;
end $$;

drop trigger if exists despesas_atualizado on public.despesas;
create trigger despesas_atualizado before insert or update on public.despesas
  for each row execute function public.marca_atualizacao();
drop trigger if exists config_atualizado on public.config;
create trigger config_atualizado before insert or update on public.config
  for each row execute function public.marca_atualizacao();

-- Só quem tem login (a família) lê e grava. Visitantes sem login não veem nada.
alter table public.despesas enable row level security;
alter table public.config enable row level security;
drop policy if exists familia_despesas on public.despesas;
create policy familia_despesas on public.despesas for all to authenticated using (true) with check (true);
drop policy if exists familia_config on public.config;
create policy familia_config on public.config for all to authenticated using (true) with check (true);

-- Permissões para usuários com login (projetos novos do Supabase não liberam tabelas novas automaticamente).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.despesas, public.config to authenticated;

-- ===== Cadastro da família pelo app =====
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

-- ===== Novidades e histórico =====
-- Caixa da Família: marca de novidades e histórico de alterações.
-- Cole tudo no SQL Editor do Supabase e clique em "Run". Pode rodar mais de uma vez.

-- Quem fez a última alteração em cada despesa (preenchido pelo próprio banco).
alter table public.despesas add column if not exists alterado_por text;

create or replace function public.marca_autor() returns trigger
language plpgsql as $$
begin
  new.alterado_por := lower(coalesce(auth.jwt() ->> 'email', new.alterado_por, ''));
  return new;
end $$;
drop trigger if exists despesas_autor on public.despesas;
create trigger despesas_autor before insert or update on public.despesas
  for each row execute function public.marca_autor();

-- Histórico: uma linha para cada despesa criada, alterada ou excluída.
create table if not exists public.historico (
  id bigserial primary key,
  quando timestamptz not null default now(),
  quem text,
  acao text not null,
  despesa_id text,
  antes jsonb,
  depois jsonb
);
create index if not exists historico_quando_idx on public.historico (quando desc);

create or replace function public.registra_historico() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a jsonb; d jsonb; acao text;
  campos text[] := array['data','valor_centavos','descricao','local','categoria','metodo','excluido'];
  c text; mudou boolean := false;
begin
  d := to_jsonb(new);
  if tg_op = 'INSERT' then
    acao := case when new.excluido then 'excluiu' else 'criou' end;
  else
    a := to_jsonb(old);
    foreach c in array campos loop
      if (a -> c) is distinct from (d -> c) then mudou := true; end if;
    end loop;
    if not mudou then return new; end if;
    acao := case when new.excluido and not coalesce(old.excluido,false) then 'excluiu'
                 when old.excluido and not new.excluido then 'restaurou'
                 else 'alterou' end;
  end if;
  insert into public.historico (quem, acao, despesa_id, antes, depois)
  values (lower(coalesce(auth.jwt() ->> 'email', '')), acao, new.id, a, d);
  return new;
end $$;
drop trigger if exists despesas_historico on public.despesas;
create trigger despesas_historico after insert or update on public.despesas
  for each row execute function public.registra_historico();

-- Só a família lê o histórico; ninguém altera pelo app.
alter table public.historico enable row level security;
drop policy if exists historico_ver on public.historico;
create policy historico_ver on public.historico for select to authenticated using (public.eh_familia());
grant select on public.historico to authenticated;

-- ===== Saldos das contas e investimentos (versão 12) =====
-- Rode uma vez no Supabase: SQL Editor → New query → cole tudo → Run. Pode rodar de novo sem problema.
create table if not exists public.contas (
  id text primary key,
  nome text not null default '',
  ordem integer not null default 0,
  ativo boolean not null default true,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  alterado_por text
);
create index if not exists contas_atualizado_idx on public.contas (atualizado_em);

create table if not exists public.saldos (
  id text primary key,
  conta_id text not null,
  data date not null,
  valor_centavos bigint not null,
  autor text,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  excluido boolean not null default false,
  alterado_por text
);
create index if not exists saldos_atualizado_idx on public.saldos (atualizado_em);
create index if not exists saldos_conta_idx on public.saldos (conta_id, data);

drop trigger if exists contas_atualizado on public.contas;
create trigger contas_atualizado before insert or update on public.contas
  for each row execute function public.marca_atualizacao();
drop trigger if exists saldos_atualizado on public.saldos;
create trigger saldos_atualizado before insert or update on public.saldos
  for each row execute function public.marca_atualizacao();
drop trigger if exists contas_autor on public.contas;
create trigger contas_autor before insert or update on public.contas
  for each row execute function public.marca_autor();
drop trigger if exists saldos_autor on public.saldos;
create trigger saldos_autor before insert or update on public.saldos
  for each row execute function public.marca_autor();

alter table public.contas enable row level security;
alter table public.saldos enable row level security;
drop policy if exists familia_contas on public.contas;
create policy familia_contas on public.contas for all to authenticated using (public.eh_familia()) with check (public.eh_familia());
drop policy if exists familia_saldos on public.saldos;
create policy familia_saldos on public.saldos for all to authenticated using (public.eh_familia()) with check (public.eh_familia());
grant select, insert, update, delete on public.contas, public.saldos to authenticated;

insert into public.contas (id, nome, ordem) values
  ('c-nubank-cris-turbo','Nubank Cris - Caixinha turbo',1),
  ('c-nubank-cris-reserva','Nubank Cris - Reserva',2),
  ('c-nubank-kel-turbo','Nubank Kel - Caixinha turbo',3),
  ('c-nubank-kel-reserva','Nubank Kel - Reserva',4),
  ('c-nubank-kel-airbnb','Nubank Kel - Airbnb',5)
on conflict (id) do nothing;
