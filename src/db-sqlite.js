'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const {
  RELATIONSHIP_SECTIONS,
  PREGNANCY_OPTIONS,
  STARTER_SEED,
  normalizeNameKey,
  hashAnonToken,
  parseTopicRow,
} = require('./constants');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'previsoes.db');

let db;

async function initDb() {
  if (db) return { backend: 'sqlite', tables_ready: true };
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

    CREATE TABLE IF NOT EXISTS custom_predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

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
  return { backend: 'sqlite', tables_ready: true };
}

async function checkHealth() {
  await initDb();
  return { ok: true, backend: 'sqlite', tables_ready: true };
}

function getSettingSync(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

async function setSetting(key, value) {
  await initDb();
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function ensureDefaultSettings() {
  const defaults = { year: '2027', show_results: 'true', voting_open: 'true' };
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaults)) stmt.run(k, v);
}

function seedInitialExamplesIfNeeded() {
  if (getSettingSync('seeded', '') === 'true') return;
  const now = new Date().toISOString();

  const relStmt = db.prepare(
    'INSERT INTO relationship_people (name, section, sort_order, created_at) VALUES (?, ?, ?, ?)'
  );
  for (const item of STARTER_SEED.relationship) {
    relStmt.run(item.name, item.section, item.sort_order, now);
  }

  const pregStmt = db.prepare(
    'INSERT INTO pregnancy_people (name, sort_order, created_at) VALUES (?, ?, ?)'
  );
  for (const item of STARTER_SEED.pregnancy) {
    pregStmt.run(item.name, item.sort_order, now);
  }

  const worldStmt = db.prepare(
    'INSERT INTO world_topics (title, tag, response_type, options_json, placeholder, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const item of STARTER_SEED.world) {
    worldStmt.run(
      item.title,
      item.tag,
      item.response_type,
      JSON.stringify(item.options_json),
      item.placeholder,
      item.sort_order,
      now
    );
  }

  const customStmt = db.prepare(
    'INSERT INTO custom_predictions (text, created_at) VALUES (?, ?)'
  );
  for (const item of STARTER_SEED.custom) {
    customStmt.run(item.text, now);
  }

  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('seeded', 'true');
}

async function getPublicSettings() {
  await initDb();
  return {
    year: getSettingSync('year', '2027'),
    show_results: getSettingSync('show_results', 'true') === 'true',
    voting_open: getSettingSync('voting_open', 'true') === 'true',
  };
}

async function registerOrGetParticipant(rawName) {
  await initDb();
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 60) {
    throw new Error('Informe um nome entre 2 e 60 caracteres.');
  }
  const key = normalizeNameKey(cleanName);
  const existing = db
    .prepare('SELECT id, name, created_at FROM participants WHERE name_key = ?')
    .get(key);
  if (existing) return { participant: existing, isReturning: true };

  const now = new Date().toISOString();
  const result = db
    .prepare('INSERT INTO participants (name, name_key, created_at) VALUES (?, ?, ?)')
    .run(cleanName, key, now);
  return {
    participant: { id: Number(result.lastInsertRowid), name: cleanName, created_at: now },
    isReturning: false,
  };
}

async function getParticipantById(id) {
  await initDb();
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  return (
    db.prepare('SELECT id, name, created_at FROM participants WHERE id = ?').get(numericId) || null
  );
}

async function listParticipantsWithStats() {
  await initDb();
  const participants = db
    .prepare('SELECT id, name, created_at FROM participants ORDER BY created_at DESC')
    .all();

  const relCount = db.prepare('SELECT COUNT(*) AS c FROM relationship_people').get().c;
  const pregCount = db.prepare('SELECT COUNT(*) AS c FROM pregnancy_people').get().c;
  const worldCount = db.prepare('SELECT COUNT(*) AS c FROM world_topics').get().c;
  const totalItems = relCount + pregCount + worldCount;

  const mapBy = (rows) => new Map(rows.map((r) => [r.participant_id, r.c]));
  const relMap = mapBy(
    db.prepare('SELECT participant_id, COUNT(*) AS c FROM relationship_votes GROUP BY participant_id').all()
  );
  const pregMap = mapBy(
    db.prepare('SELECT participant_id, COUNT(*) AS c FROM pregnancy_votes GROUP BY participant_id').all()
  );
  const worldMap = mapBy(
    db.prepare('SELECT participant_id, COUNT(*) AS c FROM world_votes GROUP BY participant_id').all()
  );

  return participants.map((p) => {
    const r = relMap.get(p.id) || 0;
    const pr = pregMap.get(p.id) || 0;
    const w = worldMap.get(p.id) || 0;
    return {
      ...p,
      votes: { relationship: r, pregnancy: pr, world: w, total: r + pr + w },
      total_items: totalItems,
    };
  });
}

