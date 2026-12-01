'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'previsoes.db');

const RELATIONSHIP_SECTIONS = {
  solteiros: {
    key: 'solteiros',
    label: 'Solteiros',
    options: [
      { value: 'vai_namorar', label: 'Vai namorar' },
      { value: 'vai_ficar_solteiro', label: 'Vai ficar solteiro(a)' },
    ],
  },
  namorando: {
    key: 'namorando',
    label: 'Namorando',
    options: [
      { value: 'vai_noivar', label: 'Vai noivar' },
      { value: 'vai_terminar', label: 'Vai terminar' },
    ],
  },
  noivos: {
    key: 'noivos',
    label: 'Noivos',
    options: [
      { value: 'vai_casar', label: 'Vai casar' },
      { value: 'vai_terminar', label: 'Vai terminar' },
    ],
  },
  casados: {
    key: 'casados',
    label: 'Casados',
    options: [
      { value: 'vai_ficar_junto', label: 'Vai ficar junto' },
      { value: 'vai_divorciar', label: 'Vai divorciar' },
    ],
  },
};

const PREGNANCY_OPTIONS = [
  { value: 'vai_engravidar', label: 'Vai engravidar' },
  { value: 'nao_vai_engravidar', label: 'Não vai engravidar' },
];

let db;

function normalizeNameKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function hashAnonToken(token) {
  return crypto
    .createHash('sha256')
    .update(`previsoes-anon-v1:${String(token)}`)
    .digest('hex');
}

function initDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS relationship_people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      section TEXT NOT NULL CHECK(section IN ('solteiros', 'namorando', 'noivos', 'casados')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS relationship_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      person_id INTEGER NOT NULL REFERENCES relationship_people(id) ON DELETE CASCADE,
      choice TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(participant_id, person_id)
    );

    CREATE TABLE IF NOT EXISTS pregnancy_people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pregnancy_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      person_id INTEGER NOT NULL REFERENCES pregnancy_people(id) ON DELETE CASCADE,
      choice TEXT NOT NULL CHECK(choice IN ('vai_engravidar', 'nao_vai_engravidar')),
      updated_at TEXT NOT NULL,
      UNIQUE(participant_id, person_id)
    );

    CREATE TABLE IF NOT EXISTS world_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      tag TEXT NOT NULL DEFAULT 'Geral',
      response_type TEXT NOT NULL CHECK(response_type IN ('options', 'open')),
      options_json TEXT NOT NULL DEFAULT '[]',
      placeholder TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS world_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES world_topics(id) ON DELETE CASCADE,
      answer TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(participant_id, topic_id)
    );

    -- Estritamente anônimo: sem participant_id, sem autor, sem IP
    CREATE TABLE IF NOT EXISTS custom_predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- Estritamente anônimo: usa apenas hash de token aleatório desvinculado do participante
    CREATE TABLE IF NOT EXISTS custom_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prediction_id INTEGER NOT NULL REFERENCES custom_predictions(id) ON DELETE CASCADE,
      voter_hash TEXT NOT NULL,
      vote TEXT NOT NULL CHECK(vote IN ('agree', 'disagree', 'blank')),
      updated_at TEXT NOT NULL,
      UNIQUE(prediction_id, voter_hash)
    );
  `);

  ensureDefaultSettings();
  seedInitialExamplesIfNeeded();
  return db;
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function ensureDefaultSettings() {
  const defaults = {
    year: '2027',
    show_results: 'true',
    voting_open: 'true',
  };
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaults)) {
    stmt.run(k, v);
  }
}

function seedInitialExamplesIfNeeded() {
  if (getSetting('seeded', '') === 'true') return;

  const now = new Date().toISOString();

  const relStmt = db.prepare(
    'INSERT INTO relationship_people (name, section, sort_order, created_at) VALUES (?, ?, ?, ?)'
  );
  const sampleRel = [
    ['Lucas', 'solteiros', 1],
    ['Mariana', 'solteiros', 2],
    ['Pedro', 'solteiros', 3],
    ['Ana & Rafael', 'namorando', 1],
    ['Camila & Bruno', 'namorando', 2],
    ['Fernanda & Tiago', 'noivos', 1],
    ['Juliana & Marcos', 'casados', 1],
  ];
  for (const [name, section, order] of sampleRel) {
    relStmt.run(name, section, order, now);
  }

  const pregStmt = db.prepare(
    'INSERT INTO pregnancy_people (name, sort_order, created_at) VALUES (?, ?, ?)'
  );
  ['Beatriz', 'Carla', 'Patrícia'].forEach((name, idx) => {
    pregStmt.run(name, idx + 1, now);
  });

  const worldStmt = db.prepare(
    'INSERT INTO world_topics (title, tag, response_type, options_json, placeholder, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const sampleWorld = [
    [
      'Valor do dólar em 31/12/2027',
      'Economia',
      'open',
      '[]',
      'Ex: R$ 5,85',
      1,
    ],
    [
      'Quem vence a Copa do Brasil 2027?',
      'Esporte',
      'open',
      '[]',
      'Digite o time campeão',
      2,
    ],
    [
      'Quem vence a Libertadores 2027?',
      'Esporte',
      'options',
      JSON.stringify([
        'Flamengo',
        'Palmeiras',
        'Botafogo',
        'Atlético-MG',
        'Outro time brasileiro',
        'Time estrangeiro',
      ]),
      '',
      3,
    ],
    [
      'Neymar vai ter outro filho em 2027?',
      'Celebridades',
      'options',
      JSON.stringify(['Sim, com certeza', 'Não']),
      '',
      4,
    ],
  ];
  for (const [title, tag, type, opts, placeholder, order] of sampleWorld) {
    worldStmt.run(title, tag, type, opts, placeholder, order, now);
  }

  const customStmt = db.prepare(
    'INSERT INTO custom_predictions (text, created_at) VALUES (?, ?)'
  );
  customStmt.run(
    'Pelo menos duas pessoas do grupo vão mudar de cidade em 2027',
    now
  );
  customStmt.run(
    'Alguém da galera vai entrar na fase fitness e correr uma meia maratona',
    now
  );

  setSetting('seeded', 'true');
}

function getPublicSettings() {
  return {
    year: getSetting('year', '2027'),
    show_results: getSetting('show_results', 'true') === 'true',
    voting_open: getSetting('voting_open', 'true') === 'true',
  };
}

// --- Participants ---

function registerOrGetParticipant(rawName) {
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 60) {
    throw new Error('Informe um nome entre 2 e 60 caracteres.');
  }
  const key = normalizeNameKey(cleanName);
  const existing = db
    .prepare('SELECT id, name, created_at FROM participants WHERE name_key = ?')
    .get(key);
  if (existing) {
    return { participant: existing, isReturning: true };
  }
  const now = new Date().toISOString();
  const result = db
    .prepare('INSERT INTO participants (name, name_key, created_at) VALUES (?, ?, ?)')
    .run(cleanName, key, now);
  return {
    participant: {
      id: Number(result.lastInsertRowid),
      name: cleanName,
      created_at: now,
    },
    isReturning: false,
  };
}

function getParticipantById(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  return (
    db
      .prepare('SELECT id, name, created_at FROM participants WHERE id = ?')
      .get(numericId) || null
  );
}

function listParticipantsWithStats() {
  const participants = db
    .prepare('SELECT id, name, created_at FROM participants ORDER BY created_at DESC')
    .all();

  const relCount = db.prepare('SELECT COUNT(*) AS c FROM relationship_people').get().c;
  const pregCount = db.prepare('SELECT COUNT(*) AS c FROM pregnancy_people').get().c;
  const worldCount = db.prepare('SELECT COUNT(*) AS c FROM world_topics').get().c;
  const totalItems = relCount + pregCount + worldCount;

  const relVotes = db
    .prepare('SELECT participant_id, COUNT(*) AS c FROM relationship_votes GROUP BY participant_id')
    .all();
  const pregVotes = db
    .prepare('SELECT participant_id, COUNT(*) AS c FROM pregnancy_votes GROUP BY participant_id')
    .all();
  const worldVotes = db
    .prepare('SELECT participant_id, COUNT(*) AS c FROM world_votes GROUP BY participant_id')
    .all();

  const mapBy = (rows) => new Map(rows.map((r) => [r.participant_id, r.c]));
  const relMap = mapBy(relVotes);
  const pregMap = mapBy(pregVotes);
  const worldMap = mapBy(worldVotes);

  return participants.map((p) => {
    const r = relMap.get(p.id) || 0;
    const pr = pregMap.get(p.id) || 0;
    const w = worldMap.get(p.id) || 0;
    return {
      ...p,
      votes: {
        relationship: r,
        pregnancy: pr,
        world: w,
        total: r + pr + w,
      },
      total_items: totalItems,
    };
  });
}

function deleteParticipant(id) {
  const result = db.prepare('DELETE FROM participants WHERE id = ?').run(Number(id));
  return result.changes > 0;
}

// --- Relationship ---

function listRelationshipPeople() {
  return db
    .prepare(
      'SELECT id, name, section, sort_order, created_at FROM relationship_people ORDER BY sort_order ASC, id ASC'
    )
    .all();
}

function addRelationshipPeople(namesList, section) {
  if (!RELATIONSHIP_SECTIONS[section]) {
    throw new Error('Seção de relacionamento inválida.');
  }
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);

  if (cleanNames.length === 0) {
    throw new Error('Informe pelo menos um nome válido.');
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM relationship_people WHERE section = ?')
    .get(section);
  let order = maxRow.m;
  const now = new Date().toISOString();
  const stmt = db.prepare(
    'INSERT INTO relationship_people (name, section, sort_order, created_at) VALUES (?, ?, ?, ?)'
  );
  const inserted = [];
  for (const name of cleanNames) {
    order += 1;
    const res = stmt.run(name, section, order, now);
    inserted.push({
      id: Number(res.lastInsertRowid),
      name,
      section,
      sort_order: order,
      created_at: now,
    });
  }
  return inserted;
}

function updateRelationshipPerson(id, { name, section }) {
  const existing = db
    .prepare('SELECT id, name, section FROM relationship_people WHERE id = ?')
    .get(Number(id));
  if (!existing) return null;

  const newName = name !== undefined ? String(name).trim().replace(/\s+/g, ' ') : existing.name;
  const newSection = section !== undefined ? section : existing.section;

  if (!newName || newName.length > 80) {
    throw new Error('Nome inválido.');
  }
  if (!RELATIONSHIP_SECTIONS[newSection]) {
    throw new Error('Seção inválida.');
  }

  // Se mudou de seção, limpa votos incompatíveis dessa pessoa
  if (newSection !== existing.section) {
    db.prepare('DELETE FROM relationship_votes WHERE person_id = ?').run(existing.id);
  }

  db.prepare('UPDATE relationship_people SET name = ?, section = ? WHERE id = ?').run(
    newName,
    newSection,
    existing.id
  );
  return db
    .prepare('SELECT id, name, section, sort_order, created_at FROM relationship_people WHERE id = ?')
    .get(existing.id);
}

function deleteRelationshipPerson(id) {
  const res = db.prepare('DELETE FROM relationship_people WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

function voteRelationship(participantId, personId, choice) {
  const person = db
    .prepare('SELECT id, section FROM relationship_people WHERE id = ?')
    .get(Number(personId));
  if (!person) throw new Error('Pessoa não encontrada.');

  const allowed = RELATIONSHIP_SECTIONS[person.section].options.map((o) => o.value);
  if (!allowed.includes(choice)) {
    throw new Error('Opção de voto inválida para esta seção.');
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO relationship_votes (participant_id, person_id, choice, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(participant_id, person_id) DO UPDATE SET choice = excluded.choice, updated_at = excluded.updated_at`
  ).run(Number(participantId), person.id, choice, now);

  return { person_id: person.id, choice, updated_at: now };
}

