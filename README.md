# Previsões 2027 — Bolão entre Amigos

Site completo para fazer previsões do ano entre amigos, com persistência em SQLite e área administrativa isolada em `/admin`.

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
  - Cadastro, edição e exclusão de nomes em **Relacionamento** e **Grávidas** (aceita um nome por linha ou vários separados por vírgula).
  - Cadastro, edição e exclusão de temas em **Brasil e Mundo**, escolhendo o título do tema e se a resposta é **Opções** ou **Campo aberto**.
  - Controle para abrir/encerrar votações, mostrar/ocultar resultados na home e moderar previsões anônimas.

## Como executar

Requisito: **Node.js 22+** (usa `node:sqlite` nativo, sem dependências externas).

```bash
npm start
```

- Site público: `http://localhost:3000/`
- Área admin: `http://localhost:3000/admin`

### Variáveis de ambiente opcionais

- `PORT`: porta do servidor (padrão: `3000`)
- `DB_PATH`: caminho do arquivo SQLite (padrão: `./data/previsoes.db`)
- `ADMIN_PASSWORD`: se definida, protege a rota `/admin` com senha
