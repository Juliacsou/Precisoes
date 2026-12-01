# Previsões 2027 — Bolão entre Amigos

Site 100% estático hospedado no **GitHub Pages** (`docs/`) com banco de dados no **Supabase (PostgreSQL)** e área administrativa isolada em `/admin`.

## Links (GitHub Pages)

- **Site público**: https://juliacsou.github.io/Precisoes/
- **Área Admin (somente via URL)**: https://juliacsou.github.io/Precisoes/admin

## Funcionalidades

- **Inscrição pelo nome**: cada amigo entra digitando seu nome e pode retomar ou atualizar seus palpites depois.
- **Relacionamento (categoria principal)**:
  - **Solteiros**: Vai namorar ou Vai ficar solteiro(a)
  - **Namorando**: Vai noivar ou Vai terminar
  - **Noivos**: Vai casar ou Vai terminar
  - **Casados**: Vai ficar junto ou Vai divorciar
- **Grávidas (2027)**: votar se cada pessoa cadastrada vai ou não engravidar em 2027.
- **Brasil e Mundo**: temas diversos (economia, esporte, celebridades, política, mundo) com respostas por **Opções** ou **Campo aberto**.
- **Outros (100% Anônimo)**: qualquer pessoa publica previsões personalizadas e os outros votam **Concordo**, **Discordo**, **Voto em branco** ou não votam — sem armazenar nem expor autor ou votantes (votos protegidos por funções RPC `SECURITY DEFINER` no PostgreSQL).
- **Área Admin (`/admin`)**:
  - Sem nenhum link ou botão na home pública — acessível exclusivamente por `/admin` na URL.
  - Cadastro, edição e exclusão de nomes em **Relacionamento** e **Grávidas**.
  - Cadastro e edição de temas em **Brasil e Mundo** escolhendo título e tipo de resposta (**Opções** ou **Campo aberto**).
  - Controle para abrir/encerrar votações, mostrar/ocultar resultados e moderar previsões anônimas.

## Configuração do banco (Supabase)

1. Abra o **SQL Editor** do seu projeto Supabase e execute o conteúdo completo de [`supabase/schema.sql`](./supabase/schema.sql).
2. O site em `docs/` utiliza apenas a **Publishable Key** do Supabase (segura para frontend estático) — nenhuma chave secreta ou `service_role` é incluída no repositório.

## Desenvolvimento local (opcional)

```bash
npm start
```
