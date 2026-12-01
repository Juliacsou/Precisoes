(() => {
  'use strict';

  const STORAGE_PARTICIPANT_KEY = 'previsoes_participant_id';
  const STORAGE_ANON_TOKEN_KEY = 'previsoes_anon_token';

  const SECTION_ORDER = ['solteiros', 'namorando', 'noivos', 'casados'];

  const state = {
    settings: { year: '2027', show_results: true, voting_open: true },
    meta: { relationship_sections: {}, pregnancy_options: [] },
    participantsCount: 0,
    participant: null,
    myVotes: { relationship: {}, pregnancy: {}, world: {} },
    relationshipPeople: [],
    pregnancyPeople: [],
    worldTopics: [],
    customPredictions: [],
    activeTab: 'relationship',
    relationshipFilter: 'all',
    resultsData: null,
  };

  function getOrCreateAnonToken() {
    let token = localStorage.getItem(STORAGE_ANON_TOKEN_KEY);
    if (!token || token.length < 16) {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        token = window.crypto.randomUUID();
      } else {
        token = `anon-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random()
          .toString(36)
          .slice(2)}`;
      }
      localStorage.setItem(STORAGE_ANON_TOKEN_KEY, token);
    }
    return token;
  }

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

  async function apiFetch(url, options = {}, { anonymousOnly = false } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };

    if (anonymousOnly) {
      headers['X-Anon-Token'] = getOrCreateAnonToken();
    } else {
      const pid = localStorage.getItem(STORAGE_PARTICIPANT_KEY);
      if (pid) headers['X-Participant-Id'] = pid;
      headers['X-Anon-Token'] = getOrCreateAnonToken();
    }

    const res = await fetch(url, {
      ...options,
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Ocorreu um erro ao comunicar com o servidor.');
    }
    return data;
  }

  async function loadBootstrap() {
    const data = await apiFetch('/api/bootstrap');
    state.settings = data.settings;
    state.meta = data.meta;
    state.participantsCount = data.participants_count || 0;
    state.participant = data.participant;
    state.myVotes = data.my_votes || { relationship: {}, pregnancy: {}, world: {} };
    state.relationshipPeople = data.relationship_people || [];
    state.pregnancyPeople = data.pregnancy_people || [];
    state.worldTopics = data.world_topics || [];
    state.customPredictions = data.custom_predictions || [];

    if (!state.participant) {
      localStorage.removeItem(STORAGE_PARTICIPANT_KEY);
    }

    renderAll();
  }

  function updateYearText() {
    const year = state.settings.year || '2027';
    document.title = `Previsões ${year} — Bolão da Galera`;
    const brandYear = document.getElementById('brand-year');
    if (brandYear) brandYear.textContent = year;
    const heroYear = document.getElementById('hero-year');
    if (heroYear) heroYear.textContent = year;
    document.querySelectorAll('.js-year').forEach((el) => {
      el.textContent = year;
    });
  }

  function renderAll() {
    updateYearText();

    const countEl = document.getElementById('hero-participants-count');
    if (countEl) {
      const n = state.participantsCount;
      countEl.textContent =
        n === 0
          ? 'Seja o primeiro a se inscrever'
          : n === 1
          ? '1 amigo já inscrito'
          : `${n} amigos já inscritos`;
    }

    const entryView = document.getElementById('entry-view');
    const workspaceView = document.getElementById('workspace-view');
    const topbarUser = document.getElementById('topbar-user');

    if (!state.participant) {
      entryView.classList.remove('hidden');
      workspaceView.classList.add('hidden');
      topbarUser.classList.add('hidden');
      return;
    }

    entryView.classList.add('hidden');
    workspaceView.classList.remove('hidden');
    topbarUser.classList.remove('hidden');

    const name = state.participant.name;
    document.getElementById('user-display-name').textContent = name;
    document.getElementById('user-avatar').textContent = name.trim().charAt(0).toUpperCase();
    document.getElementById('workspace-greeting').textContent = `Olá, ${name}!`;

    const closedBanner = document.getElementById('voting-closed-banner');
    closedBanner.classList.toggle('hidden', state.settings.voting_open);

    const resultsTab = document.getElementById('tab-results');
    resultsTab.classList.toggle('hidden', !state.settings.show_results);
    if (!state.settings.show_results && state.activeTab === 'results') {
      state.activeTab = 'relationship';
    }

    updateProgressAndBadges();
    renderActiveTab();
  }

  function updateProgressAndBadges() {
    const relTotal = state.relationshipPeople.length;
    const relDone = state.relationshipPeople.filter((p) => Boolean(state.myVotes.relationship[p.id])).length;

    const pregTotal = state.pregnancyPeople.length;
    const pregDone = state.pregnancyPeople.filter((p) => Boolean(state.myVotes.pregnancy[p.id])).length;

    const worldTotal = state.worldTopics.length;
    const worldDone = state.worldTopics.filter((t) => Boolean(state.myVotes.world[t.id])).length;

    const total = relTotal + pregTotal + worldTotal;
    const done = relDone + pregDone + worldDone;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    document.getElementById('badge-relationship').textContent = `${relDone}/${relTotal}`;
    document.getElementById('badge-pregnancy').textContent = `${pregDone}/${pregTotal}`;
    document.getElementById('badge-world').textContent = `${worldDone}/${worldTotal}`;
    document.getElementById('badge-custom').textContent = String(state.customPredictions.length);

    document.getElementById('progress-text').textContent = `${done} de ${total}`;
    document.getElementById('progress-fill').style.width = `${pct}%`;
  }

  function renderActiveTab() {
    document.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });

    const panels = ['relationship', 'pregnancy', 'world', 'custom', 'results'];
    for (const p of panels) {
      document.getElementById(`panel-${p}`).classList.toggle('hidden', p !== state.activeTab);
    }

    if (state.activeTab === 'relationship') renderRelationship();
    if (state.activeTab === 'pregnancy') renderPregnancy();
    if (state.activeTab === 'world') renderWorld();
    if (state.activeTab === 'custom') renderCustom();
    if (state.activeTab === 'results') loadAndRenderResults();
  }

  function getChoiceSelectedClass(choice) {
    if (['vai_namorar', 'vai_noivar', 'vai_casar', 'vai_ficar_junto'].includes(choice)) {
      return 'selected-positive';
    }
    if (['vai_terminar', 'vai_divorciar'].includes(choice)) {
      return 'selected-negative';
    }
    if (choice === 'vai_engravidar') {
      return 'selected-coral';
    }
    return 'selected-neutral';
  }

  function renderRelationship() {
    const container = document.getElementById('relationship-sections-container');
    const votingOpen = state.settings.voting_open;

    document.querySelectorAll('#relationship-subfilters .subfilter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === state.relationshipFilter);
    });

    const visibleSections =
      state.relationshipFilter === 'all' ? SECTION_ORDER : [state.relationshipFilter];

    const grouped = new Map(SECTION_ORDER.map((s) => [s, []]));
    for (const person of state.relationshipPeople) {
      if (grouped.has(person.section)) grouped.get(person.section).push(person);
    }

    if (state.relationshipPeople.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Nenhuma pessoa cadastrada ainda</h3>
          <p>Assim que o organizador cadastrar os nomes de Solteiros, Namorando, Noivos e Casados, eles aparecerão aqui para votação.</p>
        </div>
      `;
      return;
    }

    let html = '';
    for (const secKey of visibleSections) {
      const secMeta = state.meta.relationship_sections[secKey];
      const list = grouped.get(secKey) || [];
      if (state.relationshipFilter === 'all' && list.length === 0) continue;

      const votedCount = list.filter((p) => Boolean(state.myVotes.relationship[p.id])).length;

      html += `<section class="rel-section" data-rel-section="${secKey}">`;
      html += `
        <div class="rel-section-header">
          <h3 class="rel-section-title">${escapeHtml(secMeta.label)}</h3>
          <span class="rel-section-meta">${votedCount} de ${list.length} respondidos</span>
        </div>
      `;

      if (list.length === 0) {
        html += `
          <div class="empty-state">
            <h3>Ninguém em ${escapeHtml(secMeta.label)} ainda</h3>
            <p>Nenhum nome foi adicionado nesta seção.</p>
          </div>
        `;
      } else {
        html += `<div class="cards-grid">`;
        for (const person of list) {
          const currentChoice = state.myVotes.relationship[person.id] || null;
          html += `
            <article class="vote-card ${currentChoice ? 'is-voted' : ''}" data-person-id="${person.id}">
              <div class="vote-card-head">
                <h4 class="person-name">${escapeHtml(person.name)}</h4>
                ${currentChoice ? '<span class="voted-mark">Salvo</span>' : ''}
              </div>
              <div class="choice-pair">
                ${secMeta.options
                  .map((opt) => {
                    const isSelected = currentChoice === opt.value;
                    const selClass = isSelected ? getChoiceSelectedClass(opt.value) : '';
                    return `
                      <button
                        type="button"
                        class="choice-btn ${selClass}"
                        data-action="vote-relationship"
                        data-person-id="${person.id}"
                        data-choice="${opt.value}"
                        aria-pressed="${isSelected ? 'true' : 'false'}"
                        ${!votingOpen ? 'disabled' : ''}
                      >
                        ${escapeHtml(opt.label)}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </article>
          `;
        }
        html += `</div>`;
      }
      html += `</section>`;
    }

    container.innerHTML = html;
  }

  function renderPregnancy() {
    const container = document.getElementById('pregnancy-container');
    const votingOpen = state.settings.voting_open;
    const options = state.meta.pregnancy_options || [];

    if (state.pregnancyPeople.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Nenhum nome cadastrado em Grávidas</h3>
          <p>Assim que os nomes forem adicionados pelo organizador, você poderá votar se vai ou não engravidar em ${escapeHtml(
            state.settings.year
          )}.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="cards-grid">
        ${state.pregnancyPeople
          .map((person) => {
            const currentChoice = state.myVotes.pregnancy[person.id] || null;
            return `
              <article class="vote-card ${currentChoice ? 'is-voted' : ''}">
                <div class="vote-card-head">
                  <h3 class="person-name">${escapeHtml(person.name)}</h3>
                  ${currentChoice ? '<span class="voted-mark">Salvo</span>' : ''}
                </div>
                <div class="choice-pair">
                  ${options
                    .map((opt) => {
                      const isSelected = currentChoice === opt.value;
                      const selClass = isSelected ? getChoiceSelectedClass(opt.value) : '';
                      return `
                        <button
                          type="button"
                          class="choice-btn ${selClass}"
                          data-action="vote-pregnancy"
                          data-person-id="${person.id}"
                          data-choice="${opt.value}"
                          aria-pressed="${isSelected ? 'true' : 'false'}"
                          ${!votingOpen ? 'disabled' : ''}
                        >
                          ${escapeHtml(opt.label)}
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderWorld() {
    const container = document.getElementById('world-container');
    const votingOpen = state.settings.voting_open;

    if (state.worldTopics.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Nenhum tema em Brasil e Mundo</h3>
          <p>Assim que os temas do ano forem cadastrados, eles aparecerão aqui para seus palpites.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = state.worldTopics
      .map((topic) => {
        const currentAnswer = state.myVotes.world[topic.id] || '';
        const isAnswered = Boolean(currentAnswer);

        let bodyHtml = '';
        if (topic.response_type === 'options') {
          bodyHtml = `
            <div class="world-options-grid">
              ${topic.options
                .map((opt) => {
                  const isSelected = currentAnswer === opt;
                  return `
                    <button
                      type="button"
                      class="world-option-btn ${isSelected ? 'selected' : ''}"
                      data-action="vote-world-option"
                      data-topic-id="${topic.id}"
                      data-answer="${escapeHtml(opt)}"
                      aria-pressed="${isSelected ? 'true' : 'false'}"
                      ${!votingOpen ? 'disabled' : ''}
                    >
                      ${escapeHtml(opt)}
                    </button>
                  `;
                })
                .join('')}
            </div>
          `;
        } else {
          bodyHtml = `
            <form class="world-open-form" data-action="vote-world-open" data-topic-id="${topic.id}">
              <input
                type="text"
                class="input"
                name="answer"
                maxlength="240"
                value="${escapeHtml(currentAnswer)}"
                placeholder="${escapeHtml(topic.placeholder || 'Escreva seu palpite...')}"
                ${!votingOpen ? 'disabled' : ''}
              />
              <button type="submit" class="btn btn-dark" ${!votingOpen ? 'disabled' : ''}>
                Salvar
              </button>
            </form>
            ${
              isAnswered
                ? `<p class="saved-answer-note">Seu palpite: “${escapeHtml(currentAnswer)}”</p>`
                : ''
            }
          `;
        }

        return `
          <article class="world-card">
            <div class="world-card-top">
              <span class="topic-tag">${escapeHtml(topic.tag || 'Geral')}</span>
              ${isAnswered ? '<span class="voted-mark">Respondido</span>' : ''}
            </div>
            <h3 class="world-title">${escapeHtml(topic.title)}</h3>
            ${bodyHtml}
          </article>
        `;
      })
      .join('');
  }

  function renderCustom() {
    const container = document.getElementById('custom-list-container');
    const composerCard = document.getElementById('custom-composer-card');
    const votingOpen = state.settings.voting_open;

    composerCard.classList.toggle('hidden', !votingOpen);

    if (state.customPredictions.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Nenhuma previsão anônima ainda</h3>
          <p>Mande a primeira previsão personalizada acima — ninguém vai saber quem escreveu!</p>
        </div>
      `;
      return;
    }

    container.innerHTML = state.customPredictions
      .map((pred) => {
        const { agree = 0, disagree = 0, blank = 0 } = pred.counts || {};
        const total = agree + disagree + blank;
        const pAgree = total ? (agree / total) * 100 : 0;
        const pDisagree = total ? (disagree / total) * 100 : 0;
        const pBlank = total ? (blank / total) * 100 : 0;

        return `
          <article class="custom-card" data-custom-id="${pred.id}">
            <p class="custom-quote">“${escapeHtml(pred.text)}”</p>
            <div class="custom-vote-row">
              <button
                type="button"
                class="custom-vote-btn ${pred.my_vote === 'agree' ? 'active-agree' : ''}"
                data-action="vote-custom"
                data-prediction-id="${pred.id}"
                data-vote="agree"
                aria-pressed="${pred.my_vote === 'agree' ? 'true' : 'false'}"
                ${!votingOpen ? 'disabled' : ''}
              >
                Concordo
              </button>
              <button
                type="button"
                class="custom-vote-btn ${pred.my_vote === 'disagree' ? 'active-disagree' : ''}"
                data-action="vote-custom"
                data-prediction-id="${pred.id}"
                data-vote="disagree"
                aria-pressed="${pred.my_vote === 'disagree' ? 'true' : 'false'}"
                ${!votingOpen ? 'disabled' : ''}
              >
                Discordo
              </button>
              <button
                type="button"
                class="custom-vote-btn ${pred.my_vote === 'blank' ? 'active-blank' : ''}"
                data-action="vote-custom"
                data-prediction-id="${pred.id}"
                data-vote="blank"
                aria-pressed="${pred.my_vote === 'blank' ? 'true' : 'false'}"
                ${!votingOpen ? 'disabled' : ''}
              >
                Voto em branco
              </button>
            </div>
            <div class="custom-tally">
              <div class="tally-bar" aria-hidden="true">
                <div class="tally-seg-agree" style="width: ${pAgree}%"></div>
                <div class="tally-seg-disagree" style="width: ${pDisagree}%"></div>
                <div class="tally-seg-blank" style="width: ${pBlank}%"></div>
              </div>
              <div class="tally-legend">
                <span>${agree} concordam</span>
                <span>${disagree} discordam</span>
                <span>${blank} em branco</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  async function loadAndRenderResults() {
    const container = document.getElementById('results-container');
    container.innerHTML = `<div class="empty-state"><p>Carregando resultados da galera...</p></div>`;
    try {
      const data = await apiFetch('/api/results');
      state.resultsData = data;
      renderResults(data);
    } catch (err) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Resultados indisponíveis</h3>
          <p>${escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }

  function getResultBarColor(value) {
    if (['vai_namorar', 'vai_noivar', 'vai_casar', 'vai_ficar_junto'].includes(value)) {
      return 'fill-emerald';
    }
    if (['vai_terminar', 'vai_divorciar'].includes(value)) return 'fill-wine';
    if (['vai_ficar_solteiro', 'nao_vai_engravidar'].includes(value)) return 'fill-stone';
    return '';
  }

  function renderResults(data) {
    const container = document.getElementById('results-container');
    let html = '';

    // 1. Relacionamento
    if (data.relationship.length > 0) {
      html += `<section class="results-block"><h3 class="results-block-title">Relacionamento</h3><div class="result-grid">`;
      for (const item of data.relationship) {
        const secLabel = state.meta.relationship_sections[item.section]?.label || item.section;
        html += `
          <article class="result-card">
            <div class="result-card-head">
              <h4>${escapeHtml(item.name)}</h4>
              <span class="result-card-sub">${escapeHtml(secLabel)} · ${item.total_votes} voto(s)</span>
            </div>
            ${item.breakdown
              .map((b) => {
                const pct = item.total_votes ? Math.round((b.count / item.total_votes) * 100) : 0;
                return `
                  <div class="result-bar-row">
                    <div class="result-bar-label">
                      <span>${escapeHtml(b.label)}</span>
                      <span>${pct}% (${b.count})</span>
                    </div>
                    <div class="result-bar-track">
                      <div class="result-bar-fill ${getResultBarColor(b.value)}" style="width: ${pct}%"></div>
                    </div>
                    ${
                      b.voters.length > 0
                        ? `<div class="result-voters">${escapeHtml(b.voters.join(', '))}</div>`
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </article>
        `;
      }
      html += `</div></section>`;
    }

    // 2. Grávidas
    if (data.pregnancy.length > 0) {
      html += `<section class="results-block"><h3 class="results-block-title">Grávidas</h3><div class="result-grid">`;
      for (const item of data.pregnancy) {
        html += `
          <article class="result-card">
            <div class="result-card-head">
              <h4>${escapeHtml(item.name)}</h4>
              <span class="result-card-sub">${item.total_votes} voto(s)</span>
            </div>
            ${item.breakdown
              .map((b) => {
                const pct = item.total_votes ? Math.round((b.count / item.total_votes) * 100) : 0;
                return `
                  <div class="result-bar-row">
                    <div class="result-bar-label">
                      <span>${escapeHtml(b.label)}</span>
                      <span>${pct}% (${b.count})</span>
                    </div>
                    <div class="result-bar-track">
                      <div class="result-bar-fill ${getResultBarColor(b.value)}" style="width: ${pct}%"></div>
                    </div>
                    ${
                      b.voters.length > 0
                        ? `<div class="result-voters">${escapeHtml(b.voters.join(', '))}</div>`
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </article>
        `;
      }
      html += `</div></section>`;
    }

    // 3. Brasil e Mundo
    if (data.world.length > 0) {
      html += `<section class="results-block"><h3 class="results-block-title">Brasil e Mundo</h3><div class="result-grid">`;
      for (const topic of data.world) {
        html += `<article class="result-card">
          <div class="result-card-head">
            <h4>${escapeHtml(topic.title)}</h4>
            <span class="result-card-sub">${topic.total_votes} palpite(s)</span>
          </div>`;
        if (topic.response_type === 'options') {
          html += topic.breakdown
            .map((b) => {
              const pct = topic.total_votes ? Math.round((b.count / topic.total_votes) * 100) : 0;
              return `
                <div class="result-bar-row">
                  <div class="result-bar-label">
                    <span>${escapeHtml(b.label)}</span>
                    <span>${pct}% (${b.count})</span>
                  </div>
                  <div class="result-bar-track">
                    <div class="result-bar-fill" style="width: ${pct}%"></div>
                  </div>
                  ${
                    b.voters.length > 0
                      ? `<div class="result-voters">${escapeHtml(b.voters.join(', '))}</div>`
                      : ''
                  }
                </div>
              `;
            })
            .join('');
        } else if (topic.answers.length === 0) {
          html += `<p class="result-voters">Nenhum palpite enviado ainda.</p>`;
        } else {
          html += `<ul class="open-answers-list">
            ${topic.answers
              .map(
                (a) => `
              <li class="open-answer-item">
                <span>${escapeHtml(a.answer)}</span>
                <span class="open-answer-who">${escapeHtml(a.participant)}</span>
              </li>`
              )
              .join('')}
          </ul>`;
        }
        html += `</article>`;
      }
      html += `</div></section>`;
    }

    // 4. Outros (100% Anônimo — apenas totais)
    if (data.custom.length > 0) {
      html += `<section class="results-block"><h3 class="results-block-title">Outros (Anônimo)</h3><div class="result-grid">`;
      for (const pred of data.custom) {
        const total = pred.total_votes;
        const rows = [
          { label: 'Concordo', count: pred.counts.agree, cls: 'fill-emerald' },
          { label: 'Discordo', count: pred.counts.disagree, cls: 'fill-wine' },
          { label: 'Voto em branco', count: pred.counts.blank, cls: 'fill-stone' },
        ];
        html += `
          <article class="result-card">
            <div class="result-card-head">
              <h4>“${escapeHtml(pred.text)}”</h4>
              <span class="result-card-sub">${total} voto(s)</span>
            </div>
            ${rows
              .map((r) => {
                const pct = total ? Math.round((r.count / total) * 100) : 0;
                return `
                  <div class="result-bar-row">
                    <div class="result-bar-label">
                      <span>${r.label}</span>
                      <span>${pct}% (${r.count})</span>
                    </div>
                    <div class="result-bar-track">
                      <div class="result-bar-fill ${r.cls}" style="width: ${pct}%"></div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </article>
        `;
      }
      html += `</div></section>`;
    }

    if (!html) {
      html = `<div class="empty-state"><h3>Nenhum resultado ainda</h3><p>Assim que os votos começarem a chegar, eles aparecerão aqui.</p></div>`;
    }

    container.innerHTML = html;
  }

  // --- Event Handlers ---

  function bindEvents() {
    // Registration form
    const regForm = document.getElementById('register-form');
    regForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('participant-name-input');
      const btn = document.getElementById('register-submit-btn');
      const name = input.value.trim();
      if (name.length < 2) {
        showToast('Digite seu nome (pelo menos 2 letras).', 'error');
        input.focus();
        return;
      }

      btn.disabled = true;
      try {
        const res = await apiFetch('/api/participants', {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
        localStorage.setItem(STORAGE_PARTICIPANT_KEY, String(res.participant.id));
        state.participant = res.participant;
        state.myVotes = res.my_votes;
        if (!res.isReturning) state.participantsCount += 1;
        input.value = '';
        showToast(
          res.isReturning
            ? `Bem-vindo(a) de volta, ${res.participant.name}!`
            : `Inscrição feita, ${res.participant.name}! Hora de votar.`,
          'success'
        );
        renderAll();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    // Switch user
    document.getElementById('switch-user-btn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_PARTICIPANT_KEY);
      state.participant = null;
      state.myVotes = { relationship: {}, pregnancy: {}, world: {} };
      renderAll();
      document.getElementById('participant-name-input').focus();
    });

    // Category tabs
    document.getElementById('category-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-tab');
      if (!btn) return;
      state.activeTab = btn.dataset.tab;
      renderActiveTab();
    });

    // Relationship subfilters
    document.getElementById('relationship-subfilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.subfilter-btn');
      if (!btn) return;
      state.relationshipFilter = btn.dataset.section;
      renderRelationship();
    });

    // Custom prediction character counter
    const customInput = document.getElementById('custom-prediction-input');
    const charCount = document.getElementById('custom-char-count');
    customInput.addEventListener('input', () => {
      charCount.textContent = `${customInput.value.length} / 280`;
    });

    // Submit anonymous custom prediction (strictly anonymousOnly: true!)
    document.getElementById('custom-prediction-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = customInput.value.trim();
      if (text.length < 5) {
        showToast('Escreva uma previsão com pelo menos 5 caracteres.', 'error');
        customInput.focus();
        return;
      }

      const submitBtn = document.getElementById('custom-submit-btn');
      submitBtn.disabled = true;
      try {
        const res = await apiFetch(
          '/api/custom-predictions',
          {
            method: 'POST',
            body: JSON.stringify({ text }),
          },
          { anonymousOnly: true }
        );
        state.customPredictions.unshift(res.prediction);
        customInput.value = '';
        charCount.textContent = '0 / 280';
        updateProgressAndBadges();
        renderCustom();
        showToast('Previsão publicada anonimamente!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Delegated clicks for voting across Relationship, Pregnancy, World options, and Custom
    document.getElementById('workspace-view').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'vote-relationship') {
        const personId = Number(btn.dataset.personId);
        const choice = btn.dataset.choice;
        const prev = state.myVotes.relationship[personId];
        state.myVotes.relationship[personId] = choice;
        updateProgressAndBadges();
        renderRelationship();
        try {
          await apiFetch('/api/votes/relationship', {
            method: 'POST',
            body: JSON.stringify({ person_id: personId, choice }),
          });
        } catch (err) {
          if (prev) state.myVotes.relationship[personId] = prev;
          else delete state.myVotes.relationship[personId];
          updateProgressAndBadges();
          renderRelationship();
          showToast(err.message, 'error');
        }
      }

      if (action === 'vote-pregnancy') {
        const personId = Number(btn.dataset.personId);
        const choice = btn.dataset.choice;
        const prev = state.myVotes.pregnancy[personId];
        state.myVotes.pregnancy[personId] = choice;
        updateProgressAndBadges();
        renderPregnancy();
        try {
          await apiFetch('/api/votes/pregnancy', {
            method: 'POST',
            body: JSON.stringify({ person_id: personId, choice }),
          });
        } catch (err) {
          if (prev) state.myVotes.pregnancy[personId] = prev;
          else delete state.myVotes.pregnancy[personId];
          updateProgressAndBadges();
          renderPregnancy();
          showToast(err.message, 'error');
        }
      }

      if (action === 'vote-world-option') {
        const topicId = Number(btn.dataset.topicId);
        const answer = btn.dataset.answer;
        const prev = state.myVotes.world[topicId];
        state.myVotes.world[topicId] = answer;
        updateProgressAndBadges();
        renderWorld();
        try {
          await apiFetch('/api/votes/world', {
            method: 'POST',
            body: JSON.stringify({ topic_id: topicId, answer }),
          });
        } catch (err) {
          if (prev) state.myVotes.world[topicId] = prev;
          else delete state.myVotes.world[topicId];
          updateProgressAndBadges();
          renderWorld();
          showToast(err.message, 'error');
        }
      }

      if (action === 'vote-custom') {
        const predictionId = Number(btn.dataset.predictionId);
        const clickedVote = btn.dataset.vote;
        const item = state.customPredictions.find((p) => p.id === predictionId);
        if (!item) return;

        // Clicar no botão já ativo remove o voto (deixa sem votar)
        const nextVote = item.my_vote === clickedVote ? null : clickedVote;

        try {
          const res = await apiFetch(
            `/api/custom-predictions/${predictionId}/vote`,
            {
              method: 'POST',
              body: JSON.stringify({ vote: nextVote }),
            },
            { anonymousOnly: true }
          );
          item.my_vote = res.my_vote;
          item.counts = res.counts;
          renderCustom();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    // Delegated submit for open-text World predictions
    document.getElementById('world-container').addEventListener('submit', async (e) => {
      const form = e.target.closest('form[data-action="vote-world-open"]');
      if (!form) return;
      e.preventDefault();
      const topicId = Number(form.dataset.topicId);
      const input = form.querySelector('input[name="answer"]');
      const answer = input.value.trim();

      try {
        const res = await apiFetch('/api/votes/world', {
          method: 'POST',
          body: JSON.stringify({ topic_id: topicId, answer }),
        });
        if (res.vote.cleared) {
          delete state.myVotes.world[topicId];
          showToast('Palpite removido.');
        } else {
          state.myVotes.world[topicId] = res.vote.answer;
          showToast('Palpite salvo!', 'success');
        }
        updateProgressAndBadges();
        renderWorld();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  bindEvents();
  loadBootstrap().catch((err) => {
    showToast(err.message || 'Erro ao carregar o site.', 'error');
  });
})();