// --- Pregnancy ---

function listPregnancyPeople() {
  return db
    .prepare(
      'SELECT id, name, sort_order, created_at FROM pregnancy_people ORDER BY sort_order ASC, id ASC'
    )
    .all();
}

function addPregnancyPeople(namesList) {
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);

  if (cleanNames.length === 0) {
    throw new Error('Informe pelo menos um nome válido.');
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM pregnancy_people')
    .get();
  let order = maxRow.m;
  const now = new Date().toISOString();
  const stmt = db.prepare(
    'INSERT INTO pregnancy_people (name, sort_order, created_at) VALUES (?, ?, ?)'
  );
  const inserted = [];
  for (const name of cleanNames) {
    order += 1;
    const res = stmt.run(name, order, now);
    inserted.push({
      id: Number(res.lastInsertRowid),
      name,
      sort_order: order,
      created_at: now,
    });
  }
  return inserted;
}

function updatePregnancyPerson(id, { name }) {
  const existing = db
    .prepare('SELECT id, name FROM pregnancy_people WHERE id = ?')
    .get(Number(id));
  if (!existing) return null;

  const newName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!newName || newName.length > 80) {
    throw new Error('Nome inválido.');
  }
  db.prepare('UPDATE pregnancy_people SET name = ? WHERE id = ?').run(newName, existing.id);
  return db
    .prepare('SELECT id, name, sort_order, created_at FROM pregnancy_people WHERE id = ?')
    .get(existing.id);
}

