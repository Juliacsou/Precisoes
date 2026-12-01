'use strict';

const crypto = require('node:crypto');
const db = require('./db');

const MAX_BODY_BYTES = 128 * 1024;

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Requisição muito grande.'), { status: 413 }));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function checkAdminAuth(req) {
  const configured = process.env.ADMIN_PASSWORD || '';
  if (!configured) return true;
  const provided = String(req.headers['x-admin-password'] || '');
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireParticipant(req) {
  const pid = req.headers['x-participant-id'];
  const participant = db.getParticipantById(pid);
  if (!participant) {
    throw Object.assign(new Error('Inscreva seu nome primeiro para votar.'), { status: 401 });
  }
  return participant;
}

function ensureVotingOpen() {
  if (!db.getPublicSettings().voting_open) {
    throw Object.assign(new Error('As votações estão encerradas no momento.'), { status: 403 });
  }
}

async function handleApi(req, res, pathname) {
  const method = req.method.toUpperCase();

  try {
    // --- Public API ---

    if (method === 'GET' && pathname === '/api/bootstrap') {
      const settings = db.getPublicSettings();
      const anonToken = req.headers['x-anon-token'] || null;
      const pid = req.headers['x-participant-id'];
      const participant = pid ? db.getParticipantById(pid) : null;
      const myVotes = participant
        ? db.getParticipantVotes(participant.id)
        : { relationship: {}, pregnancy: {}, world: {} };

      const participantsCount = db.listParticipantsWithStats().length;

      return sendJson(res, 200, {
        settings,
        meta: {
          relationship_sections: db.RELATIONSHIP_SECTIONS,
          pregnancy_options: db.PREGNANCY_OPTIONS,
        },
        participants_count: participantsCount,
        participant,
        my_votes: myVotes,
        relationship_people: db.listRelationshipPeople(),
        pregnancy_people: db.listPregnancyPeople(),
        world_topics: db.listWorldTopics(),
        custom_predictions: db.listCustomPredictions(anonToken),
      });
    }

    if (method === 'POST' && pathname === '/api/participants') {
      const body = await readJsonBody(req);
      const { participant, isReturning } = db.registerOrGetParticipant(body.name);
      const myVotes = db.getParticipantVotes(participant.id);
      return sendJson(res, isReturning ? 200 : 201, {
        participant,
        isReturning,
        my_votes: myVotes,
      });
    }

    if (method === 'POST' && pathname === '/api/votes/relationship') {
      ensureVotingOpen();
      const participant = requireParticipant(req);
      const body = await readJsonBody(req);
      const saved = db.voteRelationship(participant.id, body.person_id, body.choice);
      return sendJson(res, 200, { ok: true, vote: saved });
    }

    if (method === 'POST' && pathname === '/api/votes/pregnancy') {
      ensureVotingOpen();
      const participant = requireParticipant(req);
      const body = await readJsonBody(req);
      const saved = db.votePregnancy(participant.id, body.person_id, body.choice);
      return sendJson(res, 200, { ok: true, vote: saved });
    }

    if (method === 'POST' && pathname === '/api/votes/world') {
      ensureVotingOpen();
      const participant = requireParticipant(req);
      const body = await readJsonBody(req);
      const saved = db.voteWorldTopic(participant.id, body.topic_id, body.answer);
      return sendJson(res, 200, { ok: true, vote: saved });
    }

    // Estritamente anônimo: não lê nem armazena X-Participant-Id
    if (method === 'POST' && pathname === '/api/custom-predictions') {
      ensureVotingOpen();
      const body = await readJsonBody(req);
      const created = db.createCustomPrediction(body.text);
      return sendJson(res, 201, { ok: true, prediction: created });
    }

    // Estritamente anônimo: usa apenas X-Anon-Token
    const customVoteMatch = pathname.match(/^\/api\/custom-predictions\/(\d+)\/vote$/);
    if (method === 'POST' && customVoteMatch) {
      ensureVotingOpen();
      const anonToken = req.headers['x-anon-token'];
      const body = await readJsonBody(req);
      const result = db.voteCustomPrediction(customVoteMatch[1], anonToken, body.vote);
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'GET' && pathname === '/api/results') {
      const settings = db.getPublicSettings();
      if (!settings.show_results) {
        return sendJson(res, 403, { error: 'Os resultados estão ocultos no momento.' });
      }
      return sendJson(res, 200, db.getAggregatedResults());
    }

    // --- Admin API ---

    if (method === 'GET' && pathname === '/api/admin/auth-status') {
      return sendJson(res, 200, {
        password_required: Boolean(process.env.ADMIN_PASSWORD),
        authenticated: checkAdminAuth(req),
      });
    }

    if (pathname.startsWith('/api/admin/')) {
      if (!checkAdminAuth(req)) {
        return sendJson(res, 401, { error: 'Senha de administrador inválida.' });
      }

      if (method === 'GET' && pathname === '/api/admin/state') {
        return sendJson(res, 200, {
          settings: db.getPublicSettings(),
          meta: {
            relationship_sections: db.RELATIONSHIP_SECTIONS,
            pregnancy_options: db.PREGNANCY_OPTIONS,
          },
          relationship_people: db.listRelationshipPeople(),
          pregnancy_people: db.listPregnancyPeople(),
          world_topics: db.listWorldTopics(),
          custom_predictions: db.listCustomPredictions(null),
          participants: db.listParticipantsWithStats(),
          results: db.getAggregatedResults(),
        });
      }

      if (method === 'PUT' && pathname === '/api/admin/settings') {
        const body = await readJsonBody(req);
        if (typeof body.show_results === 'boolean') {
          db.setSetting('show_results', body.show_results ? 'true' : 'false');
        }
        if (typeof body.voting_open === 'boolean') {
          db.setSetting('voting_open', body.voting_open ? 'true' : 'false');
        }
        if (body.year !== undefined) {
          const cleanYear = String(body.year).trim().slice(0, 10);
          if (cleanYear) db.setSetting('year', cleanYear);
        }
        return sendJson(res, 200, { ok: true, settings: db.getPublicSettings() });
      }

      if (method === 'POST' && pathname === '/api/admin/relationship') {
        const body = await readJsonBody(req);
        const names = Array.isArray(body.names) ? body.names : [body.name];
        const inserted = db.addRelationshipPeople(names, body.section);
        return sendJson(res, 201, { ok: true, inserted });
      }

      const relIdMatch = pathname.match(/^\/api\/admin\/relationship\/(\d+)$/);
      if (relIdMatch) {
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = db.updateRelationshipPerson(relIdMatch[1], body);
          if (!updated) return sendJson(res, 404, { error: 'Pessoa não encontrada.' });
          return sendJson(res, 200, { ok: true, person: updated });
        }
        if (method === 'DELETE') {
          const removed = db.deleteRelationshipPerson(relIdMatch[1]);
          if (!removed) return sendJson(res, 404, { error: 'Pessoa não encontrada.' });
          return sendJson(res, 200, { ok: true });
        }
      }

      if (method === 'POST' && pathname === '/api/admin/pregnancy') {
        const body = await readJsonBody(req);
        const names = Array.isArray(body.names) ? body.names : [body.name];
        const inserted = db.addPregnancyPeople(names);
        return sendJson(res, 201, { ok: true, inserted });
      }

      const pregIdMatch = pathname.match(/^\/api\/admin\/pregnancy\/(\d+)$/);
      if (pregIdMatch) {
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = db.updatePregnancyPerson(pregIdMatch[1], body);
          if (!updated) return sendJson(res, 404, { error: 'Pessoa não encontrada.' });
          return sendJson(res, 200, { ok: true, person: updated });
        }
        if (method === 'DELETE') {
          const removed = db.deletePregnancyPerson(pregIdMatch[1]);
          if (!removed) return sendJson(res, 404, { error: 'Pessoa não encontrada.' });
          return sendJson(res, 200, { ok: true });
        }
      }

      if (method === 'POST' && pathname === '/api/admin/world') {
        const body = await readJsonBody(req);
        const created = db.createWorldTopic(body);
        return sendJson(res, 201, { ok: true, topic: created });
      }

      const worldIdMatch = pathname.match(/^\/api\/admin\/world\/(\d+)$/);
      if (worldIdMatch) {
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = db.updateWorldTopic(worldIdMatch[1], body);
          if (!updated) return sendJson(res, 404, { error: 'Tema não encontrado.' });
          return sendJson(res, 200, { ok: true, topic: updated });
        }
        if (method === 'DELETE') {
          const removed = db.deleteWorldTopic(worldIdMatch[1]);
          if (!removed) return sendJson(res, 404, { error: 'Tema não encontrado.' });
          return sendJson(res, 200, { ok: true });
        }
      }

      const customIdMatch = pathname.match(/^\/api\/admin\/custom\/(\d+)$/);
      if (method === 'DELETE' && customIdMatch) {
        const removed = db.deleteCustomPrediction(customIdMatch[1]);
        if (!removed) return sendJson(res, 404, { error: 'Previsão não encontrada.' });
        return sendJson(res, 200, { ok: true });
      }

      const participantIdMatch = pathname.match(/^\/api\/admin\/participants\/(\d+)$/);
      if (method === 'DELETE' && participantIdMatch) {
        const removed = db.deleteParticipant(participantIdMatch[1]);
        if (!removed) return sendJson(res, 404, { error: 'Participante não encontrado.' });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/admin/clear-all') {
        db.clearAllData();
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    const status = err.status || 400;
    return sendJson(res, status, { error: err.message || 'Erro interno no servidor.' });
  }
}

module.exports = { handleApi };
