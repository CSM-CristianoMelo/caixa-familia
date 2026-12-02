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
