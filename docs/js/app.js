(() => {
  'use strict';

  const STORAGE_SESSION_KEY = 'previsoes_live_session_v1';
  const POLL_INTERVAL_MS = 1800;

  const DB = window.PrevisoesDB;

  const state = {
    entryMode: 'join', // 'join' | 'create'
    foundGroup: null, // { group, phase, members }
    session: null, // { groupId, groupCode, groupName, memberId, memberName, isHost }
    activeView: 'live', // 'live' | 'summary'
    liveData: null,
    lastStageKey: '',
    pollTimer: null,
    pollInFlight: false,
    // Host lobby config
    hostConfig: {
      includeRelationship: true,
      includePregnancy: true,
      includeWorld: true,
      selectedTags: null, // null = all tags
      includeCustom: true,
    },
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

  function loadSavedSession() {
    try {
      const raw = localStorage.getItem(STORAGE_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.groupId && parsed.memberId && parsed.groupCode) return parsed;
    } catch {}
    return null;
  }

  function saveSession(sessionObj) {
    try {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(sessionObj));
    } catch {}
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(successMsg, 'success'))
        .catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg, 'success');
    } catch {
      showToast(`Copie manualmente: ${text}`);
    }
    ta.remove();
  }

  function getInviteUrl(code) {
    const base = window.location.origin + window.location.pathname;
    return `${base}?grupo=${encodeURIComponent(code)}`;
  }

  function getPhaseLabel(phase) {
    const map = {
      lobby: 'Aguardando início',
      voting: 'Modo Live ao vivo',
      custom_submit: 'Criando previsões personalizadas',
      custom_vote: 'Votando previsões personalizadas',
      finished: 'Live encerrado · Ver palpites',
    };
    return map[phase] || 'Sala ativa';
  }

  function getChoiceSelectedClass(type, choice) {
    if (type === 'relationship') {
      if (['vai_namorar', 'vai_noivar', 'vai_casar', 'vai_ficar_junto'].includes(choice)) {
        return 'selected-positive';
      }
      if (['vai_terminar', 'vai_divorciar'].includes(choice)) return 'selected-negative';
      return 'selected-neutral';
    }
    if (type === 'pregnancy') {
      return choice === 'vai_engravidar' ? 'selected-coral' : 'selected-neutral';
    }
    if (type === 'custom') {
      if (choice === 'agree') return 'selected-positive';
      if (choice === 'disagree') return 'selected-negative';
      return 'selected-neutral';
    }
    return 'selected-coral';
  }

  // --- Polling Lifecycle ---

  function startPolling() {
    stopPolling();
    pollOnce(true);
    state.pollTimer = setInterval(() => {
      if (!document.hidden && state.session) {
        pollOnce(false);
      }
    }, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollOnce(forceFull = false) {
    if (!state.session || state.pollInFlight) return;
    state.pollInFlight = true;
    try {
      const data = await DB.getLiveState(state.session.groupId, state.session.memberId);
      state.liveData = data;

      // Sync topbar live dot
      const isLiveNow = ['voting', 'custom_submit', 'custom_vote'].includes(data.session.phase);
      document.getElementById('desktop-live-dot')?.classList.toggle('hidden', !isLiveNow);
      document.getElementById('bottom-live-dot')?.classList.toggle('hidden', !isLiveNow);

      if (state.activeView === 'live') {
        renderLiveStage(data, forceFull);
      }
    } catch (err) {
      if (forceFull) {
        showToast(err.message || 'Erro ao sincronizar com o grupo.', 'error');
      }
    } finally {
      state.pollInFlight = false;
    }
  }

  // --- Top-Level Screen Switching ---

  function enterGroupSession(group, member) {
    state.session = {
      groupId: Number(group.id),
      groupCode: group.code,
      groupName: group.name,
      memberId: Number(member.id),
      memberName: member.name,
      isHost: Boolean(member.is_host),
    };
    saveSession(state.session);
    state.activeView = 'live';
    state.lastStageKey = '';
    state.liveData = null;

    // Clean URL query param cleanly without reload
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    renderShell();
    startPolling();
  }

  function leaveGroupSession() {
    stopPolling();
    state.session = null;
    state.liveData = null;
    state.lastStageKey = '';
    state.foundGroup = null;
    renderShell();
    renderEntryScreen();
  }

  function renderShell() {
    const entryView = document.getElementById('entry-view');
    const workspaceView = document.getElementById('workspace-view');
    const topbarUser = document.getElementById('topbar-user');
    const bottomNav = document.getElementById('bottom-nav');
    const brandTitle = document.getElementById('brand-title');
    const brandBadge = document.getElementById('brand-badge');
    const topbarCodeBtn = document.getElementById('topbar-code-btn');

    if (!state.session) {
      entryView.classList.remove('hidden');
      workspaceView.classList.add('hidden');
      topbarUser.classList.add('hidden');
      bottomNav.classList.add('hidden');
      brandTitle.textContent = 'Previsões';
      brandBadge.textContent = '2027';
      topbarCodeBtn.classList.add('hidden');
      return;
    }

    entryView.classList.add('hidden');
    workspaceView.classList.remove('hidden');
    topbarUser.classList.remove('hidden');
    bottomNav.classList.remove('hidden');

    brandTitle.textContent = state.session.groupName;
    brandBadge.textContent = state.session.isHost ? 'Host' : 'Live';
    topbarCodeBtn.classList.remove('hidden');
    document.getElementById('topbar-code-text').textContent = state.session.groupCode;
    document.getElementById('user-display-name').textContent = state.session.memberName;
    document.getElementById('user-avatar').textContent = state.session.memberName
      .trim()
      .charAt(0)
      .toUpperCase();

    renderActiveView();
  }

  function renderActiveView() {
    document.querySelectorAll('#desktop-group-nav .cat-tab, #bottom-nav .bottom-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
    });
    document.getElementById('panel-live').classList.toggle('hidden', state.activeView !== 'live');
    document.getElementById('panel-summary').classList.toggle('hidden', state.activeView !== 'summary');

    if (state.activeView === 'live') {
      if (state.liveData) renderLiveStage(state.liveData, true);
      else pollOnce(true);
    } else {
      loadAndRenderMySummary();
    }
  }

  // --- Entry Screen ---

  function renderEntryScreen() {
    document.querySelectorAll('[data-entry-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.entryMode === state.entryMode);
    });
    document.getElementById('entry-join-panel').classList.toggle('hidden', state.entryMode !== 'join');
    document
      .getElementById('entry-create-panel')
      .classList.toggle('hidden', state.entryMode !== 'create');

    // Saved recent session card
    const saved = loadSavedSession();
    const resumeCard = document.getElementById('recent-session-card');
    if (saved) {
      resumeCard.classList.remove('hidden');
      document.getElementById('recent-session-title').textContent = saved.groupName;
      document.getElementById('recent-session-sub').textContent = `${saved.groupCode} • ${saved.memberName}${
        saved.isHost ? ' (Host)' : ''
      }`;
    } else {
      resumeCard.classList.add('hidden');
    }

    // Lookup form vs found group member picker
    const lookupForm = document.getElementById('lookup-group-form');
    const foundBox = document.getElementById('found-group-box');

    if (!state.foundGroup) {
      lookupForm.classList.remove('hidden');
      foundBox.classList.add('hidden');
    } else {
      lookupForm.classList.add('hidden');
      foundBox.classList.remove('hidden');
      document.getElementById('found-group-name').textContent = `${state.foundGroup.group.name} (${state.foundGroup.group.code})`;
      document.getElementById('found-group-phase').textContent = getPhaseLabel(state.foundGroup.phase);

      const members = state.foundGroup.members || [];
      const wrap = document.getElementById('existing-members-wrap');
      const listEl = document.getElementById('existing-members-list');
      const newLabel = document.getElementById('join-new-name-label');

      if (members.length > 0) {
        wrap.classList.remove('hidden');
        newLabel.textContent = 'Não está na lista? Digite seu nome';
        listEl.innerHTML = members
          .map(
            (m) => `
          <button type="button" class="member-pick-btn" data-pick-member-id="${m.id}">
            <span>${escapeHtml(m.name)}</span>
            ${m.is_host ? '<span class="host-mini-badge">Host</span>' : ''}
          </button>`
          )
          .join('');
      } else {
        wrap.classList.add('hidden');
        newLabel.textContent = 'Digite seu nome para entrar';
      }
    }
  }

  // --- Live Stage Rendering (Incremental & Full) ---

  function computeStageKey(data) {
    const s = data.session;
    const item = data.current_item;
    const mv = data.my_vote;
    return [
      s.phase,
      s.current_index,
      s.total_items,
      s.custom_index,
      s.custom_total_vote,
      item ? `${item.type}:${item.id}` : 'none',
      mv ? `${mv.skipped ? 'skip' : mv.choice}` : 'unvoted',
      (data.my_custom_predictions || []).length,
    ].join('|');
  }

  function renderPresenceChipsHtml(members, showAnswered) {
    return members
      .map((m) => {
        const answeredCls = showAnswered && m.has_answered ? 'is-answered' : '';
        const icon = showAnswered
          ? m.has_answered
            ? '<span aria-hidden="true">✓</span>'
            : '<span class="status-dot' + (m.is_online ? ' online' : '') + '"></span>'
          : '<span class="status-dot' + (m.is_online ? ' online' : '') + '"></span>';
        return `
          <span class="presence-chip ${answeredCls}">
            ${icon}
            <span>${escapeHtml(m.name)}</span>
            ${m.is_host ? '<span class="host-mini-badge">Host</span>' : ''}
          </span>
        `;
      })
      .join('');
  }

  function updateDynamicLiveCounters(data) {
    const members = data.members || [];
    const phase = data.session.phase;

    if (phase === 'lobby') {
      const chipsEl = document.getElementById('lobby-presence-chips');
      const countEl = document.getElementById('lobby-presence-count');
      if (chipsEl) chipsEl.innerHTML = renderPresenceChipsHtml(members, false);
      if (countEl) {
        countEl.textContent =
          members.length === 1 ? '1 pessoa na sala' : `${members.length} pessoas na sala`;
      }
      return;
    }

    if (phase === 'custom_submit') {
      const countEl = document.getElementById('custom-submitted-count');
      if (countEl) {
        const n = data.custom_submitted_count || 0;
        countEl.textContent =
          n === 0
            ? 'Nenhuma previsão enviada ainda'
            : n === 1
            ? '1 previsão enviada pelo grupo'
            : `${n} previsões enviadas pelo grupo`;
      }
      const hostStatus = document.getElementById('host-deck-status');
      if (hostStatus) hostStatus.textContent = `${data.custom_submitted_count || 0} enviada(s)`;
      return;
    }

    if (phase === 'voting' || phase === 'custom_vote') {
      const answered = data.answered_count || 0;
      const total = members.length;
      const allDone = total > 0 && answered >= total;

      const countEl = document.getElementById('voting-answered-count');
      if (countEl) countEl.textContent = `${answered} de ${total} responderam`;

      const chipsEl = document.getElementById('voting-presence-chips');
      if (chipsEl) chipsEl.innerHTML = renderPresenceChipsHtml(members, true);

      const hostStatus = document.getElementById('host-deck-status');
      if (hostStatus) {
        hostStatus.textContent = allDone
          ? 'Todos responderam!'
          : `${answered} de ${total} responderam`;
      }

      const nextBtn = document.getElementById('host-next-btn');
      if (nextBtn) {
        nextBtn.classList.toggle('all-done', allDone);
      }
    }
  }

  function renderLiveStage(data, forceFull = false) {
    const stageKey = computeStageKey(data);
    if (!forceFull && stageKey === state.lastStageKey) {
      updateDynamicLiveCounters(data);
      return;
    }
    state.lastStageKey = stageKey;

    const container = document.getElementById('live-stage-container');
    const phase = data.session.phase;

    if (phase === 'lobby') {
      container.innerHTML = buildLobbyHtml(data);
      return;
    }
    if (phase === 'voting') {
      container.innerHTML = buildVotingHtml(data);
      return;
    }
    if (phase === 'custom_submit') {
      container.innerHTML = buildCustomSubmitHtml(data);
      return;
    }
    if (phase === 'custom_vote') {
      container.innerHTML = buildCustomVoteHtml(data);
      return;
    }
    container.innerHTML = buildFinishedHtml(data);
  }

  function buildLobbyHtml(data) {
    const { group, member, members, catalog } = data;
    const allTags = catalog?.world_tags || [];
    if (state.hostConfig.selectedTags === null && allTags.length > 0) {
      state.hostConfig.selectedTags = [...allTags];
    }

    const hostSection = member.is_host
      ? `
        <div class="live-card">
          <h2>Iniciar Modo Live</h2>
          <p class="live-card-sub">
            Escolha o que entra nesta rodada. As perguntas vão aparecer ao mesmo tempo no celular de todo mundo.
          </p>

          <div class="config-list">
            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-rel" ${state.hostConfig.includeRelationship ? 'checked' : ''} />
                <div>
                  <strong>Relacionamento</strong>
                  <span>${catalog.relationship} pessoa(s) cadastrada(s)</span>
                </div>
              </div>
            </label>

            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-preg" ${state.hostConfig.includePregnancy ? 'checked' : ''} />
                <div>
                  <strong>Grávidas</strong>
                  <span>${catalog.pregnancy} pessoa(s) cadastrada(s)</span>
                </div>
              </div>
            </label>

            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-world" ${state.hostConfig.includeWorld ? 'checked' : ''} />
                <div>
                  <strong>Brasil e Mundo</strong>
                  <span>${catalog.world} tema(s) disponível(is)</span>
                </div>
              </div>
            </label>

            ${
              state.hostConfig.includeWorld && allTags.length > 0
                ? `<div class="tag-filter-row" id="lobby-tag-filters">
                    ${allTags
                      .map((tg) => {
                        const sel = (state.hostConfig.selectedTags || []).includes(tg);
                        return `<button type="button" class="tag-filter-chip ${sel ? 'selected' : ''}" data-toggle-tag="${escapeHtml(
                          tg
                        )}">${escapeHtml(tg)}</button>`;
                      })
                      .join('')}
                  </div>`
                : ''
            }

            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-custom" ${state.hostConfig.includeCustom ? 'checked' : ''} />
                <div>
                  <strong>Momento Previsões Personalizadas</strong>
                  <span>Todos escrevem em segredo e depois votam ao vivo</span>
                </div>
              </div>
            </label>
          </div>

          <button type="button" class="btn btn-primary" style="width: 100%; min-height: 50px;" data-action="host-start-live">
            Iniciar Modo Live agora
          </button>
        </div>
      `
      : `
        <div class="waiting-note">
          <strong>Aguardando o Host iniciar o Modo Live...</strong><br />
          Assim que começar, a primeira previsão aparece automaticamente aqui na sua tela.
        </div>
      `;

    return `
      <div class="live-stack">
        <div class="code-hero-card">
          <div class="code-hero-label">Código do grupo</div>
          <div class="code-hero-value">${escapeHtml(group.code)}</div>
          <div class="code-hero-actions">
            <button type="button" class="btn btn-on-dark btn-sm" data-action="copy-code">
              Copiar código
            </button>
            <button type="button" class="btn btn-on-dark btn-sm" data-action="copy-link">
              Copiar link
            </button>
          </div>
        </div>

        <div class="live-card">
          <div class="presence-head">
            <h3>Participantes na sala</h3>
            <span class="presence-count" id="lobby-presence-count">
              ${members.length === 1 ? '1 pessoa na sala' : `${members.length} pessoas na sala`}
            </span>
          </div>
          <div class="presence-chips" id="lobby-presence-chips">
            ${renderPresenceChipsHtml(members, false)}
          </div>
        </div>

        ${hostSection}
      </div>
    `;
  }

  function buildVotingHtml(data) {
    const { session, current_item: item, my_vote: myVote, member, members, answered_count } = data;
    if (!item) {
      return `<div class="empty-state"><h3>Carregando previsão...</h3></div>`;
    }

    const num = session.current_index + 1;
    const total = session.total_items;
    const pct = total > 0 ? Math.round((num / total) * 100) : 0;
    const allDone = members.length > 0 && answered_count >= members.length;

    let badgeLabel = '';
    let subtitle = '';
    let title = '';
    let controlsHtml = '';

    if (item.type === 'relationship') {
      const sec = DB.RELATIONSHIP_SECTIONS[item.section];
      badgeLabel = `Relacionamento · ${sec?.label || item.section}`;
      subtitle = 'Qual é o seu palpite?';
      title = item.name;
      controlsHtml = `
        <div class="choice-pair">
          ${(sec?.options || [])
            .map((opt) => {
              const isSel = myVote && !myVote.skipped && myVote.choice === opt.value;
              const cls = isSel ? getChoiceSelectedClass('relationship', opt.value) : '';
              return `
                <button
                  type="button"
                  class="choice-btn ${cls}"
                  data-action="live-vote"
                  data-item-type="relationship"
                  data-item-id="${item.id}"
                  data-choice="${escapeHtml(opt.value)}"
                >
                  ${escapeHtml(opt.label)}
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    } else if (item.type === 'pregnancy') {
      badgeLabel = 'Grávidas';
      subtitle = 'Vai engravidar?';
      title = item.name;
      controlsHtml = `
        <div class="choice-pair">
          ${DB.PREGNANCY_OPTIONS.map((opt) => {
            const isSel = myVote && !myVote.skipped && myVote.choice === opt.value;
            const cls = isSel ? getChoiceSelectedClass('pregnancy', opt.value) : '';
            return `
              <button
                type="button"
                class="choice-btn ${cls}"
                data-action="live-vote"
                data-item-type="pregnancy"
                data-item-id="${item.id}"
                data-choice="${escapeHtml(opt.value)}"
              >
                ${escapeHtml(opt.label)}
              </button>
            `;
          }).join('')}
        </div>
      `;
    } else if (item.type === 'world') {
      badgeLabel = `Brasil & Mundo · ${item.tag || 'Geral'}`;
      subtitle = 'Dê seu palpite secreto';
      title = item.title;

      if (item.response_type === 'options') {
        const opts = Array.isArray(item.options) ? item.options : [];
        const pairClass = opts.length === 2 ? 'choice-pair' : 'choice-stack';
        controlsHtml = `
          <div class="${pairClass}">
            ${opts
              .map((opt) => {
                const isSel = myVote && !myVote.skipped && myVote.choice === opt;
                return `
                  <button
                    type="button"
                    class="choice-btn ${isSel ? 'selected-coral' : ''}"
                    data-action="live-vote"
                    data-item-type="world"
                    data-item-id="${item.id}"
                    data-choice="${escapeHtml(opt)}"
                  >
                    ${escapeHtml(opt)}
                  </button>
                `;
              })
              .join('')}
          </div>
        `;
      } else {
        const curVal = myVote && !myVote.skipped ? myVote.choice : '';
        controlsHtml = `
          <form class="world-open-form" id="live-open-vote-form" data-item-id="${item.id}">
            <input
              type="text"
              class="input"
              name="answer"
              maxlength="240"
              value="${escapeHtml(curVal)}"
              placeholder="${escapeHtml(item.placeholder || 'Escreva seu palpite...')}"
            />
            <button type="submit" class="btn btn-primary">Salvar palpite</button>
          </form>
        `;
      }
    }

    const isSkipped = Boolean(myVote && myVote.skipped);
    const hasVoted = Boolean(myVote && !myVote.skipped && myVote.choice);
    const savedNote = hasVoted
      ? `<div class="secret-saved-note">Palpite secreto salvo! Ninguém vê sua resposta.</div>`
      : isSkipped
      ? `<div class="secret-saved-note is-skipped">Você optou por pular este tema.</div>`
      : '';

    const nextLabel =
      num < total
        ? 'Próxima pergunta →'
        : session.include_custom
        ? 'Ir para Personalizadas →'
        : 'Finalizar Live →';

    const hostDeck = member.is_host
      ? `
        <div class="host-deck">
          <div class="host-deck-head">
            <span class="host-deck-label">Controle do Host</span>
            <span class="host-deck-status" id="host-deck-status">
              ${allDone ? 'Todos responderam!' : `${answered_count} de ${members.length} responderam`}
            </span>
          </div>
          <div class="host-deck-main-row">
            <button
              type="button"
              class="btn btn-on-dark"
              data-host-action="prev"
              ${session.current_index === 0 ? 'disabled' : ''}
            >
              ← Voltar
            </button>
            <button
              type="button"
              id="host-next-btn"
              class="btn btn-host-next ${allDone ? 'all-done' : ''}"
              data-host-action="next"
            >
              ${nextLabel}
            </button>
          </div>
          <div class="host-deck-secondary">
            <button type="button" class="host-text-btn" data-host-action="goto_custom_submit">
              Pular para Personalizadas
            </button>
            <button type="button" class="host-text-btn" data-host-action="finish">
              Encerrar Live
            </button>
          </div>
        </div>
      `
      : '';

    return `
      <div class="live-stack">
        <div class="live-progress-bar-wrap">
          <div class="live-progress-meta">
            <span class="live-cat-pill">${escapeHtml(badgeLabel)}</span>
            <span>${num} de ${total}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>

        <article class="live-prompt-card">
          <span class="live-prompt-subtitle">${escapeHtml(subtitle)}</span>
          <h2 class="live-prompt-title">${escapeHtml(title)}</h2>
          ${controlsHtml}
          <button
            type="button"
            class="skip-btn ${isSkipped ? 'is-skipped' : ''}"
            data-action="live-skip"
            data-item-type="${item.type}"
            data-item-id="${item.id}"
          >
            ${isSkipped ? 'Tema pulado ✓' : 'Pular este tema'}
          </button>
          ${savedNote}
        </article>

        <div class="live-card">
          <div class="presence-head">
            <h3>Status da sala (votos secretos)</h3>
            <span class="presence-count" id="voting-answered-count">
              ${answered_count} de ${members.length} responderam
            </span>
          </div>
          <div class="presence-chips" id="voting-presence-chips">
            ${renderPresenceChipsHtml(members, true)}
          </div>
        </div>

        ${hostDeck}
      </div>
    `;
  }

  function buildCustomSubmitHtml(data) {
    const { member, custom_submitted_count, my_custom_predictions } = data;
    const myList = my_custom_predictions || [];

    const hostDeck = member.is_host
      ? `
        <div class="host-deck">
          <div class="host-deck-head">
            <span class="host-deck-label">Controle do Host</span>
            <span class="host-deck-status" id="host-deck-status">
              ${custom_submitted_count} enviada(s)
            </span>
          </div>
          <button type="button" class="btn btn-host-next all-done" style="width: 100%;" data-host-action="start_custom_vote">
            Encerrar envios e começar votação →
          </button>
          <div class="host-deck-secondary">
            <button type="button" class="host-text-btn" data-host-action="finish">
              Finalizar sem votar personalizadas
            </button>
          </div>
        </div>
      `
      : `
        <div class="waiting-note">
          Quando o Host encerrar o tempo de envio, as previsões vão aparecer uma por uma (sem mostrar o autor) para todos votarem!
        </div>
      `;

    return `
      <div class="live-stack">
        <div class="live-progress-meta">
          <span class="live-cat-pill anon-pill">Momento Personalizadas • Secreto</span>
          <span id="custom-submitted-count">
            ${
              custom_submitted_count === 0
                ? 'Nenhuma enviada ainda'
                : custom_submitted_count === 1
                ? '1 enviada pelo grupo'
                : `${custom_submitted_count} enviadas pelo grupo`
            }
          </span>
        </div>

        <div class="live-card">
          <h2>Escreva previsões personalizadas</h2>
          <p class="live-card-sub">
            Mande quantas previsões quiser sobre a galera ou o ano. Na votação ninguém vai saber quem escreveu — só no fim do ano!
          </p>
          <form id="live-custom-submit-form">
            <textarea
              id="live-custom-textarea"
              class="textarea"
              maxlength="280"
              placeholder="Ex: Alguém da sala vai mudar de cidade antes de julho..."
              required
            ></textarea>
            <div class="composer-footer">
              <span class="char-count" id="live-custom-char">0 / 280</span>
              <button type="submit" class="btn btn-primary" id="live-custom-send-btn">
                Enviar previsão secreta
              </button>
            </div>
          </form>
        </div>

        ${
          myList.length > 0
            ? `
          <div class="live-card">
            <div class="presence-head">
              <h3>Suas previsões enviadas (só você vê)</h3>
              <span class="presence-count">${myList.length}</span>
            </div>
            <ul class="my-customs-list">
              ${myList.map((c) => `<li class="my-customs-item">“${escapeHtml(c.text)}”</li>`).join('')}
            </ul>
          </div>`
            : ''
        }

        ${hostDeck}
      </div>
    `;
  }

  function buildCustomVoteHtml(data) {
    const { session, current_item: item, my_vote: myVote, member, members, answered_count } = data;
    if (!item) {
      return `<div class="empty-state"><h3>Carregando previsão personalizada...</h3></div>`;
    }

    const num = session.custom_index + 1;
    const total = session.custom_total_vote;
    const pct = total > 0 ? Math.round((num / total) * 100) : 0;
    const allDone = members.length > 0 && answered_count >= members.length;

    const isSkipped = Boolean(myVote && myVote.skipped);
    const curChoice = myVote && !myVote.skipped ? myVote.choice : null;

    const savedNote = curChoice
      ? `<div class="secret-saved-note">Voto secreto registrado!</div>`
      : isSkipped
      ? `<div class="secret-saved-note is-skipped">Você optou por pular esta previsão.</div>`
      : '';

    const hostDeck = member.is_host
      ? `
        <div class="host-deck">
          <div class="host-deck-head">
            <span class="host-deck-label">Controle do Host</span>
            <span class="host-deck-status" id="host-deck-status">
              ${allDone ? 'Todos votaram!' : `${answered_count} de ${members.length} responderam`}
            </span>
          </div>
          <div class="host-deck-main-row">
            <button
              type="button"
              class="btn btn-on-dark"
              data-host-action="prev"
              ${session.custom_index === 0 ? 'disabled' : ''}
            >
              ← Voltar
            </button>
            <button
              type="button"
              id="host-next-btn"
              class="btn btn-host-next ${allDone ? 'all-done' : ''}"
              data-host-action="next"
            >
              ${num < total ? 'Próxima previsão →' : 'Finalizar Live ✓'}
            </button>
          </div>
        </div>
      `
      : '';

    return `
      <div class="live-stack">
        <div class="live-progress-bar-wrap">
          <div class="live-progress-meta">
            <span class="live-cat-pill anon-pill">Personalizada • Autor oculto</span>
            <span>${num} de ${total}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>

        <article class="live-prompt-card">
          <span class="live-prompt-subtitle">Você concorda com essa previsão?</span>
          <h2 class="live-prompt-title">“${escapeHtml(item.text)}”</h2>

          <div class="choice-pair">
            <button
              type="button"
              class="choice-btn ${curChoice === 'agree' ? 'selected-positive' : ''}"
              data-action="live-vote"
              data-item-type="custom"
              data-item-id="${item.id}"
              data-choice="agree"
            >
              Concordo
            </button>
            <button
              type="button"
              class="choice-btn ${curChoice === 'disagree' ? 'selected-negative' : ''}"
              data-action="live-vote"
              data-item-type="custom"
              data-item-id="${item.id}"
              data-choice="disagree"
            >
              Discordo
            </button>
          </div>

          <button
            type="button"
            class="skip-btn ${isSkipped ? 'is-skipped' : ''}"
            data-action="live-skip"
            data-item-type="custom"
            data-item-id="${item.id}"
          >
            ${isSkipped ? 'Pulado / Em branco ✓' : 'Pular / Voto em branco'}
          </button>

          ${savedNote}
        </article>

        <div class="live-card">
          <div class="presence-head">
            <h3>Status da sala (votos secretos)</h3>
            <span class="presence-count" id="voting-answered-count">
              ${answered_count} de ${members.length} responderam
            </span>
          </div>
          <div class="presence-chips" id="voting-presence-chips">
            ${renderPresenceChipsHtml(members, true)}
          </div>
        </div>

        ${hostDeck}
      </div>
    `;
  }

  function buildFinishedHtml(data) {
    const { group, member } = data;
    return `
      <div class="live-stack">
        <div class="finished-card">
          <div class="finished-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
          </div>
          <h2>Previsões trancadas!</h2>
          <p>
            Todos os palpites do grupo <strong>${escapeHtml(group.name)}</strong> foram salvos em segredo.
            Você pode voltar quando quiser usando o código <strong>${escapeHtml(group.code)}</strong> e selecionando seu nome para rever suas escolhas.
          </p>
          <div class="finished-actions">
            <button type="button" class="btn btn-primary" data-action="open-summary">
              Ver meus palpites
            </button>
            ${
              member.is_host
                ? `<button type="button" class="btn btn-secondary" data-host-action="back_to_lobby">
                    Voltar ao Lobby (Host)
                  </button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  // --- Private Summary ("Meus Palpites") ---

  async function loadAndRenderMySummary() {
    const container = document.getElementById('summary-container');
    container.innerHTML = `<div class="empty-state"><p>Carregando seus palpites...</p></div>`;
    try {
      const data = await DB.getMyGroupSummary(state.session.groupId, state.session.memberId);
      renderMySummary(data);
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><h3>Erro ao carregar</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  function renderMySummary(data) {
    const container = document.getElementById('summary-container');
    let html = '';

    if (data.relationship && data.relationship.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">Relacionamento</h3><div class="summary-list">`;
      for (const r of data.relationship) {
        const secLabel = DB.RELATIONSHIP_SECTIONS[r.section]?.label || r.section;
        const ans = r.skipped ? 'Pulado' : DB.getChoiceLabel('relationship', r.choice, r.section);
        html += `
          <div class="summary-row">
            <div>
              <div class="summary-q">${escapeHtml(r.name)}</div>
              <div class="summary-sub">${escapeHtml(secLabel)}</div>
            </div>
            <span class="summary-answer ${r.skipped ? 'is-skipped' : ''}">${escapeHtml(ans)}</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (data.pregnancy && data.pregnancy.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">Grávidas</h3><div class="summary-list">`;
      for (const r of data.pregnancy) {
        const ans = r.skipped ? 'Pulado' : DB.getChoiceLabel('pregnancy', r.choice);
        html += `
          <div class="summary-row">
            <div class="summary-q">${escapeHtml(r.name)}</div>
            <span class="summary-answer ${r.skipped ? 'is-skipped' : ''}">${escapeHtml(ans)}</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (data.world && data.world.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">Brasil & Mundo</h3><div class="summary-list">`;
      for (const r of data.world) {
        const ans = r.skipped ? 'Pulado' : r.choice;
        html += `
          <div class="summary-row">
            <div>
              <div class="summary-q">${escapeHtml(r.title)}</div>
              <div class="summary-sub">${escapeHtml(r.tag || 'Geral')}</div>
            </div>
            <span class="summary-answer ${r.skipped ? 'is-skipped' : ''}">${escapeHtml(ans)}</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (data.custom_votes && data.custom_votes.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">Seus votos em Personalizadas</h3><div class="summary-list">`;
      for (const r of data.custom_votes) {
        const ans = r.skipped ? 'Pulado / Em branco' : DB.getChoiceLabel('custom', r.choice);
        html += `
          <div class="summary-row">
            <div class="summary-q">“${escapeHtml(r.text)}”</div>
            <span class="summary-answer ${r.skipped ? 'is-skipped' : ''}">${escapeHtml(ans)}</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (data.my_custom_predictions && data.my_custom_predictions.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">Previsões personalizadas que você escreveu</h3><div class="summary-list">`;
      for (const c of data.my_custom_predictions) {
        html += `
          <div class="summary-row">
            <div class="summary-q">“${escapeHtml(c.text)}”</div>
            <span class="summary-answer">Enviada por você</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (!html) {
      html = `
        <div class="empty-state">
          <h3>Você ainda não registrou palpites neste grupo</h3>
          <p>Participe do Modo Live com a galera e todas as suas escolhas vão aparecer salvas aqui!</p>
        </div>
      `;
    }

    container.innerHTML = html;
  }

  // --- Event Binding ---

  async function lookupByCode(rawCode) {
    const code = String(rawCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) {
      showToast('Digite o código do grupo.', 'error');
      return;
    }
    const btn = document.getElementById('lookup-submit-btn');
    btn.disabled = true;
    try {
      const found = await DB.lookupGroup(code);
      state.foundGroup = found;
      renderEntryScreen();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function bindEvents() {
    // Entry mode tabs
    document.querySelectorAll('[data-entry-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.entryMode = btn.dataset.entryMode;
        renderEntryScreen();
      });
    });

    // Resume saved session (1-tap reconnect)
    document.getElementById('resume-session-btn').addEventListener('click', async () => {
      const saved = loadSavedSession();
      if (!saved) return;
      try {
        const res = await DB.joinGroup(saved.groupCode, { existingMemberId: saved.memberId });
        enterGroupSession(res.group, res.member);
        showToast(`Bem-vindo(a) de volta, ${res.member.name}!`, 'success');
      } catch (err) {
        localStorage.removeItem(STORAGE_SESSION_KEY);
        renderEntryScreen();
        showToast(err.message || 'Sala não encontrada.', 'error');
      }
    });

    // Lookup group by code
    document.getElementById('lookup-group-form').addEventListener('submit', (e) => {
      e.preventDefault();
      lookupByCode(document.getElementById('group-code-input').value);
    });

    document.getElementById('change-code-btn').addEventListener('click', () => {
      state.foundGroup = null;
      renderEntryScreen();
      document.getElementById('group-code-input').focus();
    });

    // Pick existing member name (reconnect)
    document.getElementById('existing-members-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pick-member-id]');
      if (!btn || !state.foundGroup) return;
      const memberId = Number(btn.dataset.pickMemberId);
      btn.disabled = true;
      try {
        const res = await DB.joinGroup(state.foundGroup.group.code, { existingMemberId: memberId });
        enterGroupSession(res.group, res.member);
        showToast(`Você voltou como ${res.member.name}!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });

    // Join as new member
    document.getElementById('join-new-member-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.foundGroup) return;
      const input = document.getElementById('join-member-name-input');
      const btn = document.getElementById('join-submit-btn');
      const name = input.value.trim();
      if (name.length < 2) {
        showToast('Digite seu nome (pelo menos 2 letras).', 'error');
        input.focus();
        return;
      }
      btn.disabled = true;
      try {
        const res = await DB.joinGroup(state.foundGroup.group.code, { memberName: name });
        input.value = '';
        enterGroupSession(res.group, res.member);
        showToast(
          res.is_returning
            ? `Bem-vindo(a) de volta, ${res.member.name}!`
            : `Você entrou no grupo ${res.group.name}!`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    // Create new group (becomes Host)
    document.getElementById('create-group-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const gInput = document.getElementById('create-group-name-input');
      const hInput = document.getElementById('create-host-name-input');
      const btn = document.getElementById('create-group-submit-btn');
      const gName = gInput.value.trim();
      const hName = hInput.value.trim();
      if (gName.length < 2 || hName.length < 2) {
        showToast('Preencha o nome do grupo e o seu nome.', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const res = await DB.createGroup(gName, hName);
        gInput.value = '';
        hInput.value = '';
        enterGroupSession(res.group, res.member);
        showToast(`Grupo criado! Código: ${res.group.code}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    // Topbar actions
    document.getElementById('topbar-code-btn').addEventListener('click', () => {
      if (!state.session) return;
      copyText(state.session.groupCode, `Código ${state.session.groupCode} copiado!`);
    });

    document.getElementById('leave-group-btn').addEventListener('click', () => {
      leaveGroupSession();
    });

    // View tabs (Desktop + Mobile bottom nav)
    const switchView = (view) => {
      state.activeView = view;
      renderActiveView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    document.getElementById('desktop-group-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-tab');
      if (btn) switchView(btn.dataset.view);
    });

    document.getElementById('bottom-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.bottom-tab');
      if (btn) switchView(btn.dataset.view);
    });

    // Delegated clicks inside Live Stage
    const stageEl = document.getElementById('live-stage-container');

    stageEl.addEventListener('change', (e) => {
      if (e.target.id === 'cfg-rel') state.hostConfig.includeRelationship = e.target.checked;
      if (e.target.id === 'cfg-preg') state.hostConfig.includePregnancy = e.target.checked;
      if (e.target.id === 'cfg-world') {
        state.hostConfig.includeWorld = e.target.checked;
        if (state.liveData) renderLiveStage(state.liveData, true);
      }
      if (e.target.id === 'cfg-custom') state.hostConfig.includeCustom = e.target.checked;
    });

    stageEl.addEventListener('input', (e) => {
      if (e.target.id === 'live-custom-textarea') {
        const counter = document.getElementById('live-custom-char');
        if (counter) counter.textContent = `${e.target.value.length} / 280`;
      }
    });

    stageEl.addEventListener('submit', async (e) => {
      // Open-text live vote
      if (e.target.id === 'live-open-vote-form') {
        e.preventDefault();
        const itemId = Number(e.target.dataset.itemId);
        const input = e.target.querySelector('input[name="answer"]');
        const answer = input.value.trim();
        if (!answer) {
          showToast('Digite seu palpite ou clique em Pular.', 'error');
          input.focus();
          return;
        }
        try {
          await DB.submitLiveVote(state.session.groupId, state.session.memberId, 'world', itemId, {
            choice: answer,
            skipped: false,
          });
          showToast('Palpite secreto salvo!', 'success');
          await pollOnce(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }

      // Custom prediction submission during custom_submit phase
      if (e.target.id === 'live-custom-submit-form') {
        e.preventDefault();
        const ta = document.getElementById('live-custom-textarea');
        const btn = document.getElementById('live-custom-send-btn');
        const text = ta.value.trim();
        if (text.length < 5) {
          showToast('Escreva uma previsão com pelo menos 5 caracteres.', 'error');
          ta.focus();
          return;
        }
        btn.disabled = true;
        try {
          await DB.submitGroupCustomPrediction(state.session.groupId, state.session.memberId, text);
          ta.value = '';
          const counter = document.getElementById('live-custom-char');
          if (counter) counter.textContent = '0 / 280';
          showToast('Previsão secreta enviada!', 'success');
          await pollOnce(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      }
    });

    stageEl.addEventListener('click', async (e) => {
      // Toggle world tag filter in Host Lobby
      const tagBtn = e.target.closest('[data-toggle-tag]');
      if (tagBtn) {
        const tag = tagBtn.dataset.toggleTag;
        const cur = new Set(state.hostConfig.selectedTags || []);
        if (cur.has(tag)) cur.delete(tag);
        else cur.add(tag);
        state.hostConfig.selectedTags = [...cur];
        tagBtn.classList.toggle('selected', cur.has(tag));
        return;
      }

      // Host Live Control Actions
      const hostBtn = e.target.closest('[data-host-action]');
      if (hostBtn) {
        const action = hostBtn.dataset.hostAction;
        hostBtn.disabled = true;
        try {
          await DB.hostLiveAction(state.session.groupId, state.session.memberId, action);
          await pollOnce(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          hostBtn.disabled = false;
        }
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.action;

      if (action === 'copy-code') {
        copyText(state.session.groupCode, `Código ${state.session.groupCode} copiado!`);
      }

      if (action === 'copy-link') {
        copyText(getInviteUrl(state.session.groupCode), 'Link de convite copiado!');
      }

      if (action === 'open-summary') {
        switchView('summary');
      }

      if (action === 'host-start-live') {
        const cfg = state.hostConfig;
        if (
          !cfg.includeRelationship &&
          !cfg.includePregnancy &&
          !cfg.includeWorld &&
          !cfg.includeCustom
        ) {
          showToast('Marque pelo menos uma categoria para iniciar.', 'error');
          return;
        }
        if (cfg.includeWorld && Array.isArray(cfg.selectedTags) && cfg.selectedTags.length === 0) {
          showToast('Selecione pelo menos um assunto de Brasil e Mundo (ou desmarque a categoria).', 'error');
          return;
        }
        actionBtn.disabled = true;
        try {
          await DB.hostStartLive(state.session.groupId, state.session.memberId, {
            includeRelationship: cfg.includeRelationship,
            includePregnancy: cfg.includePregnancy,
            includeWorld: cfg.includeWorld,
            worldTags: cfg.includeWorld ? cfg.selectedTags : null,
            includeCustom: cfg.includeCustom,
          });
          await pollOnce(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          actionBtn.disabled = false;
        }
      }

      if (action === 'live-vote') {
        const itemType = actionBtn.dataset.itemType;
        const itemId = Number(actionBtn.dataset.itemId);
        const choice = actionBtn.dataset.choice;
        try {
          await DB.submitLiveVote(state.session.groupId, state.session.memberId, itemType, itemId, {
            choice,
            skipped: false,
          });
          await pollOnce(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }

      if (action === 'live-skip') {
        const itemType = actionBtn.dataset.itemType;
        const itemId = Number(actionBtn.dataset.itemId);
        try {
          await DB.submitLiveVote(state.session.groupId, state.session.memberId, itemType, itemId, {
            choice: '',
            skipped: true,
          });
          await pollOnce(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });
  }

  // --- Init ---

  function init() {
    bindEvents();
    renderShell();
    renderEntryScreen();

    // Se abriu por link de convite (?grupo=CODIGO), já busca o grupo automaticamente!
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('grupo') || params.get('code');
    if (inviteCode) {
      const codeInput = document.getElementById('group-code-input');
      if (codeInput) codeInput.value = inviteCode.toUpperCase();
      lookupByCode(inviteCode);
    }
  }

  init();
})();