async function deleteParticipant(id) {
  await initDb();
  return db.prepare('DELETE FROM participants WHERE id = ?').run(Number(id)).changes > 0;
}

async function listRelationshipPeople() {
  await initDb();
  return db
    .prepare(
      'SELECT id, name, section, sort_order, created_at FROM relationship_people ORDER BY sort_order ASC, id ASC'
    )
    .all();
}

async function addRelationshipPeople(namesList, section) {
  await initDb();
  if (!RELATIONSHIP_SECTIONS[section]) throw new Error('Seção de relacionamento inválida.');
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);
  if (cleanNames.length === 0) throw new Error('Informe pelo menos um nome válido.');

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
    inserted.push({ id: Number(res.lastInsertRowid), name, section, sort_order: order, created_at: now });
  }
  return inserted;
}

async function updateRelationshipPerson(id, { name, section }) {
  await initDb();
  const existing = db
    .prepare('SELECT id, name, section FROM relationship_people WHERE id = ?')
    .get(Number(id));
  if (!existing) return null;

  const newName = name !== undefined ? String(name).trim().replace(/\s+/g, ' ') : existing.name;
  const newSection = section !== undefined ? section : existing.section;
  if (!newName || newName.length > 80) throw new Error('Nome inválido.');
  if (!RELATIONSHIP_SECTIONS[newSection]) throw new Error('Seção inválida.');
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

async function deleteRelationshipPerson(id) {
  await initDb();
  return db.prepare('DELETE FROM relationship_people WHERE id = ?').run(Number(id)).changes > 0;
}

async function voteRelationship(participantId, personId, choice) {
  await initDb();
  const person = db
    .prepare('SELECT id, section FROM relationship_people WHERE id = ?')
    .get(Number(personId));
  if (!person) throw new Error('Pessoa não encontrada.');
  const allowed = RELATIONSHIP_SECTIONS[person.section].options.map((o) => o.value);
  if (!allowed.includes(choice)) throw new Error('Opção de voto inválida para esta seção.');

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO relationship_votes (participant_id, person_id, choice, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(participant_id, person_id) DO UPDATE SET choice = excluded.choice, updated_at = excluded.updated_at`
  ).run(Number(participantId), person.id, choice, now);
  return { person_id: person.id, choice, updated_at: now };
}

async function listPregnancyPeople() {
  await initDb();
  return db
    .prepare('SELECT id, name, sort_order, created_at FROM pregnancy_people ORDER BY sort_order ASC, id ASC')
    .all();
}

async function addPregnancyPeople(namesList) {
  await initDb();
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);
  if (cleanNames.length === 0) throw new Error('Informe pelo menos um nome válido.');

  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM pregnancy_people').get();
  let order = maxRow.m;
  const now = new Date().toISOString();
  const stmt = db.prepare(
    'INSERT INTO pregnancy_people (name, sort_order, created_at) VALUES (?, ?, ?)'
  );
  const inserted = [];
  for (const name of cleanNames) {
    order += 1;
    const res = stmt.run(name, order, now);
    inserted.push({ id: Number(res.lastInsertRowid), name, sort_order: order, created_at: now });
  }
  return inserted;
}

async function updatePregnancyPerson(id, { name }) {
  await initDb();
  const existing = db.prepare('SELECT id, name FROM pregnancy_people WHERE id = ?').get(Number(id));
  if (!existing) return null;
  const newName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!newName || newName.length > 80) throw new Error('Nome inválido.');
  db.prepare('UPDATE pregnancy_people SET name = ? WHERE id = ?').run(newName, existing.id);
  return db
    .prepare('SELECT id, name, sort_order, created_at FROM pregnancy_people WHERE id = ?')
    .get(existing.id);
}

async function deletePregnancyPerson(id) {
  await initDb();
  return db.prepare('DELETE FROM pregnancy_people WHERE id = ?').run(Number(id)).changes > 0;
}

async function votePregnancy(participantId, personId, choice) {
  await initDb();
  const person = db.prepare('SELECT id FROM pregnancy_people WHERE id = ?').get(Number(personId));
  if (!person) throw new Error('Pessoa não encontrada.');
  const allowed = PREGNANCY_OPTIONS.map((o) => o.value);
  if (!allowed.includes(choice)) throw new Error('Opção de voto inválida.');

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO pregnancy_votes (participant_id, person_id, choice, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(participant_id, person_id) DO UPDATE SET choice = excluded.choice, updated_at = excluded.updated_at`
  ).run(Number(participantId), person.id, choice, now);
  return { person_id: person.id, choice, updated_at: now };
}

async function listWorldTopics() {
  await initDb();
  return db
    .prepare(
      'SELECT id, title, tag, response_type, options_json, placeholder, sort_order, created_at FROM world_topics ORDER BY sort_order ASC, id ASC'
    )
    .all()
    .map(parseTopicRow);
}

async function createWorldTopic({ title, tag = 'Geral', response_type, options = [], placeholder = '' }) {
  await initDb();
  const cleanTitle = String(title || '').trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 180) {
    throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
  }
  if (!['options', 'open'].includes(response_type)) throw new Error('Tipo de resposta inválido.');
  const cleanTag = String(tag || 'Geral').trim().slice(0, 40) || 'Geral';
  const cleanPlaceholder = String(placeholder || '').trim().slice(0, 120);

  let cleanOptions = [];
  if (response_type === 'options') {
    cleanOptions = [...new Set((Array.isArray(options) ? options : []).map((o) => String(o || '').trim()).filter((o) => o.length > 0 && o.length <= 100))];
    if (cleanOptions.length < 2) throw new Error('Informe pelo menos 2 opções de resposta.');
  }

  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM world_topics').get();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      'INSERT INTO world_topics (title, tag, response_type, options_json, placeholder, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(cleanTitle, cleanTag, response_type, JSON.stringify(cleanOptions), cleanPlaceholder, maxRow.m + 1, now);
  return parseTopicRow(db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(res.lastInsertRowid)));
}