function deletePregnancyPerson(id) {
  const res = db.prepare('DELETE FROM pregnancy_people WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

function votePregnancy(participantId, personId, choice) {
  const person = db
    .prepare('SELECT id FROM pregnancy_people WHERE id = ?')
    .get(Number(personId));
  if (!person) throw new Error('Pessoa não encontrada.');

  const allowed = PREGNANCY_OPTIONS.map((o) => o.value);
  if (!allowed.includes(choice)) {
    throw new Error('Opção de voto inválida.');
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO pregnancy_votes (participant_id, person_id, choice, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(participant_id, person_id) DO UPDATE SET choice = excluded.choice, updated_at = excluded.updated_at`
  ).run(Number(participantId), person.id, choice, now);

  return { person_id: person.id, choice, updated_at: now };
}

// --- Brasil e Mundo ---

function parseTopicRow(row) {
  let options = [];
  try {
    options = JSON.parse(row.options_json || '[]');
  } catch {
    options = [];
  }
  return {
    id: row.id,
    title: row.title,
    tag: row.tag,
    response_type: row.response_type,
    options,
    placeholder: row.placeholder,
    sort_order: row.sort_order,
    created_at: row.created_at,
  };
}

function listWorldTopics() {
  const rows = db
    .prepare(
      'SELECT id, title, tag, response_type, options_json, placeholder, sort_order, created_at FROM world_topics ORDER BY sort_order ASC, id ASC'
    )
    .all();
  return rows.map(parseTopicRow);
}

function createWorldTopic({ title, tag = 'Geral', response_type, options = [], placeholder = '' }) {
  const cleanTitle = String(title || '').trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 180) {
    throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
  }
  if (!['options', 'open'].includes(response_type)) {
    throw new Error('Tipo de resposta inválido.');
  }
  const cleanTag = String(tag || 'Geral').trim().slice(0, 40) || 'Geral';
  const cleanPlaceholder = String(placeholder || '').trim().slice(0, 120);

  let cleanOptions = [];
  if (response_type === 'options') {
    cleanOptions = (Array.isArray(options) ? options : [])
      .map((o) => String(o || '').trim())
      .filter((o) => o.length > 0 && o.length <= 100);
    // Deduplicate preserving order
    cleanOptions = [...new Set(cleanOptions)];
    if (cleanOptions.length < 2) {
      throw new Error('Informe pelo menos 2 opções de resposta.');
    }
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM world_topics')
    .get();
  const order = maxRow.m + 1;
  const now = new Date().toISOString();

  const res = db
    .prepare(
      'INSERT INTO world_topics (title, tag, response_type, options_json, placeholder, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      cleanTitle,
      cleanTag,
      response_type,
      JSON.stringify(cleanOptions),
      cleanPlaceholder,
      order,
      now
    );

  return parseTopicRow(
    db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(res.lastInsertRowid))
  );
}

function updateWorldTopic(id, payload) {
  const existingRow = db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(id));
  if (!existingRow) return null;
  const existing = parseTopicRow(existingRow);

  const cleanTitle =
    payload.title !== undefined ? String(payload.title).trim() : existing.title;
  const cleanTag =
    payload.tag !== undefined ? String(payload.tag || 'Geral').trim().slice(0, 40) || 'Geral' : existing.tag;
  const responseType =
    payload.response_type !== undefined ? payload.response_type : existing.response_type;
  const cleanPlaceholder =
    payload.placeholder !== undefined
      ? String(payload.placeholder || '').trim().slice(0, 120)
      : existing.placeholder;

  if (cleanTitle.length < 3 || cleanTitle.length > 180) {
    throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
  }
  if (!['options', 'open'].includes(responseType)) {
    throw new Error('Tipo de resposta inválido.');
  }

  let cleanOptions = existing.options;
  if (responseType === 'options') {
    if (payload.options !== undefined) {
      cleanOptions = (Array.isArray(payload.options) ? payload.options : [])
        .map((o) => String(o || '').trim())
        .filter((o) => o.length > 0 && o.length <= 100);
      cleanOptions = [...new Set(cleanOptions)];
    }
    if (cleanOptions.length < 2) {
      throw new Error('Informe pelo menos 2 opções de resposta.');
    }
  } else {
    cleanOptions = [];
  }

  db.prepare(
    'UPDATE world_topics SET title = ?, tag = ?, response_type = ?, options_json = ?, placeholder = ? WHERE id = ?'
  ).run(
    cleanTitle,
    cleanTag,
    responseType,
    JSON.stringify(cleanOptions),
    cleanPlaceholder,
    existing.id
  );

  return parseTopicRow(db.prepare('SELECT * FROM world_topics WHERE id = ?').get(existing.id));
}

function deleteWorldTopic(id) {
  const res = db.prepare('DELETE FROM world_topics WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

function voteWorldTopic(participantId, topicId, answer) {
  const topicRow = db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(topicId));
  if (!topicRow) throw new Error('Tema não encontrado.');
  const topic = parseTopicRow(topicRow);

  const cleanAnswer = String(answer || '').trim();
  if (!cleanAnswer) {
    // Permite limpar resposta aberta se enviada vazia
    db.prepare('DELETE FROM world_votes WHERE participant_id = ? AND topic_id = ?').run(
      Number(participantId),
      topic.id
    );
    return { topic_id: topic.id, answer: '', cleared: true };
  }
  if (cleanAnswer.length > 240) {
    throw new Error('A resposta deve ter no máximo 240 caracteres.');
  }
  if (topic.response_type === 'options' && !topic.options.includes(cleanAnswer)) {
    throw new Error('Opção selecionada não pertence a este tema.');
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO world_votes (participant_id, topic_id, answer, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(participant_id, topic_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`
  ).run(Number(participantId), topic.id, cleanAnswer, now);

  return { topic_id: topic.id, answer: cleanAnswer, updated_at: now };
}

// --- Outros (100% Anônimo) ---

function listCustomPredictions(anonToken) {
  const predictions = db
    .prepare('SELECT id, text, created_at FROM custom_predictions ORDER BY id DESC')
    .all();

  const tallyRows = db
    .prepare(
      'SELECT prediction_id, vote, COUNT(*) AS c FROM custom_votes GROUP BY prediction_id, vote'
    )
    .all();

  const tallyMap = new Map();
  for (const row of tallyRows) {
    if (!tallyMap.has(row.prediction_id)) {
      tallyMap.set(row.prediction_id, { agree: 0, disagree: 0, blank: 0 });
    }
    tallyMap.get(row.prediction_id)[row.vote] = row.c;
  }

  const myVotesMap = new Map();
  if (anonToken && String(anonToken).trim().length >= 8) {
    const hash = hashAnonToken(anonToken);
    const rows = db
      .prepare('SELECT prediction_id, vote FROM custom_votes WHERE voter_hash = ?')
      .all(hash);
    for (const r of rows) {
      myVotesMap.set(r.prediction_id, r.vote);
    }
  }

  return predictions.map((p) => ({
    id: p.id,
    text: p.text,
    created_at: p.created_at,
    counts: tallyMap.get(p.id) || { agree: 0, disagree: 0, blank: 0 },
    my_vote: myVotesMap.get(p.id) || null,
  }));
}

function createCustomPrediction(text) {
  const cleanText = String(text || '').trim().replace(/\s+/g, ' ');
  if (cleanText.length < 5 || cleanText.length > 280) {
    throw new Error('A previsão deve ter entre 5 e 280 caracteres.');
  }
  const now = new Date().toISOString();
  const res = db
    .prepare('INSERT INTO custom_predictions (text, created_at) VALUES (?, ?)')
    .run(cleanText, now);
  return {
    id: Number(res.lastInsertRowid),
    text: cleanText,
    created_at: now,
    counts: { agree: 0, disagree: 0, blank: 0 },
    my_vote: null,
  };
}

function voteCustomPrediction(predictionId, anonToken, vote) {
  const pred = db
    .prepare('SELECT id FROM custom_predictions WHERE id = ?')
    .get(Number(predictionId));
  if (!pred) throw new Error('Previsão não encontrada.');

  if (!anonToken || String(anonToken).trim().length < 8) {
    throw new Error('Token anônimo inválido.');
  }
  const hash = hashAnonToken(anonToken);

  if (vote === null || vote === '' || vote === 'none') {
    db.prepare('DELETE FROM custom_votes WHERE prediction_id = ? AND voter_hash = ?').run(
      pred.id,
      hash
    );
  } else {
    if (!['agree', 'disagree', 'blank'].includes(vote)) {
      throw new Error('Voto inválido.');
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO custom_votes (prediction_id, voter_hash, vote, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(prediction_id, voter_hash) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`
    ).run(pred.id, hash, vote, now);
  }

  const tallyRows = db
    .prepare(
      'SELECT vote, COUNT(*) AS c FROM custom_votes WHERE prediction_id = ? GROUP BY vote'
    )
    .all(pred.id);
  const counts = { agree: 0, disagree: 0, blank: 0 };
  for (const r of tallyRows) counts[r.vote] = r.c;

  return {
    prediction_id: pred.id,
    my_vote: vote === null || vote === '' || vote === 'none' ? null : vote,
    counts,
  };
}

function deleteCustomPrediction(id) {
  const res = db.prepare('DELETE FROM custom_predictions WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

// --- Participant's own votes ---

function getParticipantVotes(participantId) {
  const pid = Number(participantId);
  const rel = db
    .prepare('SELECT person_id, choice FROM relationship_votes WHERE participant_id = ?')
    .all(pid);
  const preg = db
    .prepare('SELECT person_id, choice FROM pregnancy_votes WHERE participant_id = ?')
    .all(pid);
  const world = db
    .prepare('SELECT topic_id, answer FROM world_votes WHERE participant_id = ?')
    .all(pid);

  return {
    relationship: Object.fromEntries(rel.map((r) => [r.person_id, r.choice])),
    pregnancy: Object.fromEntries(preg.map((r) => [r.person_id, r.choice])),
    world: Object.fromEntries(world.map((r) => [r.topic_id, r.answer])),
  };
}

// --- Aggregated Results (Public when enabled, or always in Admin) ---

function getAggregatedResults() {
  const participantsCount = db.prepare('SELECT COUNT(*) AS c FROM participants').get().c;

  // Relationship results
  const relPeople = listRelationshipPeople();
  const relVotes = db
    .prepare(
      `SELECT rv.person_id, rv.choice, p.name AS participant_name
       FROM relationship_votes rv
       JOIN participants p ON p.id = rv.participant_id
       ORDER BY p.name ASC`
    )
    .all();

  const relByPerson = new Map();
  for (const v of relVotes) {
    if (!relByPerson.has(v.person_id)) relByPerson.set(v.person_id, []);
    relByPerson.get(v.person_id).push({ choice: v.choice, participant: v.participant_name });
  }

  const relationshipResults = relPeople.map((person) => {
    const votes = relByPerson.get(person.id) || [];
    const options = RELATIONSHIP_SECTIONS[person.section].options;
    const breakdown = options.map((opt) => {
      const voters = votes.filter((v) => v.choice === opt.value).map((v) => v.participant);
      return {
        value: opt.value,
        label: opt.label,
        count: voters.length,
        voters,
      };
    });
    return {
      ...person,
      total_votes: votes.length,
      breakdown,
    };
  });

  // Pregnancy results
  const pregPeople = listPregnancyPeople();
  const pregVotes = db
    .prepare(
      `SELECT pv.person_id, pv.choice, p.name AS participant_name
       FROM pregnancy_votes pv
       JOIN participants p ON p.id = pv.participant_id
       ORDER BY p.name ASC`
    )
    .all();

  const pregByPerson = new Map();
  for (const v of pregVotes) {
    if (!pregByPerson.has(v.person_id)) pregByPerson.set(v.person_id, []);
    pregByPerson.get(v.person_id).push({ choice: v.choice, participant: v.participant_name });
  }

  const pregnancyResults = pregPeople.map((person) => {
    const votes = pregByPerson.get(person.id) || [];
    const breakdown = PREGNANCY_OPTIONS.map((opt) => {
      const voters = votes.filter((v) => v.choice === opt.value).map((v) => v.participant);
      return {
        value: opt.value,
        label: opt.label,
        count: voters.length,
        voters,
      };
    });
    return {
      ...person,
      total_votes: votes.length,
      breakdown,
    };
  });

  // World results
  const topics = listWorldTopics();
  const worldVotes = db
    .prepare(
      `SELECT wv.topic_id, wv.answer, p.name AS participant_name
       FROM world_votes wv
       JOIN participants p ON p.id = wv.participant_id
       ORDER BY p.name ASC`
    )
    .all();

  const worldByTopic = new Map();
  for (const v of worldVotes) {
    if (!worldByTopic.has(v.topic_id)) worldByTopic.set(v.topic_id, []);
    worldByTopic.get(v.topic_id).push({ answer: v.answer, participant: v.participant_name });
  }

  const worldResults = topics.map((topic) => {
    const votes = worldByTopic.get(topic.id) || [];
    if (topic.response_type === 'options') {
      const breakdown = topic.options.map((opt) => {
        const voters = votes.filter((v) => v.answer === opt).map((v) => v.participant);
        return {
          label: opt,
          count: voters.length,
          voters,
        };
      });
      return {
        ...topic,
        total_votes: votes.length,
        breakdown,
      };
    }
    return {
      ...topic,
      total_votes: votes.length,
      answers: votes,
    };
  });

  // Custom results (estritamente anônimos!)
  const customResults = listCustomPredictions(null).map(({ id, text, created_at, counts }) => ({
    id,
    text,
    created_at,
    counts,
    total_votes: counts.agree + counts.disagree + counts.blank,
  }));

  return {
    participants_count: participantsCount,
    relationship: relationshipResults,
    pregnancy: pregnancyResults,
    world: worldResults,
    custom: customResults,
  };
}

function clearAllData() {
  db.exec(`
    DELETE FROM relationship_votes;
    DELETE FROM pregnancy_votes;
    DELETE FROM world_votes;
    DELETE FROM custom_votes;
    DELETE FROM relationship_people;
    DELETE FROM pregnancy_people;
    DELETE FROM world_topics;
    DELETE FROM custom_predictions;
    DELETE FROM participants;
  `);
}

module.exports = {
  RELATIONSHIP_SECTIONS,
  PREGNANCY_OPTIONS,
  initDb,
  getSetting,
  setSetting,
  getPublicSettings,
  registerOrGetParticipant,
  getParticipantById,
  listParticipantsWithStats,
  deleteParticipant,
  listRelationshipPeople,
  addRelationshipPeople,
  updateRelationshipPerson,
  deleteRelationshipPerson,
  voteRelationship,
  listPregnancyPeople,
  addPregnancyPeople,
  updatePregnancyPerson,
  deletePregnancyPerson,
  votePregnancy,
  listWorldTopics,
  createWorldTopic,
  updateWorldTopic,
  deleteWorldTopic,
  voteWorldTopic,
  listCustomPredictions,
  createCustomPrediction,
  voteCustomPrediction,
  deleteCustomPrediction,
  getParticipantVotes,
  getAggregatedResults,
  clearAllData,
};
