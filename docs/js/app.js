(() => {
  'use strict';

  const STORAGE_SESSION_KEY = 'previsoes_live_session_v1';
  const POLL_INTERVAL_MS = 1800;
  const SECTION_ORDER = ['solteiros', 'namorando', 'noivos', 'casados'];

  const DB = window.PrevisoesDB;

  const state = {
    entryMode: 'join',
    foundGroup: null,
    session: null, // { groupId, groupCode, groupName, memberId, memberName, isHost }
    activeView: 'live', // 'live' | 'board' | 'summary' | 'people'
    boardCategory: 'relationship', // 'relationship' | 'pregnancy' | 'world' | 'custom'
    boardWorldTag: 'all',
    boardData: null,
    hostPeopleData: null,
    liveData: null,
    lastStageKey: '',
    pollTimer: null,
    pollInFlight: false,
    hostConfig: {
      includeRelationship: true,
      includePregnancy: true,
      includeWorld: true,
      selectedTags: null,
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

  function formatBrDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      return '';
    }
  }

  function toDateInputValue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function endOfDayIso(dateStr) {
    if (!dateStr) return null;
    const [y, m, day] = String(dateStr).split('-').map(Number);
    if (!y || !m || !day) return null;
    const dt = new Date(y, m - 1, day, 23, 59, 59, 999);
    return dt.toISOString();
  }

  // Crisp uniform SVG icon set (zero emojis!)
  const ICONS = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="3"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    crown: '<path d="M3 18h18l-2-11-4.5 4.5L12 5 9.5 11.5 5 7 3 18Z"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/>',
    sparkle: '<path d="M12 3l1.9 4.7L19 9.5l-4.2 3 1.4 5L12 14.8 7.8 17.5l1.4-5L5 9.5l5.1-1.8L12 3Z"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    arrowRight: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
    skipForward: '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>',
    rotateCcw: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    thumbsUp: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14Z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
    thumbsDown: '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10Z"/><path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  };

  function ico(name, extraClass = '') {
    const body = ICONS[name] || '';
    return `<svg class="ico${extraClass ? ` ${extraClass}` : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  function buildDeadlineBannerHtml(voteDeadline, deadlinePassed) {
    if (!voteDeadline) return '';
    const dateLabel = formatBrDate(voteDeadline);
    if (deadlinePassed) {
      return `<span class="status-pill is-closed">${ico('lock', 'ico-sm')} Travado (${escapeHtml(dateLabel)})</span>`;
    }
    return `<span class="status-pill is-deadline">${ico('calendar', 'ico-sm')} Até ${escapeHtml(dateLabel)}</span>`;
  }

  function buildHostDeadlineCardHtml(voteDeadline, deadlinePassed, formId) {
    const val = toDateInputValue(voteDeadline);
    const statusText = voteDeadline
      ? deadlinePassed
        ? `Travado desde ${formatBrDate(voteDeadline)}`
        : `Alterável até ${formatBrDate(voteDeadline)}`
      : 'Sem prazo';
    return `
      <div class="live-card">
        <div class="live-card-head" style="margin-bottom: 10px;">
          <h2>${ico('calendar')} Prazo de edição</h2>
          <span class="status-pill ${deadlinePassed ? 'is-closed' : 'is-deadline'}" style="padding: 4px 10px;">
            ${escapeHtml(statusText)}
          </span>
        </div>
        <form class="deadline-form-row" data-deadline-form id="${formId}">
          <input type="date" class="input" name="deadline_date" value="${escapeHtml(val)}" aria-label="Data limite" />
          <button type="submit" class="btn btn-dark btn-sm" aria-label="Salvar prazo">
            ${ico('check', 'ico-sm')}
            Salvar
          </button>
          ${
            voteDeadline
              ? `<button type="button" class="icon-btn" data-clear-deadline aria-label="Remover prazo" title="Remover prazo">
                  ${ico('x', 'ico-sm')}
                </button>`
              : ''
          }
        </form>
      </div>
    `;
  }

  function buildVisibilityBannerHtml(anonymousVotes) {
    if (anonymousVotes) {
      return `<span class="status-pill is-anon">${ico('lock', 'ico-sm')} Anônimo</span>`;
    }
    return `<span class="status-pill is-open">${ico('eye', 'ico-sm')} Votos abertos</span>`;
  }

  function buildHostAnonymousCardHtml(anonymousVotes) {
    const isAnon = Boolean(anonymousVotes);
    return `
      <div class="live-card">
        <div class="mode-toggle-row">
          <div class="mode-toggle-copy">
            <h2>${ico(isAnon ? 'lock' : 'eye')} Respostas anônimas</h2>
            <p class="mode-toggle-desc">
              ${isAnon ? 'Mostra só quantidades' : 'Mostra quem votou'}
            </p>
          </div>
          <button
            type="button"
            class="switch-btn"
            role="switch"
            aria-checked="${isAnon ? 'true' : 'false'}"
            aria-label="Alternar respostas anônimas"
            data-toggle-anonymous
          >
            <span class="switch-knob"></span>
          </button>
        </div>
      </div>
    `;
  }

  function formatVotesWord(count) {
    return count === 1 ? '1 voto' : `${count} votos`;
  }

  function formatCustomCountText(choice, count) {
    if (choice === 'agree') {
      return count === 1 ? '1 concorda' : `${count} concordam`;
    }
    if (choice === 'disagree') {
      return count === 1 ? '1 discorda' : `${count} discordam`;
    }
    return `${DB.getChoiceLabel('custom', choice)}: ${formatVotesWord(count)}`;
  }

  function getOptionBarClass(itemType, choiceVal) {
    if (itemType === 'relationship') {
      if (['vai_namorar', 'vai_noivar', 'vai_casar', 'vai_ficar_junto'].includes(choiceVal)) {
        return 'is-positive';
      }
      if (['vai_terminar', 'vai_divorciar'].includes(choiceVal)) return 'is-negative';
    }
    if (itemType === 'custom') {
      if (choiceVal === 'agree') return 'is-positive';
      if (choiceVal === 'disagree') return 'is-negative';
    }
    return '';
  }

  function buildNormalizedRows(itemType, item, results) {
    const breakdown = Array.isArray(results?.breakdown) ? results.breakdown : [];
    const byKey = new Map();
    breakdown.forEach((b) => {
      const k = String(b.choice || '').trim().toLowerCase();
      if (k) byKey.set(k, b);
    });

    let fixedOpts = null;
    if (itemType === 'relationship') {
      fixedOpts = (DB.RELATIONSHIP_SECTIONS[item.section]?.options || []).map((o) => ({
        value: o.value,
        label: o.label,
      }));
    } else if (itemType === 'pregnancy') {
      fixedOpts = DB.PREGNANCY_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
    } else if (itemType === 'world' && item.response_type === 'options') {
      fixedOpts = (Array.isArray(item.options) ? item.options : []).map((opt) => ({
        value: opt,
        label: opt,
      }));
    } else if (itemType === 'custom') {
      fixedOpts = [
        { value: 'agree', label: 'Concordo' },
        { value: 'disagree', label: 'Discordo' },
      ];
    }

    if (fixedOpts) {
      const usedKeys = new Set();
      const rows = fixedOpts.map((opt) => {
        const key = String(opt.value).trim().toLowerCase();
        usedKeys.add(key);
        const match = byKey.get(key);
        return {
          value: opt.value,
          label: opt.label,
          count: Number(match?.count || 0),
          voters: Array.isArray(match?.voters) ? match.voters : [],
        };
      });
      breakdown.forEach((b) => {
        const key = String(b.choice || '').trim().toLowerCase();
        if (key && !usedKeys.has(key)) {
          rows.push({
            value: b.choice,
            label: DB.getChoiceLabel(itemType, b.choice, item.section),
            count: Number(b.count || 0),
            voters: Array.isArray(b.voters) ? b.voters : [],
          });
        }
      });
      return rows;
    }

    return breakdown.map((b) => ({
      value: b.choice,
      label: b.choice,
      count: Number(b.count || 0),
      voters: Array.isArray(b.voters) ? b.voters : [],
    }));
  }

  function buildRevealResultsHtml(item, results, anonymousVotes, myVote) {
    const safeRes = results || { total_votes: 0, skipped_count: 0, breakdown: [] };
    const totalVotes = Number(safeRes.total_votes || 0);
    const skippedCount = Number(safeRes.skipped_count || 0);
    const skippedVoters = Array.isArray(safeRes.skipped_voters) ? safeRes.skipped_voters : [];
    const myChoiceKey =
      myVote && !myVote.skipped && myVote.choice ? String(myVote.choice).trim().toLowerCase() : '';

    const rows = buildNormalizedRows(item.type, item, safeRes);
    const isOpenText = item.type === 'world' && item.response_type === 'open';

    let rowsHtml = '';
    if (isOpenText && rows.length === 0) {
      rowsHtml = `<div class="reveal-empty-note">Sem votos nesta rodada</div>`;
    } else {
      rowsHtml = rows
        .map((r) => {
          const pct = totalVotes > 0 ? Math.round((r.count / totalVotes) * 100) : 0;
          const isMine = myChoiceKey && String(r.value).trim().toLowerCase() === myChoiceKey;
          const barCls = getOptionBarClass(item.type, r.value);
          const countLabel =
            item.type === 'custom'
              ? formatCustomCountText(r.value, r.count)
              : `${formatVotesWord(r.count)}${totalVotes > 0 ? ` · ${pct}%` : ''}`;
          const mainLabel = item.type === 'custom' ? escapeHtml(countLabel) : escapeHtml(r.label);
          const rightBadge =
            item.type === 'custom'
              ? totalVotes > 0
                ? `${pct}%`
                : '0%'
              : escapeHtml(countLabel);

          const votersHtml =
            !anonymousVotes && r.voters.length > 0
              ? `<div class="reveal-voters-row">
                  ${r.voters
                    .map((v) => `<span class="result-voter-chip">${escapeHtml(v)}</span>`)
                    .join('')}
                </div>`
              : '';

          return `
            <div class="reveal-option-row ${isMine ? 'is-mine' : ''}">
              <div class="reveal-option-top">
                <span class="reveal-option-label">
                  ${mainLabel}
                  ${isMine ? '<span class="reveal-mine-tag">Você</span>' : ''}
                </span>
                <span class="reveal-option-count">${rightBadge}</span>
              </div>
              <div class="reveal-bar-track">
                <div class="reveal-bar-fill ${barCls}" style="width: ${pct}%"></div>
              </div>
              ${votersHtml}
            </div>
          `;
        })
        .join('');
    }

    const skippedHtml =
      skippedCount > 0
        ? `<div class="reveal-skipped-note">${
            !anonymousVotes && skippedVoters.length > 0
              ? `Pularam (${skippedCount}): ${escapeHtml(skippedVoters.join(', '))}`
              : `Pularam: ${skippedCount}`
          }</div>`
        : '';

    return `
      <div class="reveal-results-panel">
        <div class="reveal-header">
          <span class="reveal-title">Resultado</span>
          <span class="reveal-mode-pill ${anonymousVotes ? 'is-anon' : 'is-open'}">
            ${ico(anonymousVotes ? 'lock' : 'eye', 'ico-sm')}
            ${anonymousVotes ? 'Anônimo' : 'Aberto'}
          </span>
        </div>
        ${rowsHtml}
        ${skippedHtml}
      </div>
    `;
  }

  function buildBoardResultsHtml(itemType, item, results, anonymousVotes) {
    if (!results) return '';
    const totalVotes = Number(results.total_votes || 0);
    const skippedCount = Number(results.skipped_count || 0);
    if (totalVotes === 0 && skippedCount === 0) return '';

    const skippedVoters = Array.isArray(results.skipped_voters) ? results.skipped_voters : [];
    const rows = buildNormalizedRows(itemType, item, results);
    const visibleRows =
      itemType === 'world' && item.response_type === 'open'
        ? rows
        : rows.filter((r) => r.count > 0 || itemType === 'custom');

    const rowsHtml = visibleRows
      .map((r) => {
        const votersHtml =
          !anonymousVotes && r.voters.length > 0
            ? `<div class="board-result-voters">
                ${r.voters.map((v) => `<span class="board-voter-chip">${escapeHtml(v)}</span>`).join('')}
              </div>`
            : '';

        if (itemType === 'custom') {
          return `
            <div class="board-result-row">
              <div class="board-result-top">
                <span class="board-result-label">${escapeHtml(formatCustomCountText(r.value, r.count))}</span>
              </div>
              ${votersHtml}
            </div>
          `;
        }

        return `
          <div class="board-result-row">
            <div class="board-result-top">
              <span class="board-result-label">${escapeHtml(r.label)}</span>
              <span class="board-result-count">${escapeHtml(formatVotesWord(r.count))}</span>
            </div>
            ${votersHtml}
          </div>
        `;
      })
      .join('');

    const skippedHtml =
      skippedCount > 0
        ? `<div class="reveal-skipped-note" style="text-align: left; padding-top: 0;">${
            !anonymousVotes && skippedVoters.length > 0
              ? `Pularam (${skippedCount}): ${escapeHtml(skippedVoters.join(', '))}`
              : `Pularam: ${skippedCount}`
          }</div>`
        : '';

    return `
      <div class="board-results-box">
        <div class="board-results-head">
          <span>${ico(anonymousVotes ? 'lock' : 'eye', 'ico-sm')} ${anonymousVotes ? 'Placar' : 'Votos'}</span>
          <span>${escapeHtml(formatVotesWord(totalVotes))}</span>
        </div>
        ${rowsHtml}
        ${skippedHtml}
      </div>
    `;
  }

  function parseBulkNames(raw) {
    return String(raw || '')
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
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
      lobby: 'Lobby',
      voting: 'Ao vivo',
      custom_submit: 'Personalizadas',
      custom_vote: 'Votando',
      finished: 'Encerrado',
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
    state.boardData = null;
    state.hostPeopleData = null;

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
    state.boardData = null;
    state.hostPeopleData = null;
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

    // Host-only "Pessoas" tab visibility
    document.getElementById('desktop-tab-people')?.classList.toggle('hidden', !state.session.isHost);
    document.getElementById('bottom-tab-people')?.classList.toggle('hidden', !state.session.isHost);
    if (!state.session.isHost && state.activeView === 'people') {
      state.activeView = 'live';
    }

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
    ['live', 'board', 'summary', 'people'].forEach((v) => {
      document.getElementById(`panel-${v}`)?.classList.toggle('hidden', state.activeView !== v);
    });

    if (state.activeView === 'live') {
      if (state.liveData) renderLiveStage(state.liveData, true);
      else pollOnce(true);
    } else if (state.activeView === 'board') {
      loadAndRenderBoard();
    } else if (state.activeView === 'summary') {
      loadAndRenderMySummary();
    } else if (state.activeView === 'people' && state.session?.isHost) {
      loadAndRenderHostPeople();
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
        newLabel.textContent = 'Ou entre com novo nome';
        listEl.innerHTML = members
          .map(
            (m) => `
          <button type="button" class="member-pick-btn" data-pick-member-id="${m.id}">
            <span>${escapeHtml(m.name)}</span>
            ${m.is_host ? `<span class="host-crown" title="Host">${ico('crown', 'ico-sm')}</span>` : ''}
          </button>`
          )
          .join('');
      } else {
        wrap.classList.add('hidden');
        newLabel.textContent = 'Seu nome';
      }
    }
  }

  // --- Live Stage Rendering ---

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
      s.is_revealed ? 'rev1' : 'rev0',
      item ? `${item.type}:${item.id}` : 'none',
      mv ? `${mv.skipped ? 'skip' : mv.choice}` : 'unvoted',
      (data.my_custom_predictions || []).length,
      data.catalog?.relationship ?? 0,
      data.catalog?.pregnancy ?? 0,
      data.group?.vote_deadline || '',
      data.group?.deadline_passed ? '1' : '0',
      data.group?.anonymous_votes ? 'anon1' : 'anon0',
      s.is_revealed && data.current_results ? JSON.stringify(data.current_results) : '',
    ].join('|');
  }

  function renderPresenceChipsHtml(members, showAnswered) {
    return members
      .map((m) => {
        const answeredCls = showAnswered && m.has_answered ? 'is-answered' : '';
        const icon = showAnswered
          ? m.has_answered
            ? ico('check', 'ico-sm')
            : '<span class="status-dot' + (m.is_online ? ' online' : '') + '"></span>'
          : '<span class="status-dot' + (m.is_online ? ' online' : '') + '"></span>';
        return `
          <span class="presence-chip ${answeredCls}">
            ${icon}
            <span>${escapeHtml(m.name)}</span>
            ${m.is_host ? `<span class="host-crown" title="Host">${ico('crown', 'ico-sm')}</span>` : ''}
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
      if (countEl) countEl.textContent = String(members.length);
      return;
    }

    if (phase === 'custom_submit') {
      const countEl = document.getElementById('custom-submitted-count');
      const n = data.custom_submitted_count || 0;
      if (countEl) countEl.textContent = `${n} enviada${n === 1 ? '' : 's'}`;
      const hostStatus = document.getElementById('host-deck-status');
      if (hostStatus) hostStatus.textContent = `${n} enviada${n === 1 ? '' : 's'}`;
      return;
    }

    if ((phase === 'voting' || phase === 'custom_vote') && !data.session.is_revealed) {
      const answered = data.answered_count || 0;
      const total = members.length;
      const allDone = total > 0 && answered >= total;

      const countEl = document.getElementById('voting-answered-count');
      if (countEl) countEl.textContent = `${answered}/${total}`;

      const chipsEl = document.getElementById('voting-presence-chips');
      if (chipsEl) chipsEl.innerHTML = renderPresenceChipsHtml(members, true);

      const hostStatus = document.getElementById('host-deck-status');
      if (hostStatus) {
        hostStatus.textContent = allDone ? 'Todos votaram' : `${answered}/${total}`;
      }

      const nextBtn = document.getElementById('host-next-btn');
      if (nextBtn) nextBtn.classList.toggle('all-done', allDone);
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

    if (phase === 'lobby') container.innerHTML = buildLobbyHtml(data);
    else if (phase === 'voting') container.innerHTML = buildVotingHtml(data);
    else if (phase === 'custom_submit') container.innerHTML = buildCustomSubmitHtml(data);
    else if (phase === 'custom_vote') container.innerHTML = buildCustomVoteHtml(data);
    else container.innerHTML = buildFinishedHtml(data);
  }

  function buildLobbyHtml(data) {
    const { group, member, members, catalog } = data;
    const allTags = catalog?.world_tags || [];
    if (state.hostConfig.selectedTags === null && allTags.length > 0) {
      state.hostConfig.selectedTags = [...allTags];
    }

    const noGroupPeople = catalog.relationship === 0 && catalog.pregnancy === 0;

    const hostSection = member.is_host
      ? `
        <div class="live-card">
          <div class="live-card-head">
            <h2>${ico('play')} Iniciar Live</h2>
            <button type="button" class="btn btn-secondary btn-sm" data-action="open-host-people">
              ${ico('sliders', 'ico-sm')}
              ${noGroupPeople ? 'Cadastrar nomes' : 'Nomes'}
            </button>
          </div>

          <div class="config-list">
            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-rel" ${state.hostConfig.includeRelationship ? 'checked' : ''} />
                <span class="config-cat-ico cat-rel">${ico('heart')}</span>
                <strong>Relacionamento</strong>
              </div>
              <span class="config-count-pill">${catalog.relationship}</span>
            </label>

            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-preg" ${state.hostConfig.includePregnancy ? 'checked' : ''} />
                <span class="config-cat-ico cat-preg">${ico('star')}</span>
                <strong>Grávidas</strong>
              </div>
              <span class="config-count-pill">${catalog.pregnancy}</span>
            </label>

            <label class="config-item">
              <div class="config-item-left">
                <input type="checkbox" id="cfg-world" ${state.hostConfig.includeWorld ? 'checked' : ''} />
                <span class="config-cat-ico cat-world">${ico('globe')}</span>
                <strong>Brasil &amp; Mundo</strong>
              </div>
              <span class="config-count-pill">${catalog.world}</span>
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
                <span class="config-cat-ico cat-custom">${ico('sparkle')}</span>
                <strong>Personalizadas</strong>
              </div>
            </label>
          </div>

          <button type="button" class="btn btn-primary" style="width: 100%; min-height: 52px;" data-action="host-start-live">
            ${ico('play')}
            Iniciar Modo Live
          </button>
        </div>
      `
      : `
        <div class="waiting-note">
          ${ico('clock')}
          <span>Aguardando o Host iniciar...</span>
        </div>
      `;

    const guestStatusPills = !member.is_host
      ? `<div class="status-pills-row">
          ${buildVisibilityBannerHtml(group.anonymous_votes)}
          ${buildDeadlineBannerHtml(group.vote_deadline, group.deadline_passed)}
        </div>`
      : '';

    return `
      <div class="live-stack">
        <div class="code-hero-card">
          <div class="code-hero-label">Código da sala</div>
          <div class="code-hero-value">${escapeHtml(group.code)}</div>
          <div class="code-hero-actions">
            <button type="button" class="btn btn-on-dark btn-sm" data-action="copy-code">
              ${ico('copy', 'ico-sm')}
              Código
            </button>
            <button type="button" class="btn btn-on-dark btn-sm" data-action="copy-link">
              ${ico('link', 'ico-sm')}
              Link
            </button>
          </div>
        </div>

        <div class="live-card">
          <div class="presence-head">
            <h3>${ico('users')} Na sala</h3>
            <span class="presence-count" id="lobby-presence-count">${members.length}</span>
          </div>
          <div class="presence-chips" id="lobby-presence-chips">
            ${renderPresenceChipsHtml(members, false)}
          </div>
        </div>

        ${
          member.is_host
            ? `${buildHostAnonymousCardHtml(group.anonymous_votes)}
               ${buildHostDeadlineCardHtml(group.vote_deadline, group.deadline_passed, 'lobby-deadline-form')}`
            : guestStatusPills
        }

        ${hostSection}
      </div>
    `;
  }

  function buildVotingHtml(data) {
    const { group, session, current_item: item, current_results: results, my_vote: myVote, member, members, answered_count } = data;
    if (!item) {
      return `<div class="empty-state"><h3>Carregando...</h3></div>`;
    }

    const num = session.current_index + 1;
    const total = session.total_items;
    const pct = total > 0 ? Math.round((num / total) * 100) : 0;
    const allDone = members.length > 0 && answered_count >= members.length;
    const isRevealed = Boolean(session.is_revealed);
    const anonymousVotes = Boolean(group.anonymous_votes);

    const isSkipped = Boolean(myVote && myVote.skipped);
    const hasVoted = Boolean(myVote && !myVote.skipped && myVote.choice);
    const isLocked = hasVoted && Boolean(group.deadline_passed);
    const disAttr = isLocked ? 'disabled' : '';

    let badgeLabel = '';
    let badgeCls = '';
    let badgeIcon = 'star';
    let title = '';
    let controlsHtml = '';

    if (item.type === 'relationship') {
      const sec = DB.RELATIONSHIP_SECTIONS[item.section];
      badgeLabel = sec?.label || 'Relacionamento';
      badgeCls = 'cat-rel';
      badgeIcon = 'heart';
      title = item.name;
      controlsHtml = `
        <div class="choice-pair">
          ${(sec?.options || [])
            .map((opt) => {
              const isSel = hasVoted && myVote.choice === opt.value;
              const cls = isSel ? getChoiceSelectedClass('relationship', opt.value) : '';
              return `
                <button
                  type="button"
                  class="choice-btn ${cls}"
                  data-action="live-vote"
                  data-item-type="relationship"
                  data-item-id="${item.id}"
                  data-choice="${escapeHtml(opt.value)}"
                  ${disAttr}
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
      badgeCls = 'cat-preg';
      badgeIcon = 'star';
      title = item.name;
      controlsHtml = `
        <div class="choice-pair">
          ${DB.PREGNANCY_OPTIONS.map((opt) => {
            const isSel = hasVoted && myVote.choice === opt.value;
            const cls = isSel ? getChoiceSelectedClass('pregnancy', opt.value) : '';
            return `
              <button
                type="button"
                class="choice-btn ${cls}"
                data-action="live-vote"
                data-item-type="pregnancy"
                data-item-id="${item.id}"
                data-choice="${escapeHtml(opt.value)}"
                ${disAttr}
              >
                ${escapeHtml(opt.label)}
              </button>
            `;
          }).join('')}
        </div>
      `;
    } else if (item.type === 'world') {
      badgeLabel = item.tag || 'Mundo';
      badgeCls = 'cat-world';
      badgeIcon = 'globe';
      title = item.title;

      if (item.response_type === 'options') {
        const opts = Array.isArray(item.options) ? item.options : [];
        const pairClass = opts.length === 2 ? 'choice-pair' : 'choice-stack';
        controlsHtml = `
          <div class="${pairClass}">
            ${opts
              .map((opt) => {
                const isSel = hasVoted && myVote.choice === opt;
                return `
                  <button
                    type="button"
                    class="choice-btn ${isSel ? 'selected-coral' : ''}"
                    data-action="live-vote"
                    data-item-type="world"
                    data-item-id="${item.id}"
                    data-choice="${escapeHtml(opt)}"
                    ${disAttr}
                  >
                    ${escapeHtml(opt)}
                  </button>
                `;
              })
              .join('')}
          </div>
        `;
      } else {
        const curVal = hasVoted ? myVote.choice : '';
        controlsHtml = `
          <form class="world-open-form" id="live-open-vote-form" data-item-id="${item.id}">
            <input
              type="text"
              class="input"
              name="answer"
              maxlength="240"
              value="${escapeHtml(curVal)}"
              placeholder="${escapeHtml(item.placeholder || 'Seu palpite...')}"
              ${disAttr}
            />
            <button type="submit" class="btn btn-primary" ${disAttr}>
              ${isLocked ? `${ico('lock', 'ico-sm')} Travado` : `${ico('check', 'ico-sm')} ${hasVoted ? 'Atualizar' : 'Salvar'}`}
            </button>
          </form>
        `;
      }
    }

    const savedPill = isLocked
      ? `<span class="saved-pill is-locked">${ico('lock', 'ico-sm')} Travado</span>`
      : hasVoted
      ? `<span class="saved-pill">${ico('check', 'ico-sm')} Salvo</span>`
      : isSkipped
      ? `<span class="saved-pill is-skipped">${ico('skipForward', 'ico-sm')} Pulado</span>`
      : '';

    const nextLabel =
      num < total
        ? `Próxima ${ico('arrowRight', 'ico-sm')}`
        : session.include_custom
        ? `Personalizadas ${ico('arrowRight', 'ico-sm')}`
        : `Finalizar ${ico('check', 'ico-sm')}`;

    const hostAnonPillHtml = `
      <button type="button" class="host-anon-pill ${anonymousVotes ? '' : 'is-open'}" data-toggle-anonymous>
        ${ico(anonymousVotes ? 'lock' : 'eye', 'ico-sm')}
        ${anonymousVotes ? 'Anônimo' : 'Aberto'}
      </button>
    `;

    const hostDeck = member.is_host
      ? isRevealed
        ? `
          <div class="host-deck">
            <div class="host-deck-head">
              <span class="host-deck-label">${ico('crown', 'ico-sm')} Host</span>
              <span class="host-deck-status" id="host-deck-status">Resultado na tela</span>
            </div>
            <div class="host-deck-main-row">
              <button type="button" class="btn btn-on-dark btn-host-icon" data-host-action="unreveal" aria-label="Reabrir votação" title="Reabrir votação">
                ${ico('rotateCcw')}
              </button>
              <button type="button" id="host-next-btn" class="btn btn-host-next all-done" data-host-action="next">
                ${nextLabel}
              </button>
            </div>
            <div class="host-deck-secondary">
              ${hostAnonPillHtml}
              <button
                type="button"
                class="host-text-btn"
                data-host-action="prev"
                ${session.current_index === 0 ? 'disabled' : ''}
              >
                ${ico('arrowLeft', 'ico-sm')} Anterior
              </button>
              <button type="button" class="host-text-btn" data-host-action="finish">
                ${ico('flag', 'ico-sm')} Encerrar
              </button>
            </div>
          </div>
        `
        : `
          <div class="host-deck">
            <div class="host-deck-head">
              <span class="host-deck-label">${ico('crown', 'ico-sm')} Host</span>
              <span class="host-deck-status" id="host-deck-status">
                ${allDone ? 'Todos votaram' : `${answered_count}/${members.length}`}
              </span>
            </div>
            <div class="host-deck-main-row">
              <button
                type="button"
                class="btn btn-on-dark btn-host-icon"
                data-host-action="prev"
                aria-label="Voltar"
                title="Voltar"
                ${session.current_index === 0 ? 'disabled' : ''}
              >
                ${ico('arrowLeft')}
              </button>
              <button
                type="button"
                id="host-next-btn"
                class="btn btn-host-next ${allDone ? 'all-done' : ''}"
                data-host-action="reveal"
              >
                ${ico('eye', 'ico-sm')}
                Encerrar votação
              </button>
            </div>
            <div class="host-deck-secondary">
              ${hostAnonPillHtml}
              <button type="button" class="host-text-btn" data-host-action="next">
                ${ico('skipForward', 'ico-sm')} Pular
              </button>
              <button type="button" class="host-text-btn" data-host-action="goto_custom_submit">
                ${ico('sparkle', 'ico-sm')} Personalizadas
              </button>
              <button type="button" class="host-text-btn" data-host-action="finish">
                ${ico('flag', 'ico-sm')} Encerrar
              </button>
            </div>
          </div>
        `
      : isRevealed
      ? `<div class="waiting-note">${ico('clock')} <span>Aguardando próxima...</span></div>`
      : '';

    const cardBodyHtml = isRevealed
      ? buildRevealResultsHtml(item, results, anonymousVotes, myVote)
      : `
          ${controlsHtml}
          <div class="prompt-footer-row">
            ${
              !isLocked
                ? `<button
                    type="button"
                    class="skip-btn ${isSkipped ? 'is-skipped' : ''}"
                    data-action="live-skip"
                    data-item-type="${item.type}"
                    data-item-id="${item.id}"
                  >
                    ${ico('skipForward', 'ico-sm')}
                    ${isSkipped ? 'Pulado' : 'Pular'}
                  </button>`
                : '<span></span>'
            }
            ${savedPill}
          </div>
        `;

    const presenceCardHtml = !isRevealed
      ? `
        <div class="live-card">
          <div class="presence-head">
            <h3>${ico('users')} Sala</h3>
            <span class="presence-count" id="voting-answered-count">${answered_count}/${members.length}</span>
          </div>
          <div class="presence-chips" id="voting-presence-chips">
            ${renderPresenceChipsHtml(members, true)}
          </div>
        </div>
      `
      : '';

    return `
      <div class="live-stack">
        <div class="live-progress-bar-wrap">
          <div class="live-progress-meta">
            <span class="live-cat-pill ${badgeCls}">${ico(badgeIcon, 'ico-sm')} ${escapeHtml(badgeLabel)}</span>
            <span>${num}/${total}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>

        <article class="live-prompt-card">
          <h2 class="live-prompt-title">${escapeHtml(title)}</h2>
          ${cardBodyHtml}
        </article>

        ${presenceCardHtml}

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
            <span class="host-deck-label">${ico('crown', 'ico-sm')} Host</span>
            <span class="host-deck-status" id="host-deck-status">
              ${custom_submitted_count} enviada${custom_submitted_count === 1 ? '' : 's'}
            </span>
          </div>
          <button type="button" class="btn btn-host-next all-done" style="width: 100%;" data-host-action="start_custom_vote">
            Votar personalizadas ${ico('arrowRight', 'ico-sm')}
          </button>
          <div class="host-deck-secondary">
            <button type="button" class="host-text-btn" data-host-action="finish">
              ${ico('flag', 'ico-sm')} Encerrar Live
            </button>
          </div>
        </div>
      `
      : `
        <div class="waiting-note">
          ${ico('clock')}
          <span>Aguardando o Host iniciar a votação...</span>
        </div>
      `;

    return `
      <div class="live-stack">
        <div class="live-progress-meta">
          <span class="live-cat-pill anon-pill">${ico('sparkle', 'ico-sm')} Personalizadas</span>
          <span id="custom-submitted-count">
            ${custom_submitted_count} enviada${custom_submitted_count === 1 ? '' : 's'}
          </span>
        </div>

        <div class="live-card">
          <h2 style="margin-bottom: 10px;">${ico('sparkle')} Sua previsão</h2>
          <form id="live-custom-submit-form">
            <textarea
              id="live-custom-textarea"
              class="textarea"
              maxlength="280"
              placeholder="Escreva uma previsão (autor oculto)..."
              required
            ></textarea>
            <div class="composer-footer">
              <span class="char-count" id="live-custom-char">0/280</span>
              <button type="submit" class="btn btn-primary btn-sm" id="live-custom-send-btn">
                ${ico('send', 'ico-sm')}
                Enviar
              </button>
            </div>
          </form>
        </div>

        ${
          myList.length > 0
            ? `
          <div class="live-card">
            <div class="presence-head">
              <h3>${ico('bookmark')} Enviadas por você</h3>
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
    const { group, session, current_item: item, current_results: results, my_vote: myVote, member, members, answered_count } = data;
    if (!item) {
      return `<div class="empty-state"><h3>Carregando...</h3></div>`;
    }

    const num = session.custom_index + 1;
    const total = session.custom_total_vote;
    const pct = total > 0 ? Math.round((num / total) * 100) : 0;
    const allDone = members.length > 0 && answered_count >= members.length;
    const isRevealed = Boolean(session.is_revealed);
    const anonymousVotes = Boolean(group.anonymous_votes);

    const isSkipped = Boolean(myVote && myVote.skipped);
    const hasVoted = Boolean(myVote && !myVote.skipped && myVote.choice);
    const isLocked = hasVoted && Boolean(group.deadline_passed);
    const curChoice = hasVoted ? myVote.choice : null;
    const disAttr = isLocked ? 'disabled' : '';

    const savedPill = isLocked
      ? `<span class="saved-pill is-locked">${ico('lock', 'ico-sm')} Travado</span>`
      : hasVoted
      ? `<span class="saved-pill">${ico('check', 'ico-sm')} Salvo</span>`
      : isSkipped
      ? `<span class="saved-pill is-skipped">${ico('skipForward', 'ico-sm')} Pulado</span>`
      : '';

    const nextLabel =
      num < total
        ? `Próxima ${ico('arrowRight', 'ico-sm')}`
        : `Finalizar ${ico('check', 'ico-sm')}`;

    const hostAnonPillHtml = `
      <button type="button" class="host-anon-pill ${anonymousVotes ? '' : 'is-open'}" data-toggle-anonymous>
        ${ico(anonymousVotes ? 'lock' : 'eye', 'ico-sm')}
        ${anonymousVotes ? 'Anônimo' : 'Aberto'}
      </button>
    `;

    const hostDeck = member.is_host
      ? isRevealed
        ? `
          <div class="host-deck">
            <div class="host-deck-head">
              <span class="host-deck-label">${ico('crown', 'ico-sm')} Host</span>
              <span class="host-deck-status" id="host-deck-status">Resultado na tela</span>
            </div>
            <div class="host-deck-main-row">
              <button type="button" class="btn btn-on-dark btn-host-icon" data-host-action="unreveal" aria-label="Reabrir votação" title="Reabrir votação">
                ${ico('rotateCcw')}
              </button>
              <button type="button" id="host-next-btn" class="btn btn-host-next all-done" data-host-action="next">
                ${nextLabel}
              </button>
            </div>
            <div class="host-deck-secondary">
              ${hostAnonPillHtml}
              <button
                type="button"
                class="host-text-btn"
                data-host-action="prev"
                ${session.custom_index === 0 ? 'disabled' : ''}
              >
                ${ico('arrowLeft', 'ico-sm')} Anterior
              </button>
              <button type="button" class="host-text-btn" data-host-action="finish">
                ${ico('flag', 'ico-sm')} Encerrar
              </button>
            </div>
          </div>
        `
        : `
          <div class="host-deck">
            <div class="host-deck-head">
              <span class="host-deck-label">${ico('crown', 'ico-sm')} Host</span>
              <span class="host-deck-status" id="host-deck-status">
                ${allDone ? 'Todos votaram' : `${answered_count}/${members.length}`}
              </span>
            </div>
            <div class="host-deck-main-row">
              <button
                type="button"
                class="btn btn-on-dark btn-host-icon"
                data-host-action="prev"
                aria-label="Voltar"
                title="Voltar"
                ${session.custom_index === 0 ? 'disabled' : ''}
              >
                ${ico('arrowLeft')}
              </button>
              <button
                type="button"
                id="host-next-btn"
                class="btn btn-host-next ${allDone ? 'all-done' : ''}"
                data-host-action="reveal"
              >
                ${ico('eye', 'ico-sm')}
                Encerrar votação
              </button>
            </div>
            <div class="host-deck-secondary">
              ${hostAnonPillHtml}
              <button type="button" class="host-text-btn" data-host-action="next">
                ${ico('skipForward', 'ico-sm')} Pular
              </button>
              <button type="button" class="host-text-btn" data-host-action="finish">
                ${ico('flag', 'ico-sm')} Encerrar
              </button>
            </div>
          </div>
        `
      : isRevealed
      ? `<div class="waiting-note">${ico('clock')} <span>Aguardando próxima...</span></div>`
      : '';

    const cardBodyHtml = isRevealed
      ? buildRevealResultsHtml(item, results, anonymousVotes, myVote)
      : `
          <div class="choice-pair">
            <button
              type="button"
              class="choice-btn ${curChoice === 'agree' ? 'selected-positive' : ''}"
              data-action="live-vote"
              data-item-type="custom"
              data-item-id="${item.id}"
              data-choice="agree"
              ${disAttr}
            >
              ${ico('thumbsUp')}
              Concordo
            </button>
            <button
              type="button"
              class="choice-btn ${curChoice === 'disagree' ? 'selected-negative' : ''}"
              data-action="live-vote"
              data-item-type="custom"
              data-item-id="${item.id}"
              data-choice="disagree"
              ${disAttr}
            >
              ${ico('thumbsDown')}
              Discordo
            </button>
          </div>

          <div class="prompt-footer-row">
            ${
              !isLocked
                ? `<button
                    type="button"
                    class="skip-btn ${isSkipped ? 'is-skipped' : ''}"
                    data-action="live-skip"
                    data-item-type="custom"
                    data-item-id="${item.id}"
                  >
                    ${ico('skipForward', 'ico-sm')}
                    ${isSkipped ? 'Pulado' : 'Pular'}
                  </button>`
                : '<span></span>'
            }
            ${savedPill}
          </div>
        `;

    const presenceCardHtml = !isRevealed
      ? `
        <div class="live-card">
          <div class="presence-head">
            <h3>${ico('users')} Sala</h3>
            <span class="presence-count" id="voting-answered-count">${answered_count}/${members.length}</span>
          </div>
          <div class="presence-chips" id="voting-presence-chips">
            ${renderPresenceChipsHtml(members, true)}
          </div>
        </div>
      `
      : '';

    return `
      <div class="live-stack">
        <div class="live-progress-bar-wrap">
          <div class="live-progress-meta">
            <span class="live-cat-pill anon-pill">${ico('sparkle', 'ico-sm')} Personalizada</span>
            <span>${num}/${total}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>

        <article class="live-prompt-card">
          <h2 class="live-prompt-title">“${escapeHtml(item.text)}”</h2>
          ${
            item.created_after_live
              ? `<span class="post-live-date-badge">${ico('calendar', 'ico-sm')} ${escapeHtml(
                  formatBrDate(item.created_at)
                )}</span>`
              : ''
          }
          ${cardBodyHtml}
        </article>

        ${presenceCardHtml}

        ${hostDeck}
      </div>
    `;
  }

  function buildFinishedHtml(data) {
    const { group, member } = data;
    const isAnon = Boolean(group.anonymous_votes);
    return `
      <div class="live-stack">
        <div class="finished-card">
          <div class="finished-art" aria-hidden="true">
            <svg viewBox="0 0 96 96" fill="none">
              <path d="M52 8L60 21L75 18L72 33L86 42L74 53L79 68L64 70L58 84L45 76L32 84L28 69L13 66L19 52L8 40L21 31L19 16L34 20L43 8L52 8Z" fill="#FFD43B"/>
              <path d="M38 45C38 41.5 42.5 41.5 42.5 45" stroke="#1D1824" stroke-width="3" stroke-linecap="round"/>
              <path d="M54 45C54 41.5 58.5 41.5 58.5 45" stroke="#1D1824" stroke-width="3" stroke-linecap="round"/>
              <path d="M38 55C43 62 54 62 59 55" stroke="#1D1824" stroke-width="3.2" stroke-linecap="round"/>
            </svg>
          </div>
          <h2>Live encerrado!</h2>
          <p>${isAnon ? 'Placar anônimo disponível em Votar.' : 'Votos abertos na aba Votar.'}</p>
          <div class="finished-actions">
            <button type="button" class="btn btn-primary" data-action="open-board">
              ${ico('sparkle', 'ico-sm')}
              ${isAnon ? 'Votar & Placar' : 'Ver votos'}
            </button>
            <button type="button" class="btn btn-secondary" data-action="open-summary">
              ${ico('bookmark', 'ico-sm')}
              Meus palpites
            </button>
            ${
              member.is_host
                ? `<button type="button" class="btn btn-ghost" data-host-action="back_to_lobby">
                    ${ico('rotateCcw', 'ico-sm')}
                    Lobby
                  </button>`
                : ''
            }
          </div>
        </div>
        ${
          member.is_host
            ? buildHostAnonymousCardHtml(group.anonymous_votes)
            : `<div class="status-pills-row">${buildVisibilityBannerHtml(group.anonymous_votes)}</div>`
        }
      </div>
    `;
  }

  // --- PAINEL B: VOTAR FORA / DEPOIS DO LIVE ---

  async function loadAndRenderBoard() {
    const container = document.getElementById('board-container');
    container.innerHTML = `<div class="empty-state"><p>Carregando temas...</p></div>`;
    try {
      const data = await DB.getGroupVotingBoard(state.session.groupId, state.session.memberId);
      state.boardData = data;
      renderBoard();
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><h3>Erro ao carregar</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  function renderBoard() {
    const data = state.boardData;
    if (!data) return;

    const anonymousVotes = Boolean(data.anonymous_votes);
    const visBannerEl = document.getElementById('board-visibility-banner');
    if (visBannerEl) {
      visBannerEl.innerHTML = buildVisibilityBannerHtml(anonymousVotes);
    }

    const bannerEl = document.getElementById('board-deadline-banner');
    if (bannerEl) {
      bannerEl.innerHTML = buildDeadlineBannerHtml(data.vote_deadline, data.deadline_passed);
    }

    const deadlinePassed = Boolean(data.deadline_passed);

    const countPending = (arr) =>
      (arr || []).filter((i) => !(i.my_vote && !i.my_vote.skipped && i.my_vote.choice)).length;

    const tabMeta = {
      relationship: { icon: 'heart', label: 'Relacionamento', count: countPending(data.relationship) },
      pregnancy: { icon: 'star', label: 'Grávidas', count: countPending(data.pregnancy) },
      world: { icon: 'globe', label: 'Mundo', count: countPending(data.world) },
      custom: { icon: 'sparkle', label: 'Personalizadas', count: countPending(data.custom) },
    };

    document.querySelectorAll('#board-category-tabs .subfilter-btn').forEach((btn) => {
      const cat = btn.dataset.boardCat;
      btn.classList.toggle('active', cat === state.boardCategory);
      const m = tabMeta[cat];
      if (m) {
        btn.innerHTML = `${ico(m.icon, 'ico-sm')}<span>${m.label}</span>${
          m.count > 0 ? `<span class="subfilter-count">${m.count}</span>` : ''
        }`;
      }
    });

    const container = document.getElementById('board-container');

    if (state.boardCategory === 'relationship') {
      const items = data.relationship || [];
      if (items.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            ${ico('heart', 'ico-lg')}
            <h3>Sem nomes ainda</h3>
            <p>${state.session.isHost ? 'Adicione na aba Sala.' : 'Aguardando o Host cadastrar.'}</p>
          </div>`;
        return;
      }

      container.innerHTML = `<div class="board-stack">${items
        .map((p) => {
          const sec = DB.RELATIONSHIP_SECTIONS[p.section];
          const hasVoted = Boolean(p.my_vote && !p.my_vote.skipped && p.my_vote.choice);
          const isLocked = hasVoted && deadlinePassed;
          return `
            <article class="board-card">
              <div class="board-card-head">
                <h3 class="board-card-title">${escapeHtml(p.name)}</h3>
                <span class="live-cat-pill cat-rel">${escapeHtml(sec?.label || p.section)}</span>
              </div>
              ${
                isLocked
                  ? `<div class="locked-vote-banner">
                      <span>${escapeHtml(
                        DB.getChoiceLabel('relationship', p.my_vote.choice, p.section)
                      )}</span>
                      <span class="locked-tag">${ico('lock', 'ico-sm')} Travado</span>
                    </div>`
                  : `<div class="choice-pair">
                      ${(sec?.options || [])
                        .map((opt) => {
                          const isSel = hasVoted && p.my_vote.choice === opt.value;
                          const selCls = isSel ? getChoiceSelectedClass('relationship', opt.value) : '';
                          return `
                            <button
                              type="button"
                              class="choice-btn ${selCls}"
                              data-board-vote="relationship"
                              data-item-id="${p.id}"
                              data-choice="${escapeHtml(opt.value)}"
                            >
                              ${escapeHtml(opt.label)}
                            </button>`;
                        })
                        .join('')}
                    </div>`
              }
              ${buildBoardResultsHtml('relationship', p, p.results, anonymousVotes)}
            </article>
          `;
        })
        .join('')}</div>`;
      return;
    }

    if (state.boardCategory === 'pregnancy') {
      const items = data.pregnancy || [];
      if (items.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            ${ico('star', 'ico-lg')}
            <h3>Sem nomes ainda</h3>
            <p>${state.session.isHost ? 'Adicione na aba Sala.' : 'Aguardando o Host cadastrar.'}</p>
          </div>`;
        return;
      }

      container.innerHTML = `<div class="board-stack">${items
        .map((p) => {
          const hasVoted = Boolean(p.my_vote && !p.my_vote.skipped && p.my_vote.choice);
          const isLocked = hasVoted && deadlinePassed;
          return `
            <article class="board-card">
              <div class="board-card-head">
                <h3 class="board-card-title">${escapeHtml(p.name)}</h3>
              </div>
              ${
                isLocked
                  ? `<div class="locked-vote-banner">
                      <span>${escapeHtml(
                        DB.getChoiceLabel('pregnancy', p.my_vote.choice)
                      )}</span>
                      <span class="locked-tag">${ico('lock', 'ico-sm')} Travado</span>
                    </div>`
                  : `<div class="choice-pair">
                      ${DB.PREGNANCY_OPTIONS.map((opt) => {
                        const isSel = hasVoted && p.my_vote.choice === opt.value;
                        const selCls = isSel ? getChoiceSelectedClass('pregnancy', opt.value) : '';
                        return `
                          <button
                            type="button"
                            class="choice-btn ${selCls}"
                            data-board-vote="pregnancy"
                            data-item-id="${p.id}"
                            data-choice="${escapeHtml(opt.value)}"
                          >
                            ${escapeHtml(opt.label)}
                          </button>`;
                      }).join('')}
                    </div>`
              }
              ${buildBoardResultsHtml('pregnancy', p, p.results, anonymousVotes)}
            </article>
          `;
        })
        .join('')}</div>`;
      return;
    }

    if (state.boardCategory === 'world') {
      const allItems = data.world || [];
      const tags = [...new Set(allItems.map((i) => i.tag || 'Geral'))];
      const filtered =
        state.boardWorldTag === 'all'
          ? allItems
          : allItems.filter((i) => (i.tag || 'Geral') === state.boardWorldTag);

      let tagBar = '';
      if (tags.length > 1) {
        tagBar = `
          <div class="subfilter-bar" id="board-world-tags">
            <button type="button" class="subfilter-btn ${state.boardWorldTag === 'all' ? 'active' : ''}" data-board-world-tag="all">Todos</button>
            ${tags
              .map(
                (t) =>
                  `<button type="button" class="subfilter-btn ${
                    state.boardWorldTag === t ? 'active' : ''
                  }" data-board-world-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
              )
              .join('')}
          </div>
        `;
      }

      container.innerHTML =
        tagBar +
        `<div class="board-stack">${filtered
          .map((t) => {
            const hasVoted = Boolean(t.my_vote && !t.my_vote.skipped && t.my_vote.choice);
            const isLocked = hasVoted && deadlinePassed;
            let body = '';
            if (isLocked) {
              body = `<div class="locked-vote-banner">
                <span>${escapeHtml(t.my_vote.choice)}</span>
                <span class="locked-tag">${ico('lock', 'ico-sm')} Travado</span>
              </div>`;
            } else if (t.response_type === 'options') {
              const opts = Array.isArray(t.options) ? t.options : [];
              const cls = opts.length === 2 ? 'choice-pair' : 'choice-stack';
              body = `<div class="${cls}">
                ${opts
                  .map((opt) => {
                    const isSel = hasVoted && t.my_vote.choice === opt;
                    return `
                      <button
                        type="button"
                        class="choice-btn ${isSel ? 'selected-coral' : ''}"
                        data-board-vote="world"
                        data-item-id="${t.id}"
                        data-choice="${escapeHtml(opt)}"
                      >
                        ${escapeHtml(opt)}
                      </button>`;
                  })
                  .join('')}
              </div>`;
            } else {
              const curVal = hasVoted ? t.my_vote.choice : '';
              body = `
                <form class="world-open-form" data-board-open-id="${t.id}">
                  <input type="text" class="input" name="answer" maxlength="240" value="${escapeHtml(
                    curVal
                  )}" placeholder="${escapeHtml(t.placeholder || 'Seu palpite...')}" required />
                  <button type="submit" class="btn btn-primary btn-sm">
                    ${ico('check', 'ico-sm')}
                    ${hasVoted ? 'Atualizar' : 'Salvar'}
                  </button>
                </form>
              `;
            }

            return `
              <article class="board-card">
                <div class="board-card-meta">
                  <span class="live-cat-pill cat-world">${escapeHtml(t.tag || 'Geral')}</span>
                </div>
                <h3 class="board-card-title">${escapeHtml(t.title)}</h3>
                ${body}
                ${buildBoardResultsHtml('world', t, t.results, anonymousVotes)}
              </article>
            `;
          })
          .join('')}</div>`;
      return;
    }

    const customs = data.custom || [];

    const composerHtml = `
      <div class="live-card" style="margin-bottom: 14px;">
        <h2 style="margin-bottom: 10px;">${ico('sparkle')} Nova previsão</h2>
        <form id="board-custom-form">
          <textarea
            id="board-custom-textarea"
            class="textarea"
            maxlength="280"
            placeholder="${
              data.has_finished_live
                ? 'Nova previsão (exibe data de criação)...'
                : 'Escreva uma previsão (autor oculto)...'
            }"
            required
          ></textarea>
          <div class="composer-footer">
            <span class="char-count" id="board-custom-char">0/280</span>
            <button type="submit" class="btn btn-primary btn-sm" id="board-custom-submit">
              ${ico('send', 'ico-sm')}
              Publicar
            </button>
          </div>
        </form>
      </div>
    `;

    const listHtml =
      data.phase === 'custom_submit'
        ? `<div class="waiting-note">${ico('clock')} <span>Envio ativo na aba Live</span></div>`
        : customs.length === 0
        ? `<div class="empty-state">${ico('sparkle', 'ico-lg')}<h3>Nenhuma previsão ainda</h3></div>`
        : `<div class="board-stack">${customs
            .map((c) => {
              const hasVoted = Boolean(c.my_vote && !c.my_vote.skipped && c.my_vote.choice);
              const isLocked = hasVoted && deadlinePassed;
              const dateBadge = c.created_after_live
                ? `<span class="post-live-date-badge">${ico('calendar', 'ico-sm')} ${escapeHtml(
                    formatBrDate(c.created_at)
                  )}</span>`
                : '';
              return `
                <article class="board-card">
                  <div class="board-card-meta">
                    <span class="live-cat-pill anon-pill">${ico('sparkle', 'ico-sm')} Autor oculto</span>
                    ${dateBadge}
                  </div>
                  <h3 class="board-card-title">“${escapeHtml(c.text)}”</h3>
                  ${
                    isLocked
                      ? `<div class="locked-vote-banner">
                          <span>${escapeHtml(
                            DB.getChoiceLabel('custom', c.my_vote.choice)
                          )}</span>
                          <span class="locked-tag">${ico('lock', 'ico-sm')} Travado</span>
                        </div>`
                      : `<div class="choice-pair">
                          <button type="button" class="choice-btn ${
                            hasVoted && c.my_vote.choice === 'agree' ? 'selected-positive' : ''
                          }" data-board-vote="custom" data-item-id="${c.id}" data-choice="agree">
                            ${ico('thumbsUp')}
                            Concordo
                          </button>
                          <button type="button" class="choice-btn ${
                            hasVoted && c.my_vote.choice === 'disagree' ? 'selected-negative' : ''
                          }" data-board-vote="custom" data-item-id="${c.id}" data-choice="disagree">
                            ${ico('thumbsDown')}
                            Discordo
                          </button>
                        </div>`
                  }
                  ${buildBoardResultsHtml('custom', c, c.results, anonymousVotes)}
                </article>
              `;
            })
            .join('')}</div>`;

    container.innerHTML = composerHtml + listHtml;
  }

  // --- PAINEL C: MEUS PALPITES ---

  async function loadAndRenderMySummary() {
    const container = document.getElementById('summary-container');
    container.innerHTML = `<div class="empty-state"><p>Carregando...</p></div>`;
    try {
      const data = await DB.getMyGroupSummary(state.session.groupId, state.session.memberId);
      renderMySummary(data);
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><h3>Erro</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  function renderMySummary(data) {
    const container = document.getElementById('summary-container');
    let html = '';

    if (data.relationship && data.relationship.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">${ico('heart')} Relacionamento</h3><div class="summary-list">`;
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
      html += `<section class="summary-section"><h3 class="summary-section-title">${ico('star')} Grávidas</h3><div class="summary-list">`;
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
      html += `<section class="summary-section"><h3 class="summary-section-title">${ico('globe')} Brasil &amp; Mundo</h3><div class="summary-list">`;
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
      html += `<section class="summary-section"><h3 class="summary-section-title">${ico('sparkle')} Personalizadas</h3><div class="summary-list">`;
      for (const r of data.custom_votes) {
        const ans = r.skipped ? 'Pulado' : DB.getChoiceLabel('custom', r.choice);
        const dateBadge = r.created_after_live
          ? `<div class="summary-sub">${ico('calendar', 'ico-sm')} ${escapeHtml(formatBrDate(r.created_at))}</div>`
          : '';
        html += `
          <div class="summary-row">
            <div>
              <div class="summary-q">“${escapeHtml(r.text)}”</div>
              ${dateBadge}
            </div>
            <span class="summary-answer ${r.skipped ? 'is-skipped' : ''}">${escapeHtml(ans)}</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (data.my_custom_predictions && data.my_custom_predictions.length > 0) {
      html += `<section class="summary-section"><h3 class="summary-section-title">${ico('bookmark')} Criadas por você</h3><div class="summary-list">`;
      for (const c of data.my_custom_predictions) {
        const dateTag = c.created_after_live
          ? `<div class="summary-sub">${ico('calendar', 'ico-sm')} ${escapeHtml(formatBrDate(c.created_at))}</div>`
          : '';
        html += `
          <div class="summary-row">
            <div>
              <div class="summary-q">“${escapeHtml(c.text)}”</div>
              ${dateTag}
            </div>
            <span class="summary-answer">Sua</span>
          </div>
        `;
      }
      html += `</div></section>`;
    }

    if (!html) {
      html = `
        <div class="empty-state">
          ${ico('bookmark', 'ico-lg')}
          <h3>Nenhum palpite ainda</h3>
          <p>Vote no Live ou na aba Votar.</p>
        </div>
      `;
    }

    container.innerHTML = html;
  }

  // --- PAINEL D: SALA (EXCLUSIVO DO HOST) ---

  async function loadAndRenderHostPeople() {
    const container = document.getElementById('host-people-container');
    container.innerHTML = `<div class="empty-state"><p>Carregando...</p></div>`;
    try {
      const data = await DB.hostListGroupPeople(state.session.groupId, state.session.memberId);
      state.hostPeopleData = data;
      renderHostPeople();
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><h3>Erro</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  function renderHostPeople() {
    const container = document.getElementById('host-people-container');
    const data = state.hostPeopleData || { relationship: [], pregnancy: [] };

    const groupedRel = new Map(SECTION_ORDER.map((s) => [s, []]));
    for (const p of data.relationship || []) {
      if (groupedRel.has(p.section)) groupedRel.get(p.section).push(p);
    }

    const relListHtml = SECTION_ORDER.map((secKey) => {
      const label = DB.RELATIONSHIP_SECTIONS[secKey]?.label || secKey;
      const items = groupedRel.get(secKey) || [];
      if (items.length === 0) return '';
      return `
        <div style="margin-top: 14px;">
          <div class="presence-head">
            <h3>${escapeHtml(label)}</h3>
            <span class="presence-count">${items.length}</span>
          </div>
          <div class="people-list">
            ${items
              .map(
                (p) => `
              <div class="people-item-row">
                <span class="people-item-name">${escapeHtml(p.name)}</span>
                <button type="button" class="icon-btn icon-btn-danger" data-host-del-rel="${p.id}" aria-label="Excluir ${escapeHtml(p.name)}" title="Excluir">
                  ${ico('trash', 'ico-sm')}
                </button>
              </div>`
              )
              .join('')}
          </div>
        </div>
      `;
    }).join('');

    const pregListHtml =
      (data.pregnancy || []).length === 0
        ? `<p class="entry-hint">Sem nomes cadastrados.</p>`
        : `<div class="people-list" style="margin-top: 12px;">
            ${data.pregnancy
              .map(
                (p) => `
              <div class="people-item-row">
                <span class="people-item-name">${escapeHtml(p.name)}</span>
                <button type="button" class="icon-btn icon-btn-danger" data-host-del-preg="${p.id}" aria-label="Excluir ${escapeHtml(p.name)}" title="Excluir">
                  ${ico('trash', 'ico-sm')}
                </button>
              </div>`
              )
              .join('')}
          </div>`;

    const grp = state.liveData?.group || {};
    const anonVal = grp.anonymous_votes !== undefined ? grp.anonymous_votes : true;

    container.innerHTML = `
      <div class="live-stack">
        ${buildHostAnonymousCardHtml(anonVal)}

        ${buildHostDeadlineCardHtml(grp.vote_deadline, grp.deadline_passed, 'people-deadline-form')}

        <div class="live-card">
          <div class="live-card-head">
            <h2>${ico('heart')} Relacionamento</h2>
            <span class="presence-count">${(data.relationship || []).length}</span>
          </div>
          <form class="people-form-stack" id="host-add-rel-form">
            <select id="host-rel-section" class="select" aria-label="Seção">
              <option value="solteiros">Solteiros</option>
              <option value="namorando">Namorando</option>
              <option value="noivos">Noivos</option>
              <option value="casados">Casados</option>
            </select>
            <textarea
              id="host-rel-names"
              class="textarea"
              placeholder="Um nome por linha ou separados por vírgula"
              required
            ></textarea>
            <button type="submit" class="btn btn-primary btn-sm">
              ${ico('plus', 'ico-sm')}
              Adicionar
            </button>
          </form>
          ${relListHtml || '<p class="entry-hint">Sem nomes cadastrados.</p>'}
        </div>

        <div class="live-card">
          <div class="live-card-head">
            <h2>${ico('star')} Grávidas</h2>
            <span class="presence-count">${(data.pregnancy || []).length}</span>
          </div>
          <form class="people-form-stack" id="host-add-preg-form">
            <textarea
              id="host-preg-names"
              class="textarea"
              placeholder="Um nome por linha ou separados por vírgula"
              required
            ></textarea>
            <button type="submit" class="btn btn-primary btn-sm">
              ${ico('plus', 'ico-sm')}
              Adicionar
            </button>
          </form>
          ${pregListHtml}
        </div>
      </div>
    `;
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

  function switchView(view) {
    state.activeView = view;
    renderActiveView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    document.querySelectorAll('[data-entry-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.entryMode = btn.dataset.entryMode;
        renderEntryScreen();
      });
    });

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

    document.getElementById('lookup-group-form').addEventListener('submit', (e) => {
      e.preventDefault();
      lookupByCode(document.getElementById('group-code-input').value);
    });

    document.getElementById('change-code-btn').addEventListener('click', () => {
      state.foundGroup = null;
      renderEntryScreen();
      document.getElementById('group-code-input').focus();
    });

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

    document.getElementById('topbar-code-btn').addEventListener('click', () => {
      if (!state.session) return;
      copyText(state.session.groupCode, `Código ${state.session.groupCode} copiado!`);
    });

    document.getElementById('leave-group-btn').addEventListener('click', () => {
      leaveGroupSession();
    });

    document.getElementById('desktop-group-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-tab');
      if (btn) switchView(btn.dataset.view);
    });

    document.getElementById('bottom-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.bottom-tab');
      if (btn) switchView(btn.dataset.view);
    });

    // --- Live Stage Events ---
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
      if (action === 'open-summary') switchView('summary');
      if (action === 'open-board') switchView('board');
      if (action === 'open-host-people') switchView('people');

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
          showToast('Selecione pelo menos um assunto de Brasil e Mundo.', 'error');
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
          showToast('Palpite secreto salvo!', 'success');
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

    // --- Post-Live Voting Board Events ---
    document.getElementById('board-category-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-board-cat]');
      if (!btn) return;
      state.boardCategory = btn.dataset.boardCat;
      renderBoard();
    });

    const boardEl = document.getElementById('board-container');

    boardEl.addEventListener('input', (e) => {
      if (e.target.id === 'board-custom-textarea') {
        const c = document.getElementById('board-custom-char');
        if (c) c.textContent = `${e.target.value.length} / 280`;
      }
    });

    boardEl.addEventListener('click', async (e) => {
      const tagBtn = e.target.closest('[data-board-world-tag]');
      if (tagBtn) {
        state.boardWorldTag = tagBtn.dataset.boardWorldTag;
        renderBoard();
        return;
      }

      const voteBtn = e.target.closest('[data-board-vote]');
      if (!voteBtn) return;
      const itemType = voteBtn.dataset.boardVote;
      const itemId = Number(voteBtn.dataset.itemId);
      const choice = voteBtn.dataset.choice;
      voteBtn.disabled = true;
      try {
        await DB.submitLiveVote(state.session.groupId, state.session.memberId, itemType, itemId, {
          choice,
          skipped: false,
        });
        showToast('Palpite secreto salvo!', 'success');
        await loadAndRenderBoard();
      } catch (err) {
        showToast(err.message, 'error');
        voteBtn.disabled = false;
      }
    });

    boardEl.addEventListener('submit', async (e) => {
      const openForm = e.target.closest('form[data-board-open-id]');
      if (openForm) {
        e.preventDefault();
        const itemId = Number(openForm.dataset.boardOpenId);
        const answer = openForm.querySelector('input[name="answer"]').value.trim();
        if (!answer) return;
        try {
          await DB.submitLiveVote(state.session.groupId, state.session.memberId, 'world', itemId, {
            choice: answer,
            skipped: false,
          });
          showToast('Palpite secreto salvo!', 'success');
          await loadAndRenderBoard();
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      if (e.target.id === 'board-custom-form') {
        e.preventDefault();
        const ta = document.getElementById('board-custom-textarea');
        const btn = document.getElementById('board-custom-submit');
        const text = ta.value.trim();
        if (text.length < 5) {
          showToast('Escreva uma previsão com pelo menos 5 caracteres.', 'error');
          ta.focus();
          return;
        }
        btn.disabled = true;
        try {
          const created = await DB.submitGroupCustomPrediction(
            state.session.groupId,
            state.session.memberId,
            text
          );
          ta.value = '';
          showToast(
            created.created_after_live
              ? 'Previsão pós-Live publicada com data registrada!'
              : 'Previsão secreta publicada!',
            'success'
          );
          await loadAndRenderBoard();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      }
    });

    // --- Host People Manager Events ---
    const peopleEl = document.getElementById('host-people-container');

    peopleEl.addEventListener('click', async (e) => {
      if (e.target.closest('[data-action="back-to-live-tab"]')) {
        switchView('live');
        pollOnce(true);
        return;
      }

      const delRel = e.target.closest('[data-host-del-rel]');
      if (delRel) {
        if (!window.confirm('Remover esta pessoa de Relacionamento?')) return;
        try {
          await DB.hostDeleteRelationshipPerson(
            state.session.groupId,
            state.session.memberId,
            Number(delRel.dataset.hostDelRel)
          );
          await loadAndRenderHostPeople();
          pollOnce(true);
          showToast('Removido de Relacionamento.');
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const delPreg = e.target.closest('[data-host-del-preg]');
      if (delPreg) {
        if (!window.confirm('Remover esta pessoa de Grávidas?')) return;
        try {
          await DB.hostDeletePregnancyPerson(
            state.session.groupId,
            state.session.memberId,
            Number(delPreg.dataset.hostDelPreg)
          );
          await loadAndRenderHostPeople();
          pollOnce(true);
          showToast('Removido de Grávidas.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    peopleEl.addEventListener('submit', async (e) => {
      if (e.target.id === 'host-add-rel-form') {
        e.preventDefault();
        const section = document.getElementById('host-rel-section').value;
        const ta = document.getElementById('host-rel-names');
        const names = parseBulkNames(ta.value);
        if (names.length === 0) {
          showToast('Digite pelo menos um nome.', 'error');
          return;
        }
        try {
          const res = await DB.hostAddRelationshipPeople(
            state.session.groupId,
            state.session.memberId,
            section,
            names
          );
          ta.value = '';
          await loadAndRenderHostPeople();
          pollOnce(true);
          showToast(`${res.inserted_count} nome(s) adicionado(s) em Relacionamento!`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }

      if (e.target.id === 'host-add-preg-form') {
        e.preventDefault();
        const ta = document.getElementById('host-preg-names');
        const names = parseBulkNames(ta.value);
        if (names.length === 0) {
          showToast('Digite pelo menos um nome.', 'error');
          return;
        }
        try {
          const res = await DB.hostAddPregnancyPeople(
            state.session.groupId,
            state.session.memberId,
            names
          );
          ta.value = '';
          await loadAndRenderHostPeople();
          pollOnce(true);
          showToast(`${res.inserted_count} nome(s) adicionado(s) em Grávidas!`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    // --- Host Deadline Form & Clear (Lobby + Pessoas) ---
    const workspaceEl = document.getElementById('workspace-view');

    workspaceEl.addEventListener('submit', async (e) => {
      const form = e.target.closest('form[data-deadline-form]');
      if (!form) return;
      e.preventDefault();
      const dateStr = form.querySelector('input[name="deadline_date"]')?.value || '';
      if (!dateStr) {
        showToast('Selecione uma data limite.', 'error');
        return;
      }
      const iso = endOfDayIso(dateStr);
      try {
        await DB.hostSetVoteDeadline(state.session.groupId, state.session.memberId, iso);
        await pollOnce(true);
        if (state.activeView === 'people') renderHostPeople();
        showToast(`Prazo definido até ${formatBrDate(iso)}!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    workspaceEl.addEventListener('click', async (e) => {
      const clearBtn = e.target.closest('[data-clear-deadline]');
      if (clearBtn) {
        clearBtn.disabled = true;
        try {
          await DB.hostSetVoteDeadline(state.session.groupId, state.session.memberId, null);
          await pollOnce(true);
          if (state.activeView === 'people') renderHostPeople();
          showToast('Prazo limite removido.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
          clearBtn.disabled = false;
        }
        return;
      }

      const anonBtn = e.target.closest('[data-toggle-anonymous]');
      if (anonBtn) {
        anonBtn.disabled = true;
        const currentAnon =
          state.liveData?.group?.anonymous_votes !== undefined
            ? Boolean(state.liveData.group.anonymous_votes)
            : true;
        const nextAnon = !currentAnon;
        try {
          await DB.hostSetAnonymousVotes(state.session.groupId, state.session.memberId, nextAnon);
          await pollOnce(true);
          if (state.activeView === 'people') renderHostPeople();
          if (state.activeView === 'board') await loadAndRenderBoard();
          showToast(
            nextAnon
              ? 'Respostas anônimas ativadas (mostra só quantidades).'
              : 'Votos abertos ativados (mostra quem votou em quê).',
            'success'
          );
        } catch (err) {
          showToast(err.message, 'error');
          anonBtn.disabled = false;
        }
      }
    });
  }

  function init() {
    bindEvents();
    renderShell();
    renderEntryScreen();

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
