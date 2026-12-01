(() => {
  'use strict';

  const SECTION_ORDER = ['solteiros', 'namorando', 'noivos', 'casados'];
  const WORLD_TAGS = ['Esporte', 'Celebridades', 'Cinema', 'Economia', 'Tecnologia', 'Mundo', 'Geral'];
  const DB = window.PrevisoesDB;

  const state = {
    settings: { year: '2027' },
    meta: { relationship_sections: DB.RELATIONSHIP_SECTIONS },
    scopeGroupId: null, // null = Padrão Global
    relationshipPeople: [],
    pregnancyPeople: [],
    worldTopics: [],
    groups: [],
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
    }, 2800);
  }

  function parseBulkNames(raw) {
    return String(raw || '')
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function getPhaseLabel(phase) {
    const map = {
      lobby: 'Lobby',
      voting: 'Ao vivo (Votação)',
      custom_submit: 'Ao vivo (Personalizadas)',
      custom_vote: 'Ao vivo (Votando Personalizadas)',
      finished: 'Encerrado',
    };
    return map[phase] || phase;
  }

  async function loadAdminState() {
    const data = await DB.getAdminState(state.scopeGroupId);
    state.settings = data.settings;
    state.meta = data.meta;
    state.relationshipPeople = data.relationship_people || [];
    state.pregnancyPeople = data.pregnancy_people || [];
    state.worldTopics = data.world_topics || [];
    state.groups = data.groups || [];
    renderAll();
  }

  function renderScopeSelect() {
    const sel = document.getElementById('admin-group-scope');
    const curVal = state.scopeGroupId ? String(state.scopeGroupId) : '';
    sel.innerHTML =
      `<option value="">Padrão (usada por qualquer grupo sem lista própria)</option>` +
      state.groups
        .map(
          (g) =>
            `<option value="${g.id}" ${curVal === String(g.id) ? 'selected' : ''}>Grupo: ${escapeHtml(
              g.name
            )} (${escapeHtml(g.code)})</option>`
        )
        .join('');
  }

  function renderAll() {
    document.getElementById('admin-year').textContent = state.settings.year || '2027';
    document.getElementById('stat-relationship').textContent = String(state.relationshipPeople.length);
    document.getElementById('stat-pregnancy').textContent = String(state.pregnancyPeople.length);
    document.getElementById('stat-world').textContent = String(state.worldTopics.length);
    document.getElementById('stat-groups').textContent = String(state.groups.length);

    renderScopeSelect();
    renderRelationshipList();
    renderPregnancyList();
    renderWorldList();
    renderGroupsList();
    renderActiveTab();
  }

  function renderActiveTab() {
    document.querySelectorAll('.admin-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });
    ['relationship', 'pregnancy', 'world', 'groups'].forEach((t) => {
      document
        .getElementById(`admin-panel-${t}`)
        .classList.toggle('hidden', t !== state.activeTab);
    });
  }

  function renderRelationshipList() {
    const container = document.getElementById('admin-relationship-list');
    if (state.relationshipPeople.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum nome nesta lista</h3><p>Use o formulário acima para adicionar pessoas em Solteiros, Namorando, Noivos ou Casados.</p></div>`;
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
      container.innerHTML = `<div class="empty-state"><h3>Nenhum nome em Grávidas</h3><p>Adicione nomes no formulário acima.</p></div>`;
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
      container.innerHTML = `<div class="empty-state"><h3>Nenhum tema cadastrado</h3><p>Crie o primeiro tema de Brasil e Mundo no formulário acima.</p></div>`;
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

  function renderGroupsList() {
    const container = document.getElementById('admin-groups-list');
    if (state.groups.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>Nenhum grupo criado ainda</h3><p>Quando você ou seus amigos criarem um grupo na tela inicial, ele aparecerá aqui.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="item-list">
        ${state.groups
          .map(
            (g) => `
          <div class="item-row">
            <div class="item-main">
              <div class="item-title">${escapeHtml(g.name)} <span class="item-badge">${escapeHtml(
              g.code
            )}</span></div>
              <div class="item-meta">
                <span>Status: ${escapeHtml(getPhaseLabel(g.phase))}</span>
                <span>•</span>
                <span>${g.members_count} membro(s)</span>
                <span>•</span>
                <span>${g.votes_count} voto(s) secretos</span>
                <span>•</span>
                <span>${g.custom_count} personalizada(s)</span>
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-action="manage-group-people" data-id="${g.id}">Nomes do grupo</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete-group" data-id="${g.id}">Excluir</button>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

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

  function bindEvents() {
    document.getElementById('admin-group-scope').addEventListener('change', async (e) => {
      state.scopeGroupId = e.target.value ? Number(e.target.value) : null;
      try {
        await loadAdminState();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('admin-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab');
      if (!btn) return;
      state.activeTab = btn.dataset.tab;
      renderActiveTab();
    });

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
        const inserted = await DB.addRelationshipPeople(names, section, state.scopeGroupId);
        textarea.value = '';
        await loadAdminState();
        showToast(
          inserted.length === 1
            ? 'Nome adicionado em Relacionamento!'
            : `${inserted.length} nomes adicionados em Relacionamento!`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('add-pregnancy-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const textarea = document.getElementById('preg-names-input');
      const names = parseBulkNames(textarea.value);
      if (names.length === 0) {
        showToast('Digite pelo menos um nome.', 'error');
        return;
      }

      try {
        const inserted = await DB.addPregnancyPeople(names, state.scopeGroupId);
        textarea.value = '';
        await loadAdminState();
        showToast(
          inserted.length === 1
            ? 'Nome adicionado em Grávidas!'
            : `${inserted.length} nomes adicionados em Grávidas!`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('type-btn-options').addEventListener('click', () => {
      setWorldResponseType('options');
    });
    document.getElementById('type-btn-open').addEventListener('click', () => {
      setWorldResponseType('open');
    });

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

    document.getElementById('add-world-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const titleInput = document.getElementById('world-title-input');
      const tagSelect = document.getElementById('world-tag-select');
      const placeholderInput = document.getElementById('world-placeholder-input');

      try {
        await DB.createWorldTopic({
          title: titleInput.value.trim(),
          tag: tagSelect.value,
          response_type: state.worldResponseType,
          options: state.worldResponseType === 'options' ? readOptionsFromBuilder(builder) : [],
          placeholder: state.worldResponseType === 'open' ? placeholderInput.value.trim() : '',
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

    document.getElementById('admin-workspace').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = Number(btn.dataset.id);

      try {
        if (action === 'manage-group-people') {
          state.scopeGroupId = id;
          state.activeTab = 'relationship';
          await loadAdminState();
          showToast('Exibindo lista de nomes deste grupo.');
        }

        if (action === 'delete-group') {
          if (!window.confirm('Excluir este grupo e todos os votos/previsões dele?')) return;
          await DB.adminDeleteGroup(id);
          if (state.scopeGroupId === id) state.scopeGroupId = null;
          await loadAdminState();
          showToast('Grupo excluído.');
        }

        if (action === 'delete-rel') {
          if (!window.confirm('Remover esta pessoa de Relacionamento?')) return;
          await DB.deleteRelationshipPerson(id);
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
              </div>
            `,
            { type: 'relationship', id }
          );
        }

        if (action === 'delete-preg') {
          if (!window.confirm('Remover este nome de Grávidas?')) return;
          await DB.deletePregnancyPerson(id);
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
          await DB.deleteWorldTopic(id);
          await loadAdminState();
          showToast('Tema excluído.');
        }

        if (action === 'edit-world') {
          const topic = state.worldTopics.find((t) => t.id === id);
          if (!topic) return;
          const tags = [...new Set([...WORLD_TAGS, topic.tag || 'Geral'])];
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
                        `<option value="${escapeHtml(tg)}" ${topic.tag === tg ? 'selected' : ''}>${escapeHtml(
                          tg
                        )}</option>`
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
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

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
          await DB.updateRelationshipPerson(ctx.id, {
            name: document.getElementById('edit-rel-name').value.trim(),
            section: document.getElementById('edit-rel-section').value,
          });
        } else if (ctx.type === 'pregnancy') {
          await DB.updatePregnancyPerson(ctx.id, {
            name: document.getElementById('edit-preg-name').value.trim(),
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
          await DB.updateWorldTopic(ctx.id, {
            title: document.getElementById('edit-world-title').value.trim(),
            tag: document.getElementById('edit-world-tag').value,
            response_type,
            options,
            placeholder:
              response_type === 'open'
                ? document.getElementById('edit-world-placeholder').value.trim()
                : '',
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
  loadAdminState().catch((err) => {
    showToast(err.message || 'Erro ao carregar painel admin.', 'error');
  });
})();
