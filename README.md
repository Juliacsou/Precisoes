# Previsões 2027 — Bolão entre Amigos

Site completo para fazer previsões do ano entre amigos, integrado ao **Supabase (PostgreSQL)** (com fallback local em SQLite caso as variáveis do Supabase não estejam configuradas) e área administrativa isolada em `/admin`.

## Funcionalidades

- **Inscrição simples pelo nome**: cada amigo entra digitando seu nome e pode retomar ou atualizar seus palpites depois.
- **Relacionamento (categoria principal)**:
  - **Solteiros**: Vai namorar ou Vai ficar solteiro(a)
  - **Namorando**: Vai noivar ou Vai terminar
  - **Noivos**: Vai casar ou Vai terminar
  - **Casados**: Vai ficar junto ou Vai divorciar
- **Grávidas (2027)**: votar se cada pessoa cadastrada vai ou não engravidar em 2027.
- **Brasil e Mundo**: temas diversos (economia, esporte, celebridades, política, mundo) com suporte a respostas por **Opções** ou **Campo aberto**.
- **Outros (100% Anônimo)**: qualquer pessoa pode publicar uma previsão personalizada e os outros podem votar **Concordo**, **Discordo**, **Voto em branco** ou não votar — sem armazenar nem exibir quem criou ou quem votou.
- **Área Admin (`/admin`)**:
  - Acessível **exclusivamente** pela URL `/admin` (sem nenhum link ou botão na home).
  - Cadastro, edição e exclusão de nomes em **Relacionamento** e **Grávidas**.
  - Cadastro e edição de temas em **Brasil e Mundo**, escolhendo o título e se a resposta é **Opções** ou **Campo aberto**.
  - Controle para abrir/encerrar votações, mostrar/ocultar resultados na home e moderar previsões anônimas.

## Configuração do Supabase

1. Abra o **SQL Editor** do seu projeto no Supabase e execute o conteúdo completo de [`supabase/schema.sql`](./supabase/schema.sql).
2. Copie `.env.example` para `.env` e preencha com as credenciais do seu projeto:
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY` (ou `SUPABASE_SERVICE_ROLE_KEY`)
3. **Nunca** faça commit do arquivo `.env` com chaves secretas (ele já está listado no `.gitignore`).

## Como executar localmente

Requisito: **Node.js 22+**.

```bash
npm start
```

- Site público: `/`
- Área admin: `/admin`
- Diagnóstico do banco: `/api/health`

## Deploy (Vercel / Render / Railway)

- O projeto já inclui `vercel.json` + `api/index.js` para deploy direto na **Vercel** e `server.js` para **Render**, **Railway** ou VPS.
- Configure as variáveis de ambiente `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (ou `SUPABASE_SERVICE_ROLE_KEY`) e, opcionalmente, `ADMIN_PASSWORD` no painel do provedor de hospedagem.
