'use strict';

const {
  RELATIONSHIP_SECTIONS,
  PREGNANCY_OPTIONS,
  STARTER_SEED,
  normalizeNameKey,
  hashAnonToken,
  parseTopicRow,
} = require('./constants');

function getConfig() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    '';
  if (!url || !key) {
    throw new Error('SUPABASE_URL e SUPABASE_SECRET_KEY/SUPABASE_SERVICE_ROLE_KEY são obrigatórios.');
  }
  return { url, key };
}

async function sbRequest(tablePath, { method = 'GET', query = '', body, prefer, onConflict } = {}) {
  const { url, key } = getConfig();
  const params = [];
  if (query) params.push(query);
  if (onConflict) params.push(`on_conflict=${encodeURIComponent(onConflict)}`);
  const qs = params.length ? `?${params.join('&')}` : '';

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (prefer) {
    headers.Prefer = prefer;
  }

  const res = await fetch(`${url}/rest/v1/${tablePath}${qs}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const code = data && typeof data === 'object' ? data.code : '';
    const msg =
      data && typeof data === 'object' ? data.message || data.details || JSON.stringify(data) : text;

    if (code === 'PGRST205' || code === '42P01') {
      const err = new Error(
        'As tabelas do Supabase ainda não foram criadas. Execute o arquivo supabase/schema.sql no SQL Editor do seu projeto Supabase.'
      );
      err.status = 503;
      err.code = 'TABLES_MISSING';
      throw err;
    }

    const err = new Error(`Erro no Supabase: ${msg || res.statusText}`);
    err.status = res.status >= 400 && res.status < 600 ? res.status : 500;
    throw err;
  }

  return data;
}

let seededChecked = false;

async function ensureSeeded() {
  if (seededChecked) return;
  const rows = await sbRequest('settings', {
    query: 'select=key,value',
  });
  const map = new Map((rows || []).map((r) => [r.key, r.value]));

  const defaults = [];
  if (!map.has('year')) defaults.push({ key: 'year', value: '2027' });
  if (!map.has('show_results')) defaults.push({ key: 'show_results', value: 'true' });
  if (!map.has('voting_open')) defaults.push({ key: 'voting_open', value: 'true' });
  if (defaults.length > 0) {
    await sbRequest('settings', {
      method: 'POST',
      body: defaults,
      onConflict: 'key',
      prefer: 'resolution=ignore-duplicates',
    });
  }

  if (map.get('seeded') !== 'true') {
    const existingRel = await sbRequest('relationship_people', { query: 'select=id&limit=1' });
    const existingPreg = await sbRequest('pregnancy_people', { query: 'select=id&limit=1' });
    const existingWorld = await sbRequest('world_topics', { query: 'select=id&limit=1' });

    const isEmpty =
      (!existingRel || existingRel.length === 0) &&
      (!existingPreg || existingPreg.length === 0) &&
      (!existingWorld || existingWorld.length === 0);

    if (isEmpty) {
      await sbRequest('relationship_people', {
        method: 'POST',
        body: STARTER_SEED.relationship,
      });
      await sbRequest('pregnancy_people', {
        method: 'POST',
        body: STARTER_SEED.pregnancy,
      });
      await sbRequest('world_topics', {
        method: 'POST',
        body: STARTER_SEED.world,
      });
      await sbRequest('custom_predictions', {
        method: 'POST',
        body: STARTER_SEED.custom,
      });
    }

    await sbRequest('settings', {
      method: 'POST',
      body: { key: 'seeded', value: 'true' },
      onConflict: 'key',
      prefer: 'resolution=merge-duplicates',
    });
  }

  seededChecked = true;
}

async function initDb() {
  try {
    await ensureSeeded();
    return { backend: 'supabase', tables_ready: true };
  } catch (err) {
    if (err.code === 'TABLES_MISSING') {
      console.warn('[Supabase] Aviso:', err.message);
      return { backend: 'supabase', tables_ready: false };
    }
    throw err;
  }
}

async function checkHealth() {
  try {
    await ensureSeeded();
    return { ok: true, backend: 'supabase', tables_ready: true };
  } catch (err) {
    return {
      ok: false,
      backend: 'supabase',
      tables_ready: err.code !== 'TABLES_MISSING',
      error: err.message,
    };
  }
}

// --- Settings ---

async function setSetting(key, value) {
  await ensureSeeded();
  await sbRequest('settings', {
    method: 'POST',
    body: { key: String(key), value: String(value) },
    onConflict: 'key',
    prefer: 'resolution=merge-duplicates',
  });
}

async function getPublicSettings() {
  await ensureSeeded();
  const rows = await sbRequest('settings', { query: 'select=key,value' });
  const map = new Map((rows || []).map((r) => [r.key, r.value]));
  return {
    year: map.get('year') || '2027',
    show_results: (map.get('show_results') || 'true') === 'true',
    voting_open: (map.get('voting_open') || 'true') === 'true',
  };
}

// --- Participants ---

async function registerOrGetParticipant(rawName) {
  await ensureSeeded();
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 60) {
    throw new Error('Informe um nome entre 2 e 60 caracteres.');
  }
  const key = normalizeNameKey(cleanName);

  const existing = await sbRequest('participants', {
    query: `select=id,name,created_at&name_key=eq.${encodeURIComponent(key)}&limit=1`,
  });
  if (existing && existing.length > 0) {
    return {
      participant: {
        id: Number(existing[0].id),
        name: existing[0].name,
        created_at: existing[0].created_at,
      },
      isReturning: true,
    };
  }

  const inserted = await sbRequest('participants', {
    method: 'POST',
    body: { name: cleanName, name_key: key },
    prefer: 'return=representation',
  });
  const row = inserted[0];
  return {
    participant: {
      id: Number(row.id),
      name: row.name,
      created_at: row.created_at,
    },
    isReturning: false,
  };
}

async function getParticipantById(id) {
  await ensureSeeded();
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  const rows = await sbRequest('participants', {
    query: `select=id,name,created_at&id=eq.${numericId}&limit=1`,
  });
  if (!rows || rows.length === 0) return null;
  return {
    id: Number(rows[0].id),
    name: rows[0].name,
    created_at: rows[0].created_at,
  };
}

async function listParticipantsWithStats() {
  await ensureSeeded();
  const [participants, relPeople, pregPeople, worldTopics, relVotes, pregVotes, worldVotes] =
    await Promise.all([
      sbRequest('participants', { query: 'select=id,name,created_at&order=created_at.desc' }),
      sbRequest('relationship_people', { query: 'select=id' }),
      sbRequest('pregnancy_people', { query: 'select=id' }),
      sbRequest('world_topics', { query: 'select=id' }),
      sbRequest('relationship_votes', { query: 'select=participant_id' }),
      sbRequest('pregnancy_votes', { query: 'select=participant_id' }),
      sbRequest('world_votes', { query: 'select=participant_id' }),
    ]);

  const totalItems =
    (relPeople || []).length + (pregPeople || []).length + (worldTopics || []).length;

  const countByPid = (rows) => {
    const m = new Map();
    for (const r of rows || []) {
      const pid = Number(r.participant_id);
      m.set(pid, (m.get(pid) || 0) + 1);
    }
    return m;
  };

  const relMap = countByPid(relVotes);
  const pregMap = countByPid(pregVotes);
  const worldMap = countByPid(worldVotes);

  return (participants || []).map((p) => {
    const pid = Number(p.id);
    const r = relMap.get(pid) || 0;
    const pr = pregMap.get(pid) || 0;
    const w = worldMap.get(pid) || 0;
    return {
      id: pid,
      name: p.name,
      created_at: p.created_at,
      votes: { relationship: r, pregnancy: pr, world: w, total: r + pr + w },
      total_items: totalItems,
    };
  });
}

async function deleteParticipant(id) {
  await ensureSeeded();
  const deleted = await sbRequest('participants', {
    method: 'DELETE',
    query: `id=eq.${Number(id)}`,
    prefer: 'return=representation',
  });
  return Array.isArray(deleted) && deleted.length > 0;
}

// --- Relationship ---

async function listRelationshipPeople() {
  await ensureSeeded();
  const rows = await sbRequest('relationship_people', {
    query: 'select=id,name,section,sort_order,created_at&order=sort_order.asc,id.asc',
  });
  return (rows || []).map((r) => ({ ...r, id: Number(r.id) }));
}

async function addRelationshipPeople(namesList, section) {
  await ensureSeeded();
  if (!RELATIONSHIP_SECTIONS[section]) {
    throw new Error('Seção de relacionamento inválida.');
  }
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);

  if (cleanNames.length === 0) {
    throw new Error('Informe pelo menos um nome válido.');
  }

  const maxRows = await sbRequest('relationship_people', {
    query: `select=sort_order&section=eq.${encodeURIComponent(section)}&order=sort_order.desc&limit=1`,
  });
  let order = maxRows && maxRows.length > 0 ? Number(maxRows[0].sort_order || 0) : 0;

  const payload = cleanNames.map((name) => {
    order += 1;
    return { name, section, sort_order: order };
  });

  const inserted = await sbRequest('relationship_people', {
    method: 'POST',
    body: payload,
    prefer: 'return=representation',
  });
  return (inserted || []).map((r) => ({ ...r, id: Number(r.id) }));
}

async function updateRelationshipPerson(id, { name, section }) {
  await ensureSeeded();
  const rows = await sbRequest('relationship_people', {
    query: `select=id,name,section&id=eq.${Number(id)}&limit=1`,
  });
  if (!rows || rows.length === 0) return null;
  const existing = rows[0];

  const newName = name !== undefined ? String(name).trim().replace(/\s+/g, ' ') : existing.name;
  const newSection = section !== undefined ? section : existing.section;

  if (!newName || newName.length > 80) throw new Error('Nome inválido.');
  if (!RELATIONSHIP_SECTIONS[newSection]) throw new Error('Seção inválida.');

  if (newSection !== existing.section) {
    await sbRequest('relationship_votes', {
      method: 'DELETE',
      query: `person_id=eq.${Number(existing.id)}`,
    });
  }

  const updated = await sbRequest('relationship_people', {
    method: 'PATCH',
    query: `id=eq.${Number(existing.id)}`,
    body: { name: newName, section: newSection },
    prefer: 'return=representation',
  });
  return updated && updated[0] ? { ...updated[0], id: Number(updated[0].id) } : null;
}

async function deleteRelationshipPerson(id) {
  await ensureSeeded();
  const deleted = await sbRequest('relationship_people', {
    method: 'DELETE',
    query: `id=eq.${Number(id)}`,
    prefer: 'return=representation',
  });
  return Array.isArray(deleted) && deleted.length > 0;
}

async function voteRelationship(participantId, personId, choice) {
  await ensureSeeded();
  const rows = await sbRequest('relationship_people', {
    query: `select=id,section&id=eq.${Number(personId)}&limit=1`,
  });
  if (!rows || rows.length === 0) throw new Error('Pessoa não encontrada.');
  const person = rows[0];

  const allowed = RELATIONSHIP_SECTIONS[person.section].options.map((o) => o.value);
  if (!allowed.includes(choice)) {
    throw new Error('Opção de voto inválida para esta seção.');
  }

  const now = new Date().toISOString();
  await sbRequest('relationship_votes', {
    method: 'POST',
    body: {
      participant_id: Number(participantId),
      person_id: Number(person.id),
      choice,
      updated_at: now,
    },
    onConflict: 'participant_id,person_id',
    prefer: 'resolution=merge-duplicates',
  });

  return { person_id: Number(person.id), choice, updated_at: now };
}

// --- Pregnancy ---

async function listPregnancyPeople() {
  await ensureSeeded();
  const rows = await sbRequest('pregnancy_people', {
    query: 'select=id,name,sort_order,created_at&order=sort_order.asc,id.asc',
  });
  return (rows || []).map((r) => ({ ...r, id: Number(r.id) }));
}

async function addPregnancyPeople(namesList) {
  await ensureSeeded();
  const cleanNames = namesList
    .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
    .filter((n) => n.length > 0 && n.length <= 80);

  if (cleanNames.length === 0) {
    throw new Error('Informe pelo menos um nome válido.');
  }

  const maxRows = await sbRequest('pregnancy_people', {
    query: 'select=sort_order&order=sort_order.desc&limit=1',
  });
  let order = maxRows && maxRows.length > 0 ? Number(maxRows[0].sort_order || 0) : 0;

  const payload = cleanNames.map((name) => {
    order += 1;
    return { name, sort_order: order };
  });

  const inserted = await sbRequest('pregnancy_people', {
    method: 'POST',
    body: payload,
    prefer: 'return=representation',
  });
  return (inserted || []).map((r) => ({ ...r, id: Number(r.id) }));
}

async function updatePregnancyPerson(id, { name }) {
  await ensureSeeded();
  const newName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!newName || newName.length > 80) throw new Error('Nome inválido.');

  const updated = await sbRequest('pregnancy_people', {
    method: 'PATCH',
    query: `id=eq.${Number(id)}`,
    body: { name: newName },
    prefer: 'return=representation',
  });
  return updated && updated[0] ? { ...updated[0], id: Number(updated[0].id) } : null;
}

async function deletePregnancyPerson(id) {
  await ensureSeeded();
  const deleted = await sbRequest('pregnancy_people', {
    method: 'DELETE',
    query: `id=eq.${Number(id)}`,
    prefer: 'return=representation',
  });
  return Array.isArray(deleted) && deleted.length > 0;
}

async function votePregnancy(participantId, personId, choice) {
  await ensureSeeded();
  const rows = await sbRequest('pregnancy_people', {
    query: `select=id&id=eq.${Number(personId)}&limit=1`,
  });
  if (!rows || rows.length === 0) throw new Error('Pessoa não encontrada.');

  const allowed = PREGNANCY_OPTIONS.map((o) => o.value);
  if (!allowed.includes(choice)) throw new Error('Opção de voto inválida.');

  const now = new Date().toISOString();
  await sbRequest('pregnancy_votes', {
    method: 'POST',
    body: {
      participant_id: Number(participantId),
      person_id: Number(personId),
      choice,
      updated_at: now,
    },
    onConflict: 'participant_id,person_id',
    prefer: 'resolution=merge-duplicates',
  });

  return { person_id: Number(personId), choice, updated_at: now };
}

// --- Brasil e Mundo ---

async function listWorldTopics() {
  await ensureSeeded();
  const rows = await sbRequest('world_topics', {
    query: 'select=id,title,tag,response_type,options_json,placeholder,sort_order,created_at&order=sort_order.asc,id.asc',
  });
  return (rows || []).map(parseTopicRow);
}

async function createWorldTopic({ title, tag = 'Geral', response_type, options = [], placeholder = '' }) {
  await ensureSeeded();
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
    cleanOptions = [...new Set(cleanOptions)];
    if (cleanOptions.length < 2) {
      throw new Error('Informe pelo menos 2 opções de resposta.');
    }
  }

  const maxRows = await sbRequest('world_topics', {
    query: 'select=sort_order&order=sort_order.desc&limit=1',
  });
  const order = (maxRows && maxRows.length > 0 ? Number(maxRows[0].sort_order || 0) : 0) + 1;

  const inserted = await sbRequest('world_topics', {
    method: 'POST',
    body: {
      title: cleanTitle,
      tag: cleanTag,
      response_type,
      options_json: cleanOptions,
      placeholder: cleanPlaceholder,
      sort_order: order,
    },
    prefer: 'return=representation',
  });
  return parseTopicRow(inserted[0]);
}

async function updateWorldTopic(id, payload) {
  await ensureSeeded();
  const rows = await sbRequest('world_topics', {
    query: `select=*&id=eq.${Number(id)}&limit=1`,
  });
  if (!rows || rows.length === 0) return null;
  const existing = parseTopicRow(rows[0]);

  const cleanTitle =
    payload.title !== undefined ? String(payload.title).trim() : existing.title;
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

  const updated = await sbRequest('world_topics', {
    method: 'PATCH',
    query: `id=eq.${existing.id}`,
    body: {
      title: cleanTitle,
      tag: cleanTag,
      response_type: responseType,
      options_json: cleanOptions,
      placeholder: cleanPlaceholder,
    },
    prefer: 'return=representation',
  });
  return updated && updated[0] ? parseTopicRow(updated[0]) : null;
}

async function deleteWorldTopic(id) {
  await ensureSeeded();
  const deleted = await sbRequest('world_topics', {
    method: 'DELETE',
    query: `id=eq.${Number(id)}`,
    prefer: 'return=representation',
  });
  return Array.isArray(deleted) && deleted.length > 0;
}

async function voteWorldTopic(participantId, topicId, answer) {
  await ensureSeeded();
  const rows = await sbRequest('world_topics', {
    query: `select=*&id=eq.${Number(topicId)}&limit=1`,
  });
  if (!rows || rows.length === 0) throw new Error('Tema não encontrado.');
  const topic = parseTopicRow(rows[0]);

  const cleanAnswer = String(answer || '').trim();
  if (!cleanAnswer) {
    await sbRequest('world_votes', {
      method: 'DELETE',
      query: `participant_id=eq.${Number(participantId)}&topic_id=eq.${topic.id}`,
    });
    return { topic_id: topic.id, answer: '', cleared: true };
  }
  if (cleanAnswer.length > 240) {
    throw new Error('A resposta deve ter no máximo 240 caracteres.');
  }
  if (topic.response_type === 'options' && !topic.options.includes(cleanAnswer)) {
    throw new Error('Opção selecionada não pertence a este tema.');
  }

  const now = new Date().toISOString();
  await sbRequest('world_votes', {
    method: 'POST',
    body: {
      participant_id: Number(participantId),
      topic_id: topic.id,
      answer: cleanAnswer,
      updated_at: now,
    },
    onConflict: 'participant_id,topic_id',
    prefer: 'resolution=merge-duplicates',
  });

  return { topic_id: topic.id, answer: cleanAnswer, updated_at: now };
}

// --- Outros (100% Anônimo) ---

async function listCustomPredictions(anonToken) {
  await ensureSeeded();
  const [predictions, votes] = await Promise.all([
    sbRequest('custom_predictions', { query: 'select=id,text,created_at&order=id.desc' }),
    sbRequest('custom_votes', { query: 'select=prediction_id,vote,voter_hash' }),
  ]);

  const myHash =
    anonToken && String(anonToken).trim().length >= 8 ? hashAnonToken(anonToken) : null;

  const tallyMap = new Map();
  const myVotesMap = new Map();

  for (const v of votes || []) {
    const pid = Number(v.prediction_id);
    if (!tallyMap.has(pid)) {
      tallyMap.set(pid, { agree: 0, disagree: 0, blank: 0 });
    }
    if (tallyMap.get(pid)[v.vote] !== undefined) {
      tallyMap.get(pid)[v.vote] += 1;
    }
    if (myHash && v.voter_hash === myHash) {
      myVotesMap.set(pid, v.vote);
    }
  }

  return (predictions || []).map((p) => {
    const id = Number(p.id);
    return {
      id,
      text: p.text,
      created_at: p.created_at,
      counts: tallyMap.get(id) || { agree: 0, disagree: 0, blank: 0 },
      my_vote: myVotesMap.get(id) || null,
    };
  });
}

async function createCustomPrediction(text) {
  await ensureSeeded();
  const cleanText = String(text || '').trim().replace(/\s+/g, ' ');
  if (cleanText.length < 5 || cleanText.length > 280) {
    throw new Error('A previsão deve ter entre 5 e 280 caracteres.');
  }

  const inserted = await sbRequest('custom_predictions', {
    method: 'POST',
    body: { text: cleanText },
    prefer: 'return=representation',
  });
  const row = inserted[0];
  return {
    id: Number(row.id),
    text: row.text,
    created_at: row.created_at,
    counts: { agree: 0, disagree: 0, blank: 0 },
    my_vote: null,
  };
}

async function voteCustomPrediction(predictionId, anonToken, vote) {
  await ensureSeeded();
  const pid = Number(predictionId);
  const exists = await sbRequest('custom_predictions', {
    query: `select=id&id=eq.${pid}&limit=1`,
  });
  if (!exists || exists.length === 0) throw new Error('Previsão não encontrada.');

  if (!anonToken || String(anonToken).trim().length < 8) {
    throw new Error('Token anônimo inválido.');
  }
  const hash = hashAnonToken(anonToken);

  if (vote === null || vote === '' || vote === 'none') {
    await sbRequest('custom_votes', {
      method: 'DELETE',
      query: `prediction_id=eq.${pid}&voter_hash=eq.${encodeURIComponent(hash)}`,
    });
  } else {
    if (!['agree', 'disagree', 'blank'].includes(vote)) {
      throw new Error('Voto inválido.');
    }
    await sbRequest('custom_votes', {
      method: 'POST',
      body: {
        prediction_id: pid,
        voter_hash: hash,
        vote,
        updated_at: new Date().toISOString(),
      },
      onConflict: 'prediction_id,voter_hash',
      prefer: 'resolution=merge-duplicates',
    });
  }

  const votes = await sbRequest('custom_votes', {
    query: `select=vote&prediction_id=eq.${pid}`,
  });
  const counts = { agree: 0, disagree: 0, blank: 0 };
  for (const r of votes || []) {
    if (counts[r.vote] !== undefined) counts[r.vote] += 1;
  }

  return {
    prediction_id: pid,
    my_vote: vote === null || vote === '' || vote === 'none' ? null : vote,
    counts,
  };
}

async function deleteCustomPrediction(id) {
  await ensureSeeded();
  const deleted = await sbRequest('custom_predictions', {
    method: 'DELETE',
    query: `id=eq.${Number(id)}`,
    prefer: 'return=representation',
  });
  return Array.isArray(deleted) && deleted.length > 0;
}

// --- Participant Votes ---

async function getParticipantVotes(participantId) {
  await ensureSeeded();
  const pid = Number(participantId);
  const [rel, preg, world] = await Promise.all([
    sbRequest('relationship_votes', { query: `select=person_id,choice&participant_id=eq.${pid}` }),
    sbRequest('pregnancy_votes', { query: `select=person_id,choice&participant_id=eq.${pid}` }),
    sbRequest('world_votes', { query: `select=topic_id,answer&participant_id=eq.${pid}` }),
  ]);

  return {
    relationship: Object.fromEntries((rel || []).map((r) => [Number(r.person_id), r.choice])),
    pregnancy: Object.fromEntries((preg || []).map((r) => [Number(r.person_id), r.choice])),
    world: Object.fromEntries((world || []).map((r) => [Number(r.topic_id), r.answer])),
  };
}

// --- Aggregated Results ---

async function getAggregatedResults() {
  await ensureSeeded();
  const [
    participants,
    relPeople,
    relVotes,
    pregPeople,
    pregVotes,
    topics,
    worldVotes,
    customPreds,
  ] = await Promise.all([
    sbRequest('participants', { query: 'select=id,name&order=name.asc' }),
    listRelationshipPeople(),
    sbRequest('relationship_votes', { query: 'select=person_id,participant_id,choice' }),
    listPregnancyPeople(),
    sbRequest('pregnancy_votes', { query: 'select=person_id,participant_id,choice' }),
    listWorldTopics(),
    sbRequest('world_votes', { query: 'select=topic_id,participant_id,answer' }),
    listCustomPredictions(null),
  ]);

  const nameById = new Map((participants || []).map((p) => [Number(p.id), p.name]));

  const relByPerson = new Map();
  for (const v of relVotes || []) {
    const pid = Number(v.person_id);
    const pName = nameById.get(Number(v.participant_id));
    if (!pName) continue;
    if (!relByPerson.has(pid)) relByPerson.set(pid, []);
    relByPerson.get(pid).push({ choice: v.choice, participant: pName });
  }

  const relationshipResults = relPeople.map((person) => {
    const votes = (relByPerson.get(person.id) || []).sort((a, b) =>
      a.participant.localeCompare(b.participant, 'pt-BR')
    );
    const options = RELATIONSHIP_SECTIONS[person.section].options;
    const breakdown = options.map((opt) => {
      const voters = votes.filter((v) => v.choice === opt.value).map((v) => v.participant);
      return { value: opt.value, label: opt.label, count: voters.length, voters };
    });
    return { ...person, total_votes: votes.length, breakdown };
  });

  const pregByPerson = new Map();
  for (const v of pregVotes || []) {
    const pid = Number(v.person_id);
    const pName = nameById.get(Number(v.participant_id));
    if (!pName) continue;
    if (!pregByPerson.has(pid)) pregByPerson.set(pid, []);
    pregByPerson.get(pid).push({ choice: v.choice, participant: pName });
  }

  const pregnancyResults = pregPeople.map((person) => {
    const votes = (pregByPerson.get(person.id) || []).sort((a, b) =>
      a.participant.localeCompare(b.participant, 'pt-BR')
    );
    const breakdown = PREGNANCY_OPTIONS.map((opt) => {
      const voters = votes.filter((v) => v.choice === opt.value).map((v) => v.participant);
      return { value: opt.value, label: opt.label, count: voters.length, voters };
    });
    return { ...person, total_votes: votes.length, breakdown };
  });

  const worldByTopic = new Map();
  for (const v of worldVotes || []) {
    const tid = Number(v.topic_id);
    const pName = nameById.get(Number(v.participant_id));
    if (!pName) continue;
    if (!worldByTopic.has(tid)) worldByTopic.set(tid, []);
    worldByTopic.get(tid).push({ answer: v.answer, participant: pName });
  }

  const worldResults = topics.map((topic) => {
    const votes = (worldByTopic.get(topic.id) || []).sort((a, b) =>
      a.participant.localeCompare(b.participant, 'pt-BR')
    );
    if (topic.response_type === 'options') {
      const breakdown = topic.options.map((opt) => {
        const voters = votes.filter((v) => v.answer === opt).map((v) => v.participant);
        return { label: opt, count: voters.length, voters };
      });
      return { ...topic, total_votes: votes.length, breakdown };
    }
    return { ...topic, total_votes: votes.length, answers: votes };
  });

  const customResults = customPreds.map(({ id, text, created_at, counts }) => ({
    id,
    text,
    created_at,
    counts,
    total_votes: counts.agree + counts.disagree + counts.blank,
  }));

  return {
    participants_count: (participants || []).length,
    relationship: relationshipResults,
    pregnancy: pregnancyResults,
    world: worldResults,
    custom: customResults,
  };
}

async function clearAllData() {
  await ensureSeeded();
  // PostgREST requires a filter on DELETE; id=gt.0 deletes all rows safely
  await Promise.all([
    sbRequest('relationship_votes', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('pregnancy_votes', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('world_votes', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('custom_votes', { method: 'DELETE', query: 'id=gt.0' }),
  ]);
  await Promise.all([
    sbRequest('relationship_people', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('pregnancy_people', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('world_topics', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('custom_predictions', { method: 'DELETE', query: 'id=gt.0' }),
    sbRequest('participants', { method: 'DELETE', query: 'id=gt.0' }),
  ]);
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
