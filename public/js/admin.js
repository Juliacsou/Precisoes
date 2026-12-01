(() => {
  'use strict';

  const SESSION_PW_KEY = 'previsoes_admin_password';
  const SECTION_ORDER = ['solteiros', 'namorando', 'noivos', 'casados'];

  const state = {
    settings: { year: '2027', show_results: true, voting_open: true },
    meta: { relationship_sections: {} },
    relationshipPeople: [],
    pregnancyPeople: [],
    worldTopics: [],
    customPredictions: [],
    participants: [],
    activeTab: 'relationship',
    worldResponseType: 'options',
    editingContext: null,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = 'default') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast${type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 2600);
  }

  function parseBulkNames(raw) {
    return String(raw || '')
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function adminFetch(url, options = {}) {
    const pw = sessionStorage.getItem(SESSION_PW_KEY) || '';
    const headers = {
      'Content-Type': 'application/json',
      ...(pw ? { 'X-Admin-Password': pw } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error || 'Erro ao comunicar com o servidor.'), {
        status: res.status,
      });
    }
    return data;
  }

  async function initAdmin() {
    try {
      const auth = await adminFetch('/api/admin/auth-status');
      if (auth.password_required && !auth.authenticated) {
        document.getElementById('admin-auth-gate').classList.remove('hidden');
        document.getElementById('admin-workspace').classList.add('hidden');
        return;
      }
      document.getElementById('admin-auth-gate').classList.add('hidden');
      document.getElementById('admin-workspace').classList.remove('hidden');
      await loadAdminState();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadAdminState() {
    const data = await adminFetch('/api/admin/state');
    state.settings = data.settings;
    state.meta = data.meta;
    state.relationshipPeople = data.relationship_people || [];
    state.pregnancyPeople = data.pregnancy_people || [];
    state.worldTopics = data.world_topics || [];
    state.customPredictions = data.custom_predictions || [];
    state.participants = data.participants || [];
    renderAll();
  }

  function renderAll() {
    document.getElementById('admin-year').textContent = state.settings.year || '2027';
    document.getElementById('stat-relationship').textContent = String(state.relationshipPeople.length);
    document.getElementById('stat-pregnancy').textContent = String(state.pregnancyPeople.length);
    document.getElementById('stat-world').textContent = String(state.worldTopics.length);
    document.getElementById('stat-custom').textContent = String(state.customPredictions.length);
    document.getElementById('stat-participants').textContent = String(state.participants.length);

    document.getElementById('toggle-voting-open').checked = Boolean(state.settings.voting_open);
    document.getElementById('toggle-show-results').checked = Boolean(state.settings.show_results);

    renderRelationshipList();
    renderPregnancyList();
    renderWorldList();
    renderParticipantsList();
    renderCustomModerationList();
    renderActiveTab();
  }

  function renderActiveTab() {
    document.querySelectorAll('.admin-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });
    ['relationship', 'pregnancy', 'world', 'manage'].forEach((t) => {
      document
        .getElementById(`admin-panel-${t}`)
        .classList.toggle('hidden', t !== state.activeTab);
    });
  }

  function renderRelationshipList() {
    const container = document.getElementById('admin-relationship-list');
    if (state.relationshipPeople.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum nome cadastrado</h3><p>Use o formulário ao lado para adicionar pessoas em Solteiros, Namorando, Noivos ou Casados.</p></div>`;
      return;
    }

    const grouped = new Map(SECTION_ORDER.map((s) => [s, []]));
    for (const p of state.relationshipPeople) {
      if (grouped.has(p.section)) grouped.get(p.section).push(p);
    }

    container.innerHTML = SECTION_ORDER.map((secKey) => {
      const label = state.meta.relationship_sections[secKey]?.label || secKey;
      const items = grouped.get(secKey) || [];
      return `
        <div class="section-group">
          <div class="section-group-head">
            <h3>${escapeHtml(label)}</h3>
            <span class="count-pill">${items.length}</span>
          </div>
          ${
            items.length === 0
              ? `<p class="field-hint">Nenhum nome nesta seção.</p>`
              : `<div class="item-list">
                  ${items
                    .map(
                      (p) => `
                    <div class="item-row">
                      <div class="item-main">
                        <div class="item-title">${escapeHtml(p.name)}</div>
                      </div>
                      <div class="item-actions">
                        <button type="button" class="btn btn-secondary btn-sm" data-action="edit-rel" data-id="${p.id}">Editar</button>
                        <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-rel" data-id="${p.id}">Excluir</button>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      `;
    }).join('');
  }

  function renderPregnancyList() {
    const container = document.getElementById('admin-pregnancy-list');
    if (state.pregnancyPeople.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum nome em Grávidas</h3><p>Adicione nomes no formulário ao lado.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="item-list">
        ${state.pregnancyPeople
          .map(
            (p) => `
          <div class="item-row">
            <div class="item-main">
              <div class="item-title">${escapeHtml(p.name)}</div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-action="edit-preg" data-id="${p.id}">Editar</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-preg" data-id="${p.id}">Excluir</button>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  function renderWorldList() {
    const container = document.getElementById('admin-world-list');
    if (state.worldTopics.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum tema cadastrado</h3><p>Crie o primeiro tema de Brasil e Mundo no formulário ao lado.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="item-list">
        ${state.worldTopics
          .map((t) => {
            const isOptions = t.response_type === 'options';
            const detail = isOptions
              ? `Opções: ${t.options.join(' · ')}`
              : t.placeholder
              ? `Campo aberto (${t.placeholder})`
              : 'Campo aberto para escrever';
            return `
              <div class="item-row">
                <div class="item-main">
                  <div class="item-title">${escapeHtml(t.title)}</div>
                  <div class="item-meta">
                    <span class="item-badge">${escapeHtml(t.tag || 'Geral')}</span>
                    <span class="item-badge ${isOptions ? 'type-options' : 'type-open'}">
                      ${isOptions ? 'Opções' : 'Campo aberto'}
                    </span>
                    <span>${escapeHtml(detail)}</span>
                  </div>
                </div>
                <div class="item-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-action="edit-world" data-id="${t.id}">Editar</button>
                  <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-world" data-id="${t.id}">Excluir</button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderParticipantsList() {
    const container = document.getElementById('admin-participants-list');
    if (state.participants.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum amigo inscrito ainda</h3><p>Quando seus amigos entrarem pelo site e colocarem o nome, eles aparecerão aqui.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="item-list">
        ${state.participants
          .map(
            (p) => `
          <div class="item-row">
            <div class="item-main">
              <div class="item-title">${escapeHtml(p.name)}</div>
              <div class="item-meta">
                <span>${p.votes.total} de ${p.total_items} palpites</span>
                <span>•</span>
                <span>Rel: ${p.votes.relationship}</span>
                <span>Gráv: ${p.votes.pregnancy}</span>
                <span>Mundo: ${p.votes.world}</span>
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-participant" data-id="${p.id}">Remover</button>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  function renderCustomModerationList() {
    const container = document.getElementById('admin-custom-list');
    if (state.customPredictions.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhuma previsão em Outros</h3><p>As previsões anônimas enviadas pela galera aparecerão aqui para moderação.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="item-list">
        ${state.customPredictions
          .map((c) => {
            const { agree = 0, disagree = 0, blank = 0 } = c.counts || {};
            return `
              <div class="item-row">
                <div class="item-main">
                  <div class="item-title">“${escapeHtml(c.text)}”</div>
                  <div class="item-meta">
                    <span>Anônimo</span>
                    <span>•</span>
                    <span>${agree} concordam · ${disagree} discordam · ${blank} em branco</span>
                  </div>
                </div>
                <div class="item-actions">
                  <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-custom" data-id="${c.id}">Excluir</button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  // --- Dynamic Options Builder for Brasil e Mundo ---

  function setWorldResponseType(type) {
    state.worldResponseType = type;
    document.getElementById('type-btn-options').classList.toggle('active', type === 'options');
    document.getElementById('type-btn-open').classList.toggle('active', type === 'open');
    document.getElementById('world-options-config').classList.toggle('hidden', type !== 'options');
    document.getElementById('world-open-config').classList.toggle('hidden', type !== 'open');
  }

  function resetOptionsBuilder(values = ['', '']) {
    const builder = document.getElementById('world-options-builder');
    builder.innerHTML = '';
    values.forEach((v) => appendOptionRow(builder, v));
  }

  function appendOptionRow(builder, value = '') {
    const idx = builder.children.length + 1;
    const row = document.createElement('div');
    row.className = 'option-input-row';
    row.innerHTML = `
      <input
        type="text"
        class="input"
        name="world_option"
        maxlength="100"
        placeholder="Opção ${idx}"
        value="${escapeHtml(value)}"
      />
      <button type="button" class="btn btn-ghost btn-sm" data-remove-option aria-label="Remover opção">✕</button>
    `;
    builder.appendChild(row);
  }

  function readOptionsFromBuilder(builder) {
    return Array.from(builder.querySelectorAll('input[name="world_option"]'))
      .map((i) => i.value.trim())
      .filter(Boolean);
  }

  // --- Edit Modal ---

  function openEditModal(title, bodyHtml, context) {
    state.editingContext = context;
    document.getElementById('edit-modal-title').textContent = title;
    document.getElementById('edit-modal-body').innerHTML = bodyHtml;
    document.getElementById('edit-modal').classList.remove('hidden');
  }

  function closeEditModal() {
    state.editingContext = null;
    document.getElementById('edit-modal').classList.add('hidden');
    document.getElementById('edit-modal-body').innerHTML = '';
  }

  // --- Event Binding ---

  function bindEvents() {
    // Auth form
    document.getElementById('admin-auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = document.getElementById('admin-password-input').value;
      sessionStorage.setItem(SESSION_PW_KEY, pw);
      try {
        const auth = await adminFetch('/api/admin/auth-status');
        if (!auth.authenticated) {
          sessionStorage.removeItem(SESSION_PW_KEY);
          showToast('Senha incorreta.', 'error');
          return;
        }
        document.getElementById('admin-auth-gate').classList.add('hidden');
        document.getElementById('admin-workspace').classList.remove('hidden');
        await loadAdminState();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Tabs
    document.getElementById('admin-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab');
      if (!btn) return;
      state.activeTab = btn.dataset.tab;
      renderActiveTab();
    });

    // Add Relationship people
    document.getElementById('add-relationship-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const section = document.getElementById('rel-section-select').value;
      const textarea = document.getElementById('rel-names-input');
      const names = parseBulkNames(textarea.value);
      if (names.length === 0) {
        showToast('Digite pelo menos um nome.', 'error');
        return;
      }

      try {
        const res = await adminFetch('/api/admin/relationship', {
          method: 'POST',
          body: JSON.stringify({ section, names }),
        });
        textarea.value = '';
        await loadAdminState();
        showToast(
          res.inserted.length === 1
            ? 'Nome adicionado em Relacionamento!'
            : `${res.inserted.length} nomes adicionados em Relacionamento!`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Add Pregnancy people
    document.getElementById('add-pregnancy-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const textarea = document.getElementById('preg-names-input');
      const names = parseBulkNames(textarea.value);
      if (names.length === 0) {
        showToast('Digite pelo menos um nome.', 'error');
        return;
      }

      try {
        const res = await adminFetch('/api/admin/pregnancy', {
          method: 'POST',
          body: JSON.stringify({ names }),
        });
        textarea.value = '';
        await loadAdminState();
        showToast(
          res.inserted.length === 1
            ? 'Nome adicionado em Grávidas!'
            : `${res.inserted.length} nomes adicionados em Grávidas!`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Brasil e Mundo response type toggle
    document.getElementById('type-btn-options').addEventListener('click', () => {
      setWorldResponseType('options');
    });
    document.getElementById('type-btn-open').addEventListener('click', () => {
      setWorldResponseType('open');
    });

    // Dynamic option rows
    const builder = document.getElementById('world-options-builder');
    document.getElementById('add-option-row-btn').addEventListener('click', () => {
      appendOptionRow(builder, '');
      const inputs = builder.querySelectorAll('input');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    builder.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-remove-option]');
      if (!rmBtn) return;
      if (builder.children.length <= 2) {
        showToast('Mantenha pelo menos 2 opções.', 'error');
        return;
      }
      rmBtn.closest('.option-input-row').remove();
    });

    document.querySelectorAll('.preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (chip.dataset.preset === 'sim-nao') {
          resetOptionsBuilder(['Sim', 'Não']);
        } else if (chip.dataset.preset === 'sim-nao-talvez') {
          resetOptionsBuilder(['Sim', 'Não', 'Talvez']);
        }
      });
    });

    // Add Brasil e Mundo topic
    document.getElementById('add-world-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const titleInput = document.getElementById('world-title-input');
      const tagSelect = document.getElementById('world-tag-select');
      const placeholderInput = document.getElementById('world-placeholder-input');

      const payload = {
        title: titleInput.value.trim(),
        tag: tagSelect.value,
        response_type: state.worldResponseType,
        options: state.worldResponseType === 'options' ? readOptionsFromBuilder(builder) : [],
        placeholder: state.worldResponseType === 'open' ? placeholderInput.value.trim() : '',
      };

      try {
        await adminFetch('/api/admin/world', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        titleInput.value = '';
        placeholderInput.value = '';
        resetOptionsBuilder(['', '']);
        await loadAdminState();
        showToast('Tema cadastrado em Brasil e Mundo!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Settings switches
    document.getElementById('toggle-voting-open').addEventListener('change', async (e) => {
      try {
        await adminFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({ voting_open: e.target.checked }),
        });
        state.settings.voting_open = e.target.checked;
        showToast(e.target.checked ? 'Votações abertas.' : 'Votações encerradas.', 'success');
      } catch (err) {
        e.target.checked = !e.target.checked;
        showToast(err.message, 'error');
      }
    });

    document.getElementById('toggle-show-results').addEventListener('change', async (e) => {
      try {
        await adminFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({ show_results: e.target.checked }),
        });
        state.settings.show_results = e.target.checked;
        showToast(
          e.target.checked ? 'Resultados visíveis para a galera.' : 'Resultados ocultos na home.',
          'success'
        );
      } catch (err) {
        e.target.checked = !e.target.checked;
        showToast(err.message, 'error');
      }
    });

    // Clear all data
    document.getElementById('clear-all-btn').addEventListener('click', async () => {
      const ok = window.confirm(
        'Tem certeza? Isso apagará todos os nomes cadastrados, temas, participantes e votos.'
      );
      if (!ok) return;
      try {
        await adminFetch('/api/admin/clear-all', { method: 'POST' });
        await loadAdminState();
        showToast('Todos os dados foram limpos.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Delegated item actions (edit & delete)
    document.getElementById('admin-workspace').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = Number(btn.dataset.id);

      try {
        if (action === 'delete-rel') {
          if (!window.confirm('Remover esta pessoa de Relacionamento?')) return;
          await adminFetch(`/api/admin/relationship/${id}`, { method: 'DELETE' });
          await loadAdminState();
          showToast('Removido de Relacionamento.');
        }

        if (action === 'edit-rel') {
          const person = state.relationshipPeople.find((p) => p.id === id);
          if (!person) return;
          openEditModal(
            'Editar pessoa — Relacionamento',
            `
              <div class="field">
                <label for="edit-rel-name">Nome</label>
                <input type="text" id="edit-rel-name" class="input" value="${escapeHtml(person.name)}" maxlength="80" required />
              </div>
              <div class="field">
                <label for="edit-rel-section">Seção</label>
                <select id="edit-rel-section" class="select">
                  ${SECTION_ORDER.map(
                    (s) =>
                      `<option value="${s}" ${person.section === s ? 'selected' : ''}>${escapeHtml(
                        state.meta.relationship_sections[s]?.label || s
                      )}</option>`
                  ).join('')}
                </select>
                <span class="field-hint">Atenção: trocar de seção limpa os votos já feitos nesta pessoa.</span>
              </div>
            `,
            { type: 'relationship', id }
          );
        }

        if (action === 'delete-preg') {
          if (!window.confirm('Remover este nome de Grávidas?')) return;
          await adminFetch(`/api/admin/pregnancy/${id}`, { method: 'DELETE' });
          await loadAdminState();
          showToast('Removido de Grávidas.');
        }

        if (action === 'edit-preg') {
          const person = state.pregnancyPeople.find((p) => p.id === id);
          if (!person) return;
          openEditModal(
            'Editar nome — Grávidas',
            `
              <div class="field">
                <label for="edit-preg-name">Nome</label>
                <input type="text" id="edit-preg-name" class="input" value="${escapeHtml(person.name)}" maxlength="80" required />
              </div>
            `,
            { type: 'pregnancy', id }
          );
        }

        if (action === 'delete-world') {
          if (!window.confirm('Excluir este tema de Brasil e Mundo?')) return;
          await adminFetch(`/api/admin/world/${id}`, { method: 'DELETE' });
          await loadAdminState();
          showToast('Tema excluído.');
        }

        if (action === 'edit-world') {
          const topic = state.worldTopics.find((t) => t.id === id);
          if (!topic) return;
          const tags = ['Geral', 'Esporte', 'Economia', 'Celebridades', 'Política', 'Mundo'];
          openEditModal(
            'Editar tema — Brasil e Mundo',
            `
              <div class="field">
                <label for="edit-world-title">Título do tema</label>
                <input type="text" id="edit-world-title" class="input" value="${escapeHtml(topic.title)}" maxlength="180" required />
              </div>
              <div class="field">
                <label for="edit-world-tag">Assunto</label>
                <select id="edit-world-tag" class="select">
                  ${tags
                    .map(
                      (tg) =>
                        `<option value="${tg}" ${topic.tag === tg ? 'selected' : ''}>${tg}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label for="edit-world-type">Tipo de resposta</label>
                <select id="edit-world-type" class="select">
                  <option value="options" ${topic.response_type === 'options' ? 'selected' : ''}>Opções</option>
                  <option value="open" ${topic.response_type === 'open' ? 'selected' : ''}>Campo aberto</option>
                </select>
              </div>
              <div class="field ${topic.response_type !== 'options' ? 'hidden' : ''}" id="edit-world-options-wrap">
                <label for="edit-world-options">Opções (uma por linha)</label>
                <textarea id="edit-world-options" class="textarea">${escapeHtml(
                  (topic.options || []).join('\n')
                )}</textarea>
              </div>
              <div class="field ${topic.response_type !== 'open' ? 'hidden' : ''}" id="edit-world-placeholder-wrap">
                <label for="edit-world-placeholder">Texto de exemplo (opcional)</label>
                <input type="text" id="edit-world-placeholder" class="input" value="${escapeHtml(
                  topic.placeholder || ''
                )}" maxlength="120" />
              </div>
            `,
            { type: 'world', id }
          );

          document.getElementById('edit-world-type').addEventListener('change', (ev) => {
            const isOpts = ev.target.value === 'options';
            document.getElementById('edit-world-options-wrap').classList.toggle('hidden', !isOpts);
            document
              .getElementById('edit-world-placeholder-wrap')
              .classList.toggle('hidden', isOpts);
          });
        }

        if (action === 'delete-participant') {
          if (!window.confirm('Remover este participante e todos os seus votos?')) return;
          await adminFetch(`/api/admin/participants/${id}`, { method: 'DELETE' });
          await loadAdminState();
          showToast('Participante removido.');
        }

        if (action === 'delete-custom') {
          if (!window.confirm('Excluir esta previsão anônima?')) return;
          await adminFetch(`/api/admin/custom/${id}`, { method: 'DELETE' });
          await loadAdminState();
          showToast('Previsão anônima excluída.');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Modal close & save
    document.getElementById('edit-modal-close').addEventListener('click', closeEditModal);
    document.getElementById('edit-modal-cancel').addEventListener('click', closeEditModal);
    document.getElementById('edit-modal').addEventListener('click', (e) => {
      if (e.target.id === 'edit-modal') closeEditModal();
    });

    document.getElementById('edit-modal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const ctx = state.editingContext;
      if (!ctx) return;

      try {
        if (ctx.type === 'relationship') {
          await adminFetch(`/api/admin/relationship/${ctx.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: document.getElementById('edit-rel-name').value.trim(),
              section: document.getElementById('edit-rel-section').value,
            }),
          });
        } else if (ctx.type === 'pregnancy') {
          await adminFetch(`/api/admin/pregnancy/${ctx.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: document.getElementById('edit-preg-name').value.trim(),
            }),
          });
        } else if (ctx.type === 'world') {
          const response_type = document.getElementById('edit-world-type').value;
          const options =
            response_type === 'options'
              ? document
                  .getElementById('edit-world-options')
                  .value.split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [];
          await adminFetch(`/api/admin/world/${ctx.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              title: document.getElementById('edit-world-title').value.trim(),
              tag: document.getElementById('edit-world-tag').value,
              response_type,
              options,
              placeholder:
                response_type === 'open'
                  ? document.getElementById('edit-world-placeholder').value.trim()
                  : '',
            }),
          });
        }

        closeEditModal();
        await loadAdminState();
        showToast('Alterações salvas!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  resetOptionsBuilder(['', '']);
  bindEvents();
  initAdmin();
})();
