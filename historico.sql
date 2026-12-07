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
