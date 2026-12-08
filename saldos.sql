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
