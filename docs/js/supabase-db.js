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

  const CUSTOM_VOTE_LABELS = {
    agree: 'Concordo',
    disagree: 'Discordo',
    blank: 'Voto em branco',
  };

  function getChoiceLabel(type, choice, section) {
    if (!choice) return 'Pulado';
    if (type === 'relationship') {
      const opts = RELATIONSHIP_SECTIONS[section]?.options || [];
      return opts.find((o) => o.value === choice)?.label || choice;
    }
    if (type === 'pregnancy') {
      return PREGNANCY_OPTIONS.find((o) => o.value === choice)?.label || choice;
    }
    if (type === 'custom') {
      return CUSTOM_VOTE_LABELS[choice] || choice;
    }
    return choice;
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
          'Execute o script supabase/live-mode.sql no SQL Editor do Supabase para ativar o Modo Live e os Grupos.'
        );
        err.code = 'TABLES_MISSING';
        throw err;
      }

      throw new Error(message || 'Erro ao comunicar com o Supabase.');
    }

    return data;
  }

  // --- Settings ---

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

  // --- Multi-Group & Modo Live RPCs ---

  async function createGroup(groupName, hostName) {
    return sbFetch('rpc/create_group', {
      method: 'POST',
      body: { p_group_name: groupName, p_host_name: hostName },
    });
  }

  async function lookupGroup(code) {
    return sbFetch('rpc/lookup_group', {
      method: 'POST',
      body: { p_code: code },
    });
  }

  async function joinGroup(code, { memberName = null, existingMemberId = null } = {}) {
    return sbFetch('rpc/join_group', {
      method: 'POST',
      body: {
        p_code: code,
        p_member_name: memberName,
        p_existing_member_id: existingMemberId ? Number(existingMemberId) : null,
      },
    });
  }

  async function getLiveState(groupId, memberId) {
    return sbFetch('rpc/get_live_state', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
      },
    });
  }

  async function hostStartLive(
    groupId,
    memberId,
    {
      includeRelationship = true,
      includePregnancy = true,
      includeWorld = true,
      worldTags = null,
      includeCustom = true,
    } = {}
  ) {
    return sbFetch('rpc/host_start_live', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_include_relationship: Boolean(includeRelationship),
        p_include_pregnancy: Boolean(includePregnancy),
        p_include_world: Boolean(includeWorld),
        p_world_tags: Array.isArray(worldTags) && worldTags.length > 0 ? worldTags : null,
        p_include_custom: Boolean(includeCustom),
      },
    });
  }

  async function hostLiveAction(groupId, memberId, action) {
    return sbFetch('rpc/host_live_action', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_action: action,
      },
    });
  }

  async function submitLiveVote(groupId, memberId, itemType, itemId, { choice = '', skipped = false } = {}) {
    return sbFetch('rpc/submit_live_vote', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_item_type: itemType,
        p_item_id: Number(itemId),
        p_choice: choice,
        p_skipped: Boolean(skipped),
      },
    });
  }

  async function submitGroupCustomPrediction(groupId, memberId, text) {
    return sbFetch('rpc/submit_group_custom_prediction', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_text: text,
      },
    });
  }

  async function getMyGroupSummary(groupId, memberId) {
    return sbFetch('rpc/get_my_group_summary', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
      },
    });
  }

  async function getGroupVotingBoard(groupId, memberId) {
    return sbFetch('rpc/get_group_voting_board', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
      },
    });
  }

  async function hostSetVoteDeadline(groupId, memberId, deadlineIso = null) {
    return sbFetch('rpc/host_set_vote_deadline', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_deadline: deadlineIso || null,
      },
    });
  }

  async function hostSetAnonymousVotes(groupId, memberId, anonymousVotes) {
    return sbFetch('rpc/host_set_anonymous_votes', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_anonymous: Boolean(anonymousVotes),
      },
    });
  }

  async function hostListGroupPeople(groupId, memberId) {
    return sbFetch('rpc/host_list_group_people', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
      },
    });
  }

  async function hostAddRelationshipPeople(groupId, memberId, section, names) {
    return sbFetch('rpc/host_add_relationship_people', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_section: section,
        p_names: names,
      },
    });
  }

  async function hostDeleteRelationshipPerson(groupId, memberId, personId) {
    return sbFetch('rpc/host_delete_relationship_person', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_person_id: Number(personId),
      },
    });
  }

  async function hostAddPregnancyPeople(groupId, memberId, names) {
    return sbFetch('rpc/host_add_pregnancy_people', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_names: names,
      },
    });
  }

  async function hostDeletePregnancyPerson(groupId, memberId, personId) {
    return sbFetch('rpc/host_delete_pregnancy_person', {
      method: 'POST',
      body: {
        p_group_id: Number(groupId),
        p_member_id: Number(memberId),
        p_person_id: Number(personId),
      },
    });
  }

  // --- Admin Catalog & Groups ---

  async function listRelationshipPeople(groupId = null) {
    const filter = groupId ? `group_id=eq.${Number(groupId)}` : 'group_id=is.null';
    const rows = await sbFetch('relationship_people', {
      query: `select=id,name,section,sort_order,group_id,created_at&${filter}&order=sort_order.asc,id.asc`,
    });
    return (rows || []).map((r) => ({ ...r, id: Number(r.id) }));
  }

  async function listPregnancyPeople(groupId = null) {
    const filter = groupId ? `group_id=eq.${Number(groupId)}` : 'group_id=is.null';
    const rows = await sbFetch('pregnancy_people', {
      query: `select=id,name,sort_order,group_id,created_at&${filter}&order=sort_order.asc,id.asc`,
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

  async function adminListGroups() {
    try {
      const rows = await sbFetch('rpc/admin_list_groups', { method: 'POST', body: {} });
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  async function adminDeleteGroup(groupId) {
    return sbFetch('rpc/admin_delete_group', {
      method: 'POST',
      body: { p_group_id: Number(groupId) },
    });
  }

  async function getAdminState(scopeGroupId = null) {
    const [settings, relationshipPeople, pregnancyPeople, worldTopics, groups] = await Promise.all([
      getSettings(),
      listRelationshipPeople(scopeGroupId),
      listPregnancyPeople(scopeGroupId),
      listWorldTopics(),
      adminListGroups(),
    ]);

    return {
      settings,
      meta: {
        relationship_sections: RELATIONSHIP_SECTIONS,
        pregnancy_options: PREGNANCY_OPTIONS,
      },
      relationship_people: relationshipPeople,
      pregnancy_people: pregnancyPeople,
      world_topics: worldTopics,
      groups,
    };
  }

  async function addRelationshipPeople(namesList, section, groupId = null) {
    if (!RELATIONSHIP_SECTIONS[section]) throw new Error('Seção inválida.');
    const clean = namesList
      .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
      .filter((n) => n.length > 0 && n.length <= 80);
    if (clean.length === 0) throw new Error('Informe pelo menos um nome válido.');

    const groupFilter = groupId ? `group_id=eq.${Number(groupId)}` : 'group_id=is.null';
    const maxRows = await sbFetch('relationship_people', {
      query: `select=sort_order&section=eq.${encodeURIComponent(section)}&${groupFilter}&order=sort_order.desc&limit=1`,
    });
    let order = maxRows && maxRows.length ? Number(maxRows[0].sort_order || 0) : 0;
    const payload = clean.map((name) => ({
      name,
      section,
      sort_order: ++order,
      ...(groupId ? { group_id: Number(groupId) } : { group_id: null }),
    }));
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

  async function addPregnancyPeople(namesList, groupId = null) {
    const clean = namesList
      .map((n) => String(n || '').trim().replace(/\s+/g, ' '))
      .filter((n) => n.length > 0 && n.length <= 80);
    if (clean.length === 0) throw new Error('Informe pelo menos um nome válido.');

    const groupFilter = groupId ? `group_id=eq.${Number(groupId)}` : 'group_id=is.null';
    const maxRows = await sbFetch('pregnancy_people', {
      query: `select=sort_order&${groupFilter}&order=sort_order.desc&limit=1`,
    });
    let order = maxRows && maxRows.length ? Number(maxRows[0].sort_order || 0) : 0;
    const payload = clean.map((name) => ({
      name,
      sort_order: ++order,
      ...(groupId ? { group_id: Number(groupId) } : { group_id: null }),
    }));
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

  window.PrevisoesDB = {
    RELATIONSHIP_SECTIONS,
    PREGNANCY_OPTIONS,
    CUSTOM_VOTE_LABELS,
    getChoiceLabel,
    getSettings,
    setSetting,
    createGroup,
    lookupGroup,
    joinGroup,
    getLiveState,
    hostStartLive,
    hostLiveAction,
    submitLiveVote,
    submitGroupCustomPrediction,
    getMyGroupSummary,
    getGroupVotingBoard,
    hostSetVoteDeadline,
    hostSetAnonymousVotes,
    hostListGroupPeople,
    hostAddRelationshipPeople,
    hostDeleteRelationshipPerson,
    hostAddPregnancyPeople,
    hostDeletePregnancyPerson,
    getAdminState,
    adminListGroups,
    adminDeleteGroup,
    addRelationshipPeople,
    updateRelationshipPerson,
    deleteRelationshipPerson,
    addPregnancyPeople,
    updatePregnancyPerson,
    deletePregnancyPerson,
    createWorldTopic,
    updateWorldTopic,
    deleteWorldTopic,
  };
})();