async function updateWorldTopic(id, payload) {
  await initDb();
  const existingRow = db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(id));
  if (!existingRow) return null;
  const existing = parseTopicRow(existingRow);

  const cleanTitle = payload.title !== undefined ? String(payload.title).trim() : existing.title;
  const cleanTag =
    payload.tag !== undefined
      ? String(payload.tag || 'Geral').trim().slice(0, 40) || 'Geral'
      : existing.tag;
  const responseType =
    payload.response_type !== undefined ? payload.response_type : existing.response_type;
  const cleanPlaceholder =
    payload.placeholder !== undefined
      ? String(payload.placeholder || '').trim().slice(0, 120)
      : existing.placeholder;

  if (cleanTitle.length < 3 || cleanTitle.length > 180) {
    throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
  }
  if (!['options', 'open'].includes(responseType)) throw new Error('Tipo de resposta inválido.');

  let cleanOptions = existing.options;
  if (responseType === 'options') {
    if (payload.options !== undefined) {
      cleanOptions = [...new Set((Array.isArray(payload.options) ? payload.options : []).map((o) => String(o || '').trim()).filter((o) => o.length > 0 && o.length <= 100))];
    }
    if (cleanOptions.length < 2) throw new Error('Informe pelo menos 2 opções de resposta.');
  } else {
    cleanOptions = [];
  }

  db.prepare(
    'UPDATE world_topics SET title = ?, tag = ?, response_type = ?, options_json = ?, placeholder = ? WHERE id = ?'
  ).run(cleanTitle, cleanTag, responseType, JSON.stringify(cleanOptions), cleanPlaceholder, existing.id);
  return parseTopicRow(db.prepare('SELECT * FROM world_topics WHERE id = ?').get(existing.id));
}

async function deleteWorldTopic(id) {
  await initDb();
  return db.prepare('DELETE FROM world_topics WHERE id = ?').run(Number(id)).changes > 0;
}

