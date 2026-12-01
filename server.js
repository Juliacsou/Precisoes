'use strict';

require('./src/env').loadEnv();

const http = require('node:http');
const db = require('./src/db');
const { appHandler } = require('./src/app-handler');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

async function start() {
  const status = await db.initDb();
  const server = http.createServer((req, res) => {
    appHandler(req, res).catch((err) => {
      console.error('Erro não tratado:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Erro interno no servidor.' }));
      }
    });
  });

  server.listen(PORT, HOST, () => {
    const label = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(
      `Previsões 2027 rodando em http://${label}:${PORT} [banco: ${status.backend}, tabelas: ${
        status.tables_ready ? 'prontas' : 'pendentes (execute supabase/schema.sql)'
      }]`
    );
  });
}

start().catch((err) => {
  console.error('Falha ao iniciar servidor:', err);
  process.exit(1);
});
