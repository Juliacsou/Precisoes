(() => {
  'use strict';

  // Configurações públicas do Supabase (apenas URL + Publishable Key — nunca chaves secretas!)
  const SUPABASE_URL = 'https://pldroytglzyfinfhagdv.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_tl6z92UOLOh_83gd2J4m7g_oaycJZtH';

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

  function normalizeNameKey(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  function parseTopicRow(row) {
    let options = [];
    if (Array.isArray(row.options_json)) {
      options = row.options_json;
    } else if (typeof row.options_json === 'string') {
      try {
        options = JSON.parse(row.options_json || '[]');
      } catch {
        options = [];
      }
    }
    return {
      id: Number(row.id),
      title: row.title,
      tag: row.tag || 'Geral',
      response_type: row.response_type,
      options,
      placeholder: row.placeholder || '',
      sort_order: Number(row.sort_order || 0),
      created_at: row.created_at,
    };
  }

  async function hashAnonToken(token) {
    const input = `previsoes-anon-v1:${String(token || '')}`;
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(input);
      const buf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    // Fallback determinístico caso crypto.subtle não esteja disponível em contexto não-HTTPS
    let h1 = 0xdeadbeef ^ input.length;
    let h2 = 0x41c6ce57 ^ input.length;
    for (let i = 0; i < input.length; i++) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (
      'fb-' +
      (h2 >>> 0).toString(16).padStart(8, '0') +
      (h1 >>> 0).toString(16).padStart(8, '0') +
      '-' +
      String(token).slice(0, 12)
    );
  }

  async function sbFetch(path, { method = 'GET', query = '', body, prefer, onConflict } = {}) {
    const params = [];
    if (query) params.push(query);
    if (onConflict) params.push(`on_conflict=${encodeURIComponent(onConflict)}`);
    const qs = params.length ? `?${params.join('&')}` : '';

    const headers = {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Accept: 'application/json',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (prefer) {
      headers.Prefer = prefer;
    }

    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}${qs}`, {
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
      const message =
        data && typeof data === 'object' ? data.message || data.details || JSON.stringify(data) : text;

      if (code === 'PGRST205' || code === 'PGRST202' || code === '42P01') {
        const err = new Error(
          'O banco no Supabase ainda não foi inicializado. Execute o script supabase/schema.sql no SQL Editor do Supabase.'
        );
        err.code = 'TABLES_MISSING';
        throw err;
      }

      throw new Error(message || 'Erro ao comunicar com o Supabase.');
    }

    return data;
  }

  async function getSettings() {
    const rows = await sbFetch('settings', { query: 'select=key,value' });
    const map = new Map((rows || []).map((r) => [r.key, r.value]));
    return {
      year: map.get('year') || '2027',
      show_results: (map.get('show_results') || 'true') === 'true',
      voting_open: (map.get('voting_open') || 'true') === 'true',
    };
  }

  async function setSetting(key, value) {
    await sbFetch('settings', {
      method: 'POST',
      body: { key: String(key), value: String(value) },
      onConflict: 'key',
      prefer: 'resolution=merge-duplicates',
    });
  }

  async function ensureVotingOpen() {
    const settings = await getSettings();
    if (!settings.voting_open) {
      throw new Error('As votações estão encerradas no momento.');
    }
  }

  async function getParticipantById(id) {
    const num = Number(id);
    if (!Number.isInteger(num) || num <= 0) return null;
    const rows = await sbFetch('participants', {
      query: `select=id,name,created_at&id=eq.${num}&limit=1`,
    });
    if (!rows || rows.length === 0) return null;
    return { id: Number(rows[0].id), name: rows[0].name, created_at: rows[0].created_at };
  }

  async function getParticipantVotes(participantId) {
    const pid = Number(participantId);
    const [rel, preg, world] = await Promise.all([
      sbFetch('relationship_votes', { query: `select=person_id,choice&participant_id=eq.${pid}` }),
      sbFetch('pregnancy_votes', { query: `select=person_id,choice&participant_id=eq.${pid}` }),
      sbFetch('world_votes', { query: `select=topic_id,answer&participant_id=eq.${pid}` }),
    ]);
    return {
      relationship: Object.fromEntries((rel || []).map((r) => [Number(r.person_id), r.choice])),
      pregnancy: Object.fromEntries((preg || []).map((r) => [Number(r.person_id), r.choice])),
      world: Object.fromEntries((world || []).map((r) => [Number(r.topic_id), r.answer])),
    };
  }

  async function registerOrGetParticipant(rawName) {
    const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
    if (cleanName.length < 2 || cleanName.length > 60) {
      throw new Error('Informe um nome entre 2 e 60 caracteres.');
    }
    const key = normalizeNameKey(cleanName);
    const existing = await sbFetch('participants', {
      query: `select=id,name,created_at&name_key=eq.${encodeURIComponent(key)}&limit=1`,
    });
    if (existing && existing.length > 0) {
      const participant = {
        id: Number(existing[0].id),
        name: existing[0].name,
        created_at: existing[0].created_at,
      };
      const my_votes = await getParticipantVotes(participant.id);
      return { participant, isReturning: true, my_votes };
    }

    const inserted = await sbFetch('participants', {
      method: 'POST',
      body: { name: cleanName, name_key: key },
      prefer: 'return=representation',
    });
    const row = inserted[0];
    return {
      participant: { id: Number(row.id), name: row.name, created_at: row.created_at },
      isReturning: false,
      my_votes: { relationship: {}, pregnancy: {}, world: {} },
    };
  }

  async function listRelationshipPeople() {
    const rows = await sbFetch('relationship_people', {
      query: 'select=id,name,section,sort_order,created_at&order=sort_order.asc,id.asc',
    });
    return (rows || []).map((r) => ({ ...r, id: Number(r.id) }));
  }

  async function listPregnancyPeople() {
    const rows = await sbFetch('pregnancy_people', {
      query: 'select=id,name,sort_order,created_at&order=sort_order.asc,id.asc',
    });
    return (rows || []).map((r) => ({ ...r, id: Number(r.id) }));
  }

  async function listWorldTopics() {
    const rows = await sbFetch('world_topics', {
      query:
        'select=id,title,tag,response_type,options_json,placeholder,sort_order,created_at&order=sort_order.asc,id.asc',
    });
    return (rows || []).map(parseTopicRow);
  }

  // Estritamente anônimo via função RPC SECURITY DEFINER (sem nunca expor voter_hash)
  async function listCustomPredictions(anonToken) {
    const voterHash = anonToken ? await hashAnonToken(anonToken) : null;
    const rows = await sbFetch('rpc/list_custom_predictions', {
      method: 'POST',
      body: { p_voter_hash: voterHash },
    });
    return (rows || []).map((r) => ({
      id: Number(r.id),
      text: r.text,
      created_at: r.created_at,
      counts: {
        agree: Number(r.agree_count || 0),
        disagree: Number(r.disagree_count || 0),
        blank: Number(r.blank_count || 0),
      },
      my_vote: r.my_vote || null,
    }));
  }

  async function getBootstrap(participantId, anonToken) {
    const [
      settings,
      participant,
      participantsRows,
      relationshipPeople,
      pregnancyPeople,
      worldTopics,
      customPredictions,
    ] = await Promise.all([
      getSettings(),
      participantId ? getParticipantById(participantId) : Promise.resolve(null),
      sbFetch('participants', { query: 'select=id' }),
      listRelationshipPeople(),
      listPregnancyPeople(),
      listWorldTopics(),
      listCustomPredictions(anonToken),
    ]);

    const myVotes = participant
      ? await getParticipantVotes(participant.id)
      : { relationship: {}, pregnancy: {}, world: {} };

    return {
      settings,
      meta: {
        relationship_sections: RELATIONSHIP_SECTIONS,
        pregnancy_options: PREGNANCY_OPTIONS,
      },
      participants_count: (participantsRows || []).length,
      participant,
      my_votes: myVotes,
      relationship_people: relationshipPeople,
      pregnancy_people: pregnancyPeople,
      world_topics: worldTopics,
      custom_predictions: customPredictions,
    };
  }

  async function voteRelationship(participantId, personId, choice) {
    await ensureVotingOpen();
    const rows = await sbFetch('relationship_people', {
      query: `select=id,section&id=eq.${Number(personId)}&limit=1`,
    });
    if (!rows || rows.length === 0) throw new Error('Pessoa não encontrada.');
    const allowed = RELATIONSHIP_SECTIONS[rows[0].section].options.map((o) => o.value);
    if (!allowed.includes(choice)) throw new Error('Opção inválida para esta seção.');

    const now = new Date().toISOString();
    await sbFetch('relationship_votes', {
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

  async function votePregnancy(participantId, personId, choice) {
    await ensureVotingOpen();
    const allowed = PREGNANCY_OPTIONS.map((o) => o.value);
    if (!allowed.includes(choice)) throw new Error('Opção de voto inválida.');

    const now = new Date().toISOString();
    await sbFetch('pregnancy_votes', {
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

  async function voteWorldTopic(participantId, topicId, answer) {
    await ensureVotingOpen();
    const cleanAnswer = String(answer || '').trim();
    if (!cleanAnswer) {
      await sbFetch('world_votes', {
        method: 'DELETE',
        query: `participant_id=eq.${Number(participantId)}&topic_id=eq.${Number(topicId)}`,
      });
      return { topic_id: Number(topicId), answer: '', cleared: true };
    }
    if (cleanAnswer.length > 240) {
      throw new Error('A resposta deve ter no máximo 240 caracteres.');
    }
    const now = new Date().toISOString();
    await sbFetch('world_votes', {
      method: 'POST',
      body: {
        participant_id: Number(participantId),
        topic_id: Number(topicId),
        answer: cleanAnswer,
        updated_at: now,
      },
      onConflict: 'participant_id,topic_id',
      prefer: 'resolution=merge-duplicates',
    });
    return { topic_id: Number(topicId), answer: cleanAnswer, updated_at: now };
  }

  // Estritamente anônimo: nenhum participant_id enviado ou salvo
  async function createCustomPrediction(text) {
    await ensureVotingOpen();
    const cleanText = String(text || '').trim().replace(/\s+/g, ' ');
    if (cleanText.length < 5 || cleanText.length > 280) {
      throw new Error('A previsão deve ter entre 5 e 280 caracteres.');
    }
    const inserted = await sbFetch('custom_predictions', {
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

  // Estritamente anônimo via função RPC
  async function voteCustomPrediction(predictionId, anonToken, vote) {
    const voterHash = await hashAnonToken(anonToken);
    const rows = await sbFetch('rpc/vote_custom_prediction', {
      method: 'POST',
      body: {
        p_prediction_id: Number(predictionId),
        p_voter_hash: voterHash,
        p_vote: vote || null,
      },
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return {
      prediction_id: Number(predictionId),
      my_vote: row?.my_vote || null,
      counts: {
        agree: Number(row?.agree_count || 0),
        disagree: Number(row?.disagree_count || 0),
        blank: Number(row?.blank_count || 0),
      },
    };
  }

  async function getAggregatedResults() {
    const settings = await getSettings();
    if (!settings.show_results) {
      throw new Error('Os resultados estão ocultos no momento.');
    }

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
      sbFetch('participants', { query: 'select=id,name&order=name.asc' }),
      listRelationshipPeople(),
      sbFetch('relationship_votes', { query: 'select=person_id,participant_id,choice' }),
      listPregnancyPeople(),
      sbFetch('pregnancy_votes', { query: 'select=person_id,participant_id,choice' }),
      listWorldTopics(),
      sbFetch('world_votes', { query: 'select=topic_id,participant_id,answer' }),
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
    const relationship = relPeople.map((person) => {
      const votes = (relByPerson.get(person.id) || []).sort((a, b) =>
        a.participant.localeCompare(b.participant, 'pt-BR')
      );
      const breakdown = RELATIONSHIP_SECTIONS[person.section].options.map((opt) => {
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
    const pregnancy = pregPeople.map((person) => {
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
    const world = topics.map((topic) => {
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

    const custom = customPreds.map(({ id, text, created_at, counts }) => ({
      id,
      text,
      created_at,
      counts,
      total_votes: counts.agree + counts.disagree + counts.blank,
    }));

    return {
      participants_count: (participants || []).length,
      relationship,
      pregnancy,
      world,
      custom,
    };
  }

  // --- Admin Methods ---

  async function getAdminState() {
    const [
      settings,
      relationshipPeople,
      pregnancyPeople,
      worldTopics,
      customPredictions,
      participantsRaw,
      relVotes,
      pregVotes,
      worldVotes,
    ] = await Promise.all([
      getSettings(),
      listRelationshipPeople(),
      listPregnancyPeople(),
      listWorldTopics(),
      listCustomPredictions(null),
      sbFetch('participants', { query: 'select=id,name,created_at&order=created_at.desc' }),
      sbFetch('relationship_votes', { query: 'select=participant_id' }),
      sbFetch('pregnancy_votes', { query: 'select=participant_id' }),
      sbFetch('world_votes', { query: 'select=participant_id' }),
    ]);

    const totalItems = relationshipPeople.length + pregnancyPeople.length + worldTopics.length;
    const countBy = (rows) => {
      const m = new Map();
      for (const r of rows || []) {
        const k = Number(r.participant_id);
        m.set(k, (m.get(k) || 0) + 1);
      }
      return m;
    };
    const relMap = countBy(relVotes);
    const pregMap = countBy(pregVotes);
    const worldMap = countBy(worldVotes);

    const participants = (participantsRaw || []).map((p) => {
      const id = Number(p.id);
      const r = relMap.get(id) || 0;
      const pr = pregMap.get(id) || 0;
      const w = worldMap.get(id) || 0;
      return {
        id,
        name: p.name,
        created_at: p.created_at,
        votes: { relationship: r, pregnancy: pr, world: w, total: r + pr + w },
        total_items: totalItems,
      };
    });

    return {
      settings,
      meta: {
        relationship_sections: RELATIONSHIP_SECTIONS,
        pregnancy_options: PREGNANCY_OPTIONS,
      },
      relationship_people: relationshipPeople,
      pregnancy_people: pregnancyPeople,
      world_topics: worldTopics,
      custom_predictions: customPredictions,
      participants,
    };
  }

  async function addRelationshipPeople(namesList, section) {
    if (!RELATIONSHIP_SECTIONS[section]) throw new Error('Seção inválida.');
    const clean = namesList
      .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
      .filter((n) => n.length > 0 && n.length <= 80);
    if (clean.length === 0) throw new Error('Informe pelo menos um nome válido.');

    const maxRows = await sbFetch('relationship_people', {
      query: `select=sort_order&section=eq.${encodeURIComponent(section)}&order=sort_order.desc&limit=1`,
    });
    let order = maxRows && maxRows.length ? Number(maxRows[0].sort_order || 0) : 0;
    const payload = clean.map((name) => ({ name, section, sort_order: ++order }));
    return sbFetch('relationship_people', {
      method: 'POST',
      body: payload,
      prefer: 'return=representation',
    });
  }

  async function updateRelationshipPerson(id, { name, section }) {
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName || cleanName.length > 80) throw new Error('Nome inválido.');
    if (!RELATIONSHIP_SECTIONS[section]) throw new Error('Seção inválida.');

    const existing = await sbFetch('relationship_people', {
      query: `select=id,section&id=eq.${Number(id)}&limit=1`,
    });
    if (existing && existing[0] && existing[0].section !== section) {
      await sbFetch('relationship_votes', {
        method: 'DELETE',
        query: `person_id=eq.${Number(id)}`,
      });
    }

    return sbFetch('relationship_people', {
      method: 'PATCH',
      query: `id=eq.${Number(id)}`,
      body: { name: cleanName, section },
      prefer: 'return=representation',
    });
  }

  async function deleteRelationshipPerson(id) {
    return sbFetch('relationship_people', {
      method: 'DELETE',
      query: `id=eq.${Number(id)}`,
    });
  }

  async function addPregnancyPeople(namesList) {
    const clean = namesList
      .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
      .filter((n) => n.length > 0 && n.length <= 80);
    if (clean.length === 0) throw new Error('Informe pelo menos um nome válido.');

    const maxRows = await sbFetch('pregnancy_people', {
      query: 'select=sort_order&order=sort_order.desc&limit=1',
    });
    let order = maxRows && maxRows.length ? Number(maxRows[0].sort_order || 0) : 0;
    const payload = clean.map((name) => ({ name, sort_order: ++order }));
    return sbFetch('pregnancy_people', {
      method: 'POST',
      body: payload,
      prefer: 'return=representation',
    });
  }

  async function updatePregnancyPerson(id, { name }) {
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName || cleanName.length > 80) throw new Error('Nome inválido.');
    return sbFetch('pregnancy_people', {
      method: 'PATCH',
      query: `id=eq.${Number(id)}`,
      body: { name: cleanName },
      prefer: 'return=representation',
    });
  }

  async function deletePregnancyPerson(id) {
    return sbFetch('pregnancy_people', {
      method: 'DELETE',
      query: `id=eq.${Number(id)}`,
    });
  }

  async function createWorldTopic({ title, tag = 'Geral', response_type, options = [], placeholder = '' }) {
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 180) {
      throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
    }
    if (!['options', 'open'].includes(response_type)) throw new Error('Tipo de resposta inválido.');

    let cleanOptions = [];
    if (response_type === 'options') {
      cleanOptions = [
        ...new Set(
          (Array.isArray(options) ? options : [])
            .map((o) => String(o || '').trim())
            .filter((o) => o.length > 0 && o.length <= 100)
        ),
      ];
      if (cleanOptions.length < 2) throw new Error('Informe pelo menos 2 opções de resposta.');
    }

    const maxRows = await sbFetch('world_topics', {
      query: 'select=sort_order&order=sort_order.desc&limit=1',
    });
    const order = (maxRows && maxRows.length ? Number(maxRows[0].sort_order || 0) : 0) + 1;

    return sbFetch('world_topics', {
      method: 'POST',
      body: {
        title: cleanTitle,
        tag: String(tag || 'Geral').trim().slice(0, 40) || 'Geral',
        response_type,
        options_json: cleanOptions,
        placeholder: String(placeholder || '').trim().slice(0, 120),
        sort_order: order,
      },
      prefer: 'return=representation',
    });
  }

  async function updateWorldTopic(id, { title, tag = 'Geral', response_type, options = [], placeholder = '' }) {
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 180) {
      throw new Error('O título do tema deve ter entre 3 e 180 caracteres.');
    }
    if (!['options', 'open'].includes(response_type)) throw new Error('Tipo de resposta inválido.');

    let cleanOptions = [];
    if (response_type === 'options') {
      cleanOptions = [
        ...new Set(
          (Array.isArray(options) ? options : [])
            .map((o) => String(o || '').trim())
            .filter((o) => o.length > 0 && o.length <= 100)
        ),
      ];
      if (cleanOptions.length < 2) throw new Error('Informe pelo menos 2 opções de resposta.');
    }

    return sbFetch('world_topics', {
      method: 'PATCH',
      query: `id=eq.${Number(id)}`,
      body: {
        title: cleanTitle,
        tag: String(tag || 'Geral').trim().slice(0, 40) || 'Geral',
        response_type,
        options_json: cleanOptions,
        placeholder: String(placeholder || '').trim().slice(0, 120),
      },
      prefer: 'return=representation',
    });
  }

  async function deleteWorldTopic(id) {
    return sbFetch('world_topics', {
      method: 'DELETE',
      query: `id=eq.${Number(id)}`,
    });
  }

  async function deleteCustomPrediction(id) {
    return sbFetch('custom_predictions', {
      method: 'DELETE',
      query: `id=eq.${Number(id)}`,
    });
  }

  async function deleteParticipant(id) {
    return sbFetch('participants', {
      method: 'DELETE',
      query: `id=eq.${Number(id)}`,
    });
  }

  async function clearAllData() {
    await sbFetch('rpc/clear_all_previsoes', { method: 'POST', body: {} });
  }

  window.PrevisoesDB = {
    RELATIONSHIP_SECTIONS,
    PREGNANCY_OPTIONS,
    getSettings,
    setSetting,
    getBootstrap,
    registerOrGetParticipant,
    voteRelationship,
    votePregnancy,
    voteWorldTopic,
    createCustomPrediction,
    voteCustomPrediction,
    getAggregatedResults,
    getAdminState,
    addRelationshipPeople,
    updateRelationshipPerson,
    deleteRelationshipPerson,
    addPregnancyPeople,
    updatePregnancyPerson,
    deletePregnancyPerson,
    createWorldTopic,
    updateWorldTopic,
    deleteWorldTopic,
    deleteCustomPrediction,
    deleteParticipant,
    clearAllData,
  };
})();