async function voteWorldTopic(participantId, topicId, answer) {
  await initDb();
  const topicRow = db.prepare('SELECT * FROM world_topics WHERE id = ?').get(Number(topicId));
  if (!topicRow) throw new Error('Tema não encontrado.');
  const topic = parseTopicRow(topicRow);

  const cleanAnswer = String(answer || '').trim();
  if (!cleanAnswer) {
    db.prepare('DELETE FROM world_votes WHERE participant_id = ? AND topic_id = ?').run(
      Number(participantId),
      topic.id
    );
    return { topic_id: topic.id, answer: '', cleared: true };
  }
  if (cleanAnswer.length > 240) throw new Error('A resposta deve ter no máximo 240 caracteres.');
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

async function listCustomPredictions(anonToken) {
  await initDb();
  const predictions = db
    .prepare('SELECT id, text, created_at FROM custom_predictions ORDER BY id DESC')
    .all();

  const tallyRows = db
    .prepare('SELECT prediction_id, vote, COUNT(*) AS c FROM custom_votes GROUP BY prediction_id, vote')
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
    for (const r of db.prepare('SELECT prediction_id, vote FROM custom_votes WHERE voter_hash = ?').all(hash)) {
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

async function createCustomPrediction(text) {
  await initDb();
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

async function voteCustomPrediction(predictionId, anonToken, vote) {
  await initDb();
  const pred = db.prepare('SELECT id FROM custom_predictions WHERE id = ?').get(Number(predictionId));
  if (!pred) throw new Error('Previsão não encontrada.');
  if (!anonToken || String(anonToken).trim().length < 8) throw new Error('Token anônimo inválido.');
  const hash = hashAnonToken(anonToken);

  if (vote === null || vote === '' || vote === 'none') {
    db.prepare('DELETE FROM custom_votes WHERE prediction_id = ? AND voter_hash = ?').run(pred.id, hash);
  } else {
    if (!['agree', 'disagree', 'blank'].includes(vote)) throw new Error('Voto inválido.');
    db.prepare(
      `INSERT INTO custom_votes (prediction_id, voter_hash, vote, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(prediction_id, voter_hash) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`
    ).run(pred.id, hash, vote, new Date().toISOString());
  }

  const counts = { agree: 0, disagree: 0, blank: 0 };
  for (const r of db
    .prepare('SELECT vote, COUNT(*) AS c FROM custom_votes WHERE prediction_id = ? GROUP BY vote')
    .all(pred.id)) {
    counts[r.vote] = r.c;
  }
  return {
    prediction_id: pred.id,
    my_vote: vote === null || vote === '' || vote === 'none' ? null : vote,
    counts,
  };
}

async function deleteCustomPrediction(id) {
  await initDb();
  return db.prepare('DELETE FROM custom_predictions WHERE id = ?').run(Number(id)).changes > 0;
}

async function getParticipantVotes(participantId) {
  await initDb();
  const pid = Number(participantId);
  return {
    relationship: Object.fromEntries(
      db.prepare('SELECT person_id, choice FROM relationship_votes WHERE participant_id = ?').all(pid).map((r) => [r.person_id, r.choice])
    ),
    pregnancy: Object.fromEntries(
      db.prepare('SELECT person_id, choice FROM pregnancy_votes WHERE participant_id = ?').all(pid).map((r) => [r.person_id, r.choice])
    ),
    world: Object.fromEntries(
      db.prepare('SELECT topic_id, answer FROM world_votes WHERE participant_id = ?').all(pid).map((r) => [r.topic_id, r.answer])
    ),
  };
}

async function getAggregatedResults() {
  await initDb();
  const participantsCount = db.prepare('SELECT COUNT(*) AS c FROM participants').get().c;

  const relPeople = await listRelationshipPeople();
  const relVotes = db
    .prepare(
      `SELECT rv.person_id, rv.choice, p.name AS participant_name
       FROM relationship_votes rv JOIN participants p ON p.id = rv.participant_id ORDER BY p.name ASC`
    )
    .all();
  const relByPerson = new Map();
  for (const v of relVotes) {
    if (!relByPerson.has(v.person_id)) relByPerson.set(v.person_id, []);
    relByPerson.get(v.person_id).push({ choice: v.choice, participant: v.participant_name });
  }
  const relationshipResults = relPeople.map((person) => {
    const votes = relByPerson.get(person.id) || [];
    const breakdown = RELATIONSHIP_SECTIONS[person.section].options.map((opt) => {
      const voters = votes.filter((v) => v.choice === opt.value).map((v) => v.participant);
      return { value: opt.value, label: opt.label, count: voters.length, voters };
    });
    return { ...person, total_votes: votes.length, breakdown };
  });

  const pregPeople = await listPregnancyPeople();
  const pregVotes = db
    .prepare(
      `SELECT pv.person_id, pv.choice, p.name AS participant_name
       FROM pregnancy_votes pv JOIN participants p ON p.id = pv.participant_id ORDER BY p.name ASC`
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
      return { value: opt.value, label: opt.label, count: voters.length, voters };
    });
    return { ...person, total_votes: votes.length, breakdown };
  });

  const topics = await listWorldTopics();
  const worldVotes = db
    .prepare(
      `SELECT wv.topic_id, wv.answer, p.name AS participant_name
       FROM world_votes wv JOIN participants p ON p.id = wv.participant_id ORDER BY p.name ASC`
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
        return { label: opt, count: voters.length, voters };
      });
      return { ...topic, total_votes: votes.length, breakdown };
    }
    return { ...topic, total_votes: votes.length, answers: votes };
  });

  const customPreds = await listCustomPredictions(null);
  const customResults = customPreds.map(({ id, text, created_at, counts }) => ({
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

async function clearAllData() {
  await initDb();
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
  checkHealth,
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
