# Caixa da Família

Registro rápido das despesas da família. App web instalável (PWA) que funciona sem internet e sincroniza pelo Supabase.

- `index.html`, `app.js`: o app
- `sw.js`: guarda o app no aparelho para abrir offline
- Ao publicar: aumente `APP_VERSION` (app.js), `v` em `version.json` e `VERSAO` (sw.js). O app confere `version.json` ao abrir e se atualiza sozinho.
- `config.js`: endereço e chave pública do Supabase
- `supabase.sql`: tabelas e regras do banco
