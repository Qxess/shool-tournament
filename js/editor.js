/* Редактор статического site.json: тексты, турниры, команды и сетки. */
(function () {
  const STORAGE_KEY = 'sa_static_editor_v1';
  const SAVE_KEY = 'sa_save_key';
  const AUTH_KEY = 'sa_admin_auth';
  const ADMIN_PASSWORD_HASH = '2030019012607682';

  const DEFAULT_SITE = {
    siteName: 'Лига школы №149',
    tagline: 'внутренние турниры · Красноярск',
    heroEyebrow: 'Школа №149 · Красноярск · сезон 2026',
    heroTitle: 'Турниры школы №149\nпо CS 2 и Dota 2',
    heroLead:
      'Внутренняя лига школы №149 в Красноярске. Соберите команду, подайте заявку на сайте и играйте в плей-офф. Сетка, составы и результаты обновляются здесь же.',
    registrationNote:
      'Заявку отправляет капитан. Организатор проверит состав и классы игроков, после одобрения команда появится в списке участников и попадёт в жеребьёвку.',
    rulesTitle: 'Коротко о правилах',
    rules: [
      'Состав — 5 основных игроков и до 3 запасных. У каждого игрока указываются фамилия, имя и класс.',
      'Заявку отправляет капитан команды. Участвуют только ученики школы №149; дубли названий не принимаются.',
      'CS 2: матчи первой стадии — Bo1, финал — Bo3. Dota 2: плей-офф Bo3, финал Bo5.',
      'Организатор может изменить формат матча и состав участников до начала игры.',
      'Результат матча засчитывается после подтверждения организатором. Неявка — техническое поражение.',
      'Расписание матчей публикуется на сайте и в чате турнира школы №149.'
    ],
    ctaTitle: 'Заявка занимает пару минут',
    ctaText:
      'Выберите турнир и заполните форму. Если что-то не получается — напишите организатору школы №149, он поможет с заявкой.',
    contact: '',
    telegram: '',
    botLink: '',
    relayUrl: '',
    botToken: '',
    botChatId: '',
    footerNote: 'Внутренние турниры школы №149, Красноярск. Организатор свяжется с капитаном команды.'
  };

  const state = {
    data: null,
    view: 'site',
    openIds: new Set(),
    initialized: false,
    dirty: false,
    applications: [],
    pendingCount: 0,
    applicationsLoaded: false,
    applicationsLoading: false
  };

  const ui = {
    list: document.getElementById('tournamentList'),
    status: document.getElementById('saveState'),
    statusBox: document.getElementById('statusBox'),
    banner: document.getElementById('draftBanner'),
    importInput: document.getElementById('importInput'),
    viewSite: document.getElementById('viewSite'),
    viewTournaments: document.getElementById('viewTournaments'),
    viewApplications: document.getElementById('viewApplications'),
    applicationsList: document.getElementById('applicationsList'),
    applicationsBadge: document.getElementById('applicationsBadge'),
    tabs: document.getElementById('editorTabs'),
    loginGate: document.getElementById('loginGate'),
    loginForm: document.getElementById('loginForm'),
    loginError: document.getElementById('loginError'),
    password: document.getElementById('adminPassword'),
    botStatus: document.getElementById('botStatus')
  };

  let draftTimer = null;
  let applicationsTimer = null;

  /* ------------------------------------------------------------------ */
  /* Вспомогательные функции                                             */
  /* ------------------------------------------------------------------ */

  function esc(value) {
    return App.esc(value);
  }

  function newId(prefix) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    }
    return `${prefix}_${Math.random().toString(16).slice(2, 14)}`;
  }

  function normalizeStart(value) {
    const text = String(value || '').trim();
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) ? text.slice(0, 16) : '';
  }

  function startLabel(value) {
    return value ? App.fmtDate(value, true) : '';
  }

  function passwordHash(value) {
    const text = String(value || '');
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return String(4294967296 * (2097151 & h2) + (h1 >>> 0));
  }

  function isAuthenticated() {
    try {
      return sessionStorage.getItem(AUTH_KEY) === '1';
    } catch {
      return false;
    }
  }

  function rememberAuthentication() {
    try {
      sessionStorage.setItem(AUTH_KEY, '1');
    } catch {
      // Приватный режим может запрещать sessionStorage — пускаем без запоминания.
    }
  }

  function defaultBestOf(game, round, totalRounds) {
    const isFinal = round === totalRounds - 1;
    if (game === 'dota') return isFinal ? 5 : 3;
    return isFinal ? 3 : 1;
  }

  function seedOrder(size) {
    let order = [1, 2];
    while (order.length < size) {
      const len = order.length;
      const next = [];
      for (const seed of order) next.push(seed, 2 * len + 1 - seed);
      order = next;
    }
    return order.slice(0, size);
  }

  function recalc(tournament) {
    const matches = (tournament.matches || []).slice().sort((a, b) => a.round - b.round || a.index - b.index);
    if (!matches.length) {
      tournament.matches = [];
      return;
    }

    const maxRound = matches.reduce((acc, match) => Math.max(acc, match.round), 0);
    const byKey = new Map(matches.map((match) => [`${match.round}:${match.index}`, match]));
    const roundSizes = [];
    for (const match of matches) {
      roundSizes[match.round] = Math.max(roundSizes[match.round] || 0, match.index + 1);
    }

    for (let round = 0; round <= maxRound; round += 1) {
      const count = roundSizes[round] || 0;
      for (let index = 0; index < count; index += 1) {
        const match = byKey.get(`${round}:${index}`);
        if (!match) continue;

        if (round > 0) {
          const previousA = byKey.get(`${round - 1}:${index * 2}`);
          const previousB = byKey.get(`${round - 1}:${index * 2 + 1}`);
          match.team1Id = previousA?.winnerId ?? null;
          match.team2Id = previousB?.winnerId ?? null;
        }

        if (match.winnerId && match.winnerId !== match.team1Id && match.winnerId !== match.team2Id) {
          match.winnerId = null;
          match.score1 = null;
          match.score2 = null;
        }

        if (round === 0 && !match.winnerId) {
          if (match.team1Id && !match.team2Id) {
            match.winnerId = match.team1Id;
            match.score1 = null;
            match.score2 = null;
          } else if (!match.team1Id && match.team2Id) {
            match.winnerId = match.team2Id;
            match.score1 = null;
            match.score2 = null;
          }
        }
      }
    }

    tournament.matches = matches;

    const final = byKey.get(`${maxRound}:0`);
    if (final?.winnerId) tournament.status = 'finished';
    else if (tournament.status === 'finished') tournament.status = 'live';
  }

  // Раунд, целиком состоящий из bye: в каждом матче одна команда и нет счёта.
  function byeOnlyRound(matches, round) {
    const list = matches.filter((match) => match.round === round);
    if (!list.length) return false;
    return list.every((match) => {
      const hasOneTeam = Boolean(match.team1Id) !== Boolean(match.team2Id);
      const noScore = match.score1 === null && match.score2 === null;
      return hasOneTeam && noScore;
    });
  }

  // Если турнир уменьшился (например, удалили команду), первый раунд может
  // стать полностью «проходным». Убираем его: участники уже стоят в
  // следующем раунде, а сетка должна соответствовать числу команд —
  // 8 команд играют с четверть-финала, а не с 1/8.
  function collapseByeRounds(tournament) {
    let changed = false;

    for (let step = 0; step < 32; step += 1) {
      const matches = tournament.matches || [];
      if (!byeOnlyRound(matches, 0)) break;
      if (!matches.some((match) => match.round > 0)) break;

      tournament.matches = matches
        .filter((match) => match.round > 0)
        .map((match) => ({ ...match, round: match.round - 1 }));
      changed = true;
      recalc(tournament);
    }

    if (changed) {
      if (!tournament.matches.length) {
        tournament.size = null;
        return changed;
      }
      const maxRound = Math.max(...tournament.matches.map((match) => match.round));
      tournament.size = 2 ** (maxRound + 1);
    }

    return changed;
  }

  function normalizeTeam(team) {
    return {
      id: team?.id || newId('team'),
      name: String(team?.name || 'Без названия').trim() || 'Без названия',
      school: String(team?.school || '').trim(),
      players: Array.isArray(team?.players)
        ? team.players.map((player) => String(player).trim()).filter(Boolean)
        : []
    };
  }

  function normalizeMatch(match) {
    const score1 = match?.score1 === null || match?.score1 === undefined ? null : Number(match.score1);
    const score2 = match?.score2 === null || match?.score2 === undefined ? null : Number(match.score2);
    return {
      id: match?.id || newId('match'),
      round: Number(match?.round) || 0,
      index: Number(match?.index) || 0,
      bestOf: [1, 3, 5, 7].includes(Number(match?.bestOf)) ? Number(match.bestOf) : 1,
      team1Id: match?.team1Id || null,
      team2Id: match?.team2Id || null,
      score1: Number.isFinite(score1) ? score1 : null,
      score2: Number.isFinite(score2) ? score2 : null,
      winnerId: match?.winnerId || null
    };
  }

  function normalizeTournament(raw) {
    const tournament = {
      id: raw?.id || newId('t'),
      name: String(raw?.name || 'Новый турнир').trim() || 'Новый турнир',
      game: raw?.game === 'dota' ? 'dota' : 'cs',
      status: ['open', 'live', 'finished'].includes(raw?.status) ? raw.status : 'open',
      size: raw?.size || null,
      description: String(raw?.description || ''),
      startsAt: normalizeStart(raw?.startsAt),
      createdAt: raw?.createdAt || new Date().toISOString(),
      teams: (Array.isArray(raw?.teams) ? raw.teams : []).map(normalizeTeam),
      matches: (Array.isArray(raw?.matches) ? raw.matches : []).map(normalizeMatch)
    };
    recalc(tournament);
    if (collapseByeRounds(tournament)) recalc(tournament);
    return tournament;
  }

  function normalizeData(raw) {
    const site = { ...DEFAULT_SITE, ...(raw?.site || {}) };
    site.rules = Array.isArray(site.rules)
      ? site.rules.map((rule) => String(rule)).filter(Boolean)
      : String(site.rules || '').split(/\r?\n/).map((rule) => rule.trim()).filter(Boolean);
    site.telegram = String(site.telegram || '').replace(/^@/, '').trim();
    site.botLink = String(site.botLink || '').trim();
    site.relayUrl = String(site.relayUrl || '').trim().replace(/\/+$/, '');
    site.botToken = String(site.botToken || '').trim();
    site.botChatId = String(site.botChatId || '').trim();

    return {
      site,
      tournaments: (Array.isArray(raw?.tournaments) ? raw.tournaments : []).map(normalizeTournament)
    };
  }

  function findTournament(id) {
    return state.data.tournaments.find((tournament) => tournament.id === id) || null;
  }

  function findTeam(tournament, id) {
    return tournament.teams.find((team) => team.id === id) || null;
  }

  function teamName(tournament, id) {
    return findTeam(tournament, id)?.name || '';
  }

  /* ------------------------------------------------------------------ */
  /* Экспорт                                                             */
  /* ------------------------------------------------------------------ */

  function summarizeTournament(tournament) {
    const matches = tournament.matches.slice().sort((a, b) => a.round - b.round || a.index - b.index);
    const maxRound = matches.length ? Math.max(...matches.map((match) => match.round)) : -1;
    const final = matches.find((match) => match.round === maxRound && match.index === 0);
    const champion = final?.winnerId ? findTeam(tournament, final.winnerId) : null;

    return {
      rounds: maxRound + 1,
      champion: champion ? { id: champion.id, name: champion.name } : null,
      teamsCount: tournament.teams.length,
      teamPreview: tournament.teams.slice(0, 4).map((team) => ({ id: team.id, name: team.name })),
      matchesTotal: matches.length,
      matchesPlayed: matches.filter((match) => match.winnerId && match.score1 !== null).length,
      hasBracket: matches.length > 0,
      registrationOpen: tournament.status === 'open'
    };
  }

  function buildExport() {
    const site = {
      ...state.data.site,
      telegram: String(state.data.site.telegram || '').replace(/^@/, '').trim(),
      botLink: String(state.data.site.botLink || '').trim(),
      relayUrl: String(state.data.site.relayUrl || '').trim().replace(/\/+$/, ''),
      rules: (state.data.site.rules || []).map((rule) => String(rule).trim()).filter(Boolean)
    };

    // Секреты прямого подключения к Telegram в публичный site.json не попадают.
    delete site.botToken;
    delete site.botChatId;

    const tournaments = state.data.tournaments.map((tournament) => {
      const teams = tournament.teams.map((team) => ({
        id: team.id,
        name: String(team.name || '').trim() || 'Без названия',
        school: String(team.school || '').trim(),
        players: (team.players || []).map((player) => String(player).trim()).filter(Boolean)
      }));

      const matches = tournament.matches
        .slice()
        .sort((a, b) => a.round - b.round || a.index - b.index)
        .map((match) => ({
          id: match.id,
          round: match.round,
          index: match.index,
          bestOf: match.bestOf,
          team1Id: match.team1Id || null,
          team2Id: match.team2Id || null,
          score1: match.score1 ?? null,
          score2: match.score2 ?? null,
          winnerId: match.winnerId || null
        }));

      const prepared = { ...tournament, teams, matches };
      return {
        id: tournament.id,
        name: String(tournament.name || '').trim() || 'Турнир',
        game: tournament.game,
        status: tournament.status,
        size: tournament.size || null,
        description: String(tournament.description || '').trim(),
        startsAt: normalizeStart(tournament.startsAt),
        createdAt: tournament.createdAt,
        teams,
        matches,
        ...summarizeTournament(prepared)
      };
    });

    const stats = {
      tournaments: tournaments.length,
      teams: tournaments.reduce((sum, tournament) => sum + tournament.teamsCount, 0),
      teamsByGame: {
        cs: tournaments.filter((t) => t.game === 'cs').reduce((sum, t) => sum + t.teamsCount, 0),
        dota: tournaments.filter((t) => t.game === 'dota').reduce((sum, t) => sum + t.teamsCount, 0)
      },
      matchesPlayed: tournaments.reduce((sum, tournament) => sum + tournament.matchesPlayed, 0)
    };

    return {
      generatedAt: new Date().toISOString(),
      site,
      stats,
      tournaments
    };
  }

  /* ------------------------------------------------------------------ */
  /* Статус и черновик                                                   */
  /* ------------------------------------------------------------------ */

  function setStatus(text, mode = '') {
    if (!ui.status) return;
    ui.status.textContent = text;
    ui.statusBox.classList.remove('is-dirty', 'is-saved');
    if (mode) ui.statusBox.classList.add(mode);
  }

  function saveDraft() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(buildExport()));
      setStatus('Черновик сохранён в браузере', 'is-saved');
    } catch {
      setStatus('Не удалось сохранить черновик', 'is-dirty');
    }
  }

  function markDirty() {
    state.dirty = true;
    setStatus('Есть несохранённые изменения…', 'is-dirty');
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      saveDraft();
      state.dirty = false;
    }, 600);
  }

  function readDraft() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (raw && raw.site && Array.isArray(raw.tournaments)) return raw;
    } catch {
      // повреждённый черновик игнорируем
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Отрисовка сайта                                                     */
  /* ------------------------------------------------------------------ */

  function refreshBrand() {
    const site = state.data.site;
    document.querySelectorAll('[data-site-name]').forEach((element) => {
      element.textContent = site.siteName || 'Лига школы №149';
    });
    const initials = String(site.siteName || '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word.charAt(0).toUpperCase())
      .join('');
    document.querySelectorAll('.brand__mark').forEach((element) => {
      element.textContent = initials || 'ЛШ';
    });
    document.title = `Редактор данных — ${site.siteName || 'Лига школы №149'}`;
  }

  function updateBotStatus() {
    if (!ui.botStatus) return;
    const site = state.data?.site || {};
    if (site.relayUrl) {
      ui.botStatus.textContent = 'Указан адрес посредника';
      ui.botStatus.classList.remove('ok');
    } else if (site.botLink) {
      ui.botStatus.textContent = 'Указана ссылка';
      ui.botStatus.classList.remove('ok');
    } else {
      ui.botStatus.textContent = 'Не настроен';
      ui.botStatus.classList.remove('ok');
    }
  }

  function renderSiteForm() {
    const site = state.data.site;
    document.querySelectorAll('[data-site-field]').forEach((element) => {
      const key = element.dataset.siteField;
      if (key === 'rules') {
        element.value = (site.rules || []).join('\n');
      } else {
        element.value = site[key] ?? '';
      }
    });
    refreshBrand();
    updateBotStatus();
  }

  /* ------------------------------------------------------------------ */
  /* Отрисовка турниров                                                  */
  /* ------------------------------------------------------------------ */

  function selectOptions(values, current, labels) {
    return values.map((value) => `<option value="${value}" ${value === current ? 'selected' : ''}>${esc(labels[value] || value)}</option>`).join('');
  }

  function teamMarkup(team) {
    return `
      <div class="editor-team" data-team="${esc(team.id)}">
        <div class="editor-team__head">
          <input class="input" data-team-field="name" value="${esc(team.name)}" placeholder="Название команды" maxlength="48">
          <button class="btn btn--danger btn--sm" type="button" data-action="delete-team">Удалить</button>
        </div>
        <div class="editor-team__grid">
          <div class="field">
            <label>Класс команды</label>
            <input class="input" data-team-field="school" value="${esc(team.school)}" placeholder="Например, 10А" maxlength="100">
          </div>
          <div class="field">
            <label>Игроки через запятую</label>
            <input class="input" data-team-field="players" value="${esc((team.players || []).join(', '))}" placeholder="ник1, ник2, ник3, ник4, ник5">
          </div>
        </div>
      </div>`;
  }

  function matchMarkup(tournament, match) {
    const team1 = findTeam(tournament, match.team1Id);
    const team2 = findTeam(tournament, match.team2Id);
    const winner = findTeam(tournament, match.winnerId);
    const emptyName = (side) => {
      if (match.round !== 0) return 'Ожидает соперника';
      return side === 1 ? 'Свободный слот' : 'Свободный слот';
    };
    const score1 = match.score1 === null ? '' : match.score1;
    const score2 = match.score2 === null ? '' : match.score2;
    const hasResult = match.score1 !== null || match.score2 !== null;
    const status = App.matchState(match);

    return `
      <article class="editor-match" data-match="${esc(match.id)}">
        <div class="editor-match__row">
          <div class="editor-match__team ${team1 ? '' : 'is-empty'}" title="${esc(team1?.name || emptyName(1))}">${esc(team1?.name || emptyName(1))}</div>
          <input class="input editor-score" type="number" min="0" max="9" inputmode="numeric" data-score="1" value="${score1}" aria-label="Счёт первой команды">
          <span class="editor-match__sep">:</span>
          <input class="input editor-score" type="number" min="0" max="9" inputmode="numeric" data-score="2" value="${score2}" aria-label="Счёт второй команды">
          <div class="editor-match__team editor-match__team--right ${team2 ? '' : 'is-empty'}" title="${esc(team2?.name || emptyName(2))}">${esc(team2?.name || emptyName(2))}</div>
        </div>
        <div class="editor-match__meta">
          <select class="select" data-bestof aria-label="Формат матча">
            ${selectOptions([1, 3, 5, 7], match.bestOf, { 1: 'Bo1', 3: 'Bo3', 5: 'Bo5', 7: 'Bo7' })}
          </select>
          <span class="editor-match__winner">${winner
            ? `<span class="ok">✓ ${esc(winner.name)}</span>`
            : (status.className === 'ready' ? 'Счёт не указан' : esc(status.label))}</span>
          ${hasResult ? '<button class="btn btn--ghost btn--sm" type="button" data-action="clear-result">Сброс</button>' : ''}
        </div>
      </article>`;
  }

  function bracketMarkup(tournament) {
    if (!tournament.matches.length) {
      return `<div class="editor-empty">Сетка не собрана. Добавьте минимум две команды и нажмите «Собрать сетку».</div>`;
    }

    const maxRound = Math.max(...tournament.matches.map((match) => match.round));
    const columns = [];
    for (let round = 0; round <= maxRound; round += 1) {
      const list = tournament.matches
        .filter((match) => match.round === round)
        .filter((match) => App.bracketMatchVisible(match))
        .slice()
        .sort((a, b) => a.index - b.index);
      columns.push({ list, title: App.roundTitleFor(round, maxRound) });
    }
    return `<div class="editor-bracket">${columns.filter((column) => column.list.length).map((column) => `
      <div class="editor-round">
        <div class="editor-round__title">${esc(column.title)}</div>
        <div class="editor-round__matches">
          ${column.list.map((match) => matchMarkup(tournament, match)).join('')}
        </div>
      </div>`).join('')}</div>`;
  }

  function tournamentMetaText(tournament) {
    const dateText = tournament.startsAt ? ` · ${startLabel(tournament.startsAt)}` : '';
    return tournament.matches.length
      ? `${tournament.teams.length} ${App.pluralTeams(tournament.teams.length)} · сетка на ${tournament.size || '—'}${dateText}`
      : `${tournament.teams.length} ${App.pluralTeams(tournament.teams.length)} · сетка не собрана${dateText}`;
  }

  function tournamentMarkup(tournament) {
    const isOpen = state.openIds.has(tournament.id);
    const summaryMeta = tournamentMetaText(tournament);

    return `
      <details class="editor-tournament" data-id="${esc(tournament.id)}" ${isOpen ? 'open' : ''}>
        <summary>
          <span class="game-mark game-mark--${tournament.game === 'dota' ? 'dota' : 'cs'}">${tournament.game === 'dota' ? 'Dota 2' : 'CS 2'}</span>
          <strong>${esc(tournament.name)}</strong>
          <span class="status-badge status-badge--${esc(tournament.status)}">${esc(App.statusLabel(tournament.status))}</span>
          <span class="editor-summary-meta">
            <span>${esc(summaryMeta)}</span>
            <svg class="editor-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
          </span>
        </summary>

        <div class="editor-tournament__body">
          <div class="editor-grid">
            <div class="field">
              <label>Название турнира</label>
              <input class="input" data-t-field="name" value="${esc(tournament.name)}" maxlength="80">
            </div>
            <div class="field">
              <label>Дисциплина</label>
              <select class="select" data-t-field="game">
                ${selectOptions(['cs', 'dota'], tournament.game, { cs: 'CS 2', dota: 'Dota 2' })}
              </select>
            </div>
            <div class="field">
              <label>Статус</label>
              <select class="select" data-t-field="status">
                ${selectOptions(['open', 'live', 'finished'], tournament.status, { open: 'Регистрация', live: 'Идёт турнир', finished: 'Завершён' })}
              </select>
            </div>
            <div class="field">
              <label>Дата и время проведения</label>
              <input class="input" type="datetime-local" data-t-field="startsAt" value="${esc(tournament.startsAt || '')}">
            </div>
            <div class="field editor-span">
              <label>Описание на карточке</label>
              <input class="input" data-t-field="description" value="${esc(tournament.description)}" maxlength="200" placeholder="5 × 5 · плей-офф Bo3, финал Bo5">
            </div>
          </div>

          <div class="editor-subhead">
            <h3>Команды · ${tournament.teams.length}</h3>
            <button class="btn btn--ghost btn--sm" type="button" data-action="add-team">Добавить команду</button>
          </div>
          <div class="editor-teams">
            ${tournament.teams.length
              ? tournament.teams.map(teamMarkup).join('')
              : '<div class="editor-empty">Команд пока нет. Добавьте хотя бы две, чтобы собрать сетку.</div>'}
          </div>

          <div class="editor-subhead">
            <h3>Сетка</h3>
            <div class="editor-actions" style="margin:0;">
              <button class="btn btn--primary btn--sm" type="button" data-action="build-bracket" ${tournament.teams.length < 2 ? 'disabled' : ''}>
                ${tournament.matches.length ? 'Пересобрать сетку' : 'Собрать сетку'}
              </button>
              ${tournament.matches.length ? '<button class="btn btn--ghost btn--sm" type="button" data-action="reset-bracket">Сбросить сетку</button>' : ''}
            </div>
          </div>
          <div class="editor-bracket-slot">
            ${bracketMarkup(tournament)}
          </div>

          <div class="editor-actions">
            <button class="btn btn--danger btn--sm" type="button" data-action="delete-tournament">Удалить турнир</button>
            <span class="small muted">Удаление уберёт команды и сетку из файла.</span>
          </div>
        </div>
      </details>`;
  }

  function renderTournaments() {
    if (!state.data.tournaments.length) {
      ui.list.innerHTML = '<div class="editor-empty">Турниров нет. Нажмите «Новый турнир», чтобы добавить первый.</div>';
      return;
    }
    ui.list.innerHTML = state.data.tournaments.map(tournamentMarkup).join('');
  }

  function syncSummary(details, tournament) {
    const summary = details.querySelector('summary');
    if (!summary) return;
    const strong = summary.querySelector('strong');
    if (strong) strong.textContent = tournament.name;

    const mark = summary.querySelector('.game-mark');
    if (mark) {
      mark.textContent = tournament.game === 'dota' ? 'Dota 2' : 'CS 2';
      mark.className = `game-mark game-mark--${tournament.game === 'dota' ? 'dota' : 'cs'}`;
    }

    const badge = summary.querySelector('.status-badge');
    if (badge) {
      badge.textContent = App.statusLabel(tournament.status);
      badge.className = `status-badge status-badge--${tournament.status}`;
    }

    const meta = summary.querySelector('.editor-summary-meta span');
    if (meta) meta.textContent = tournamentMetaText(tournament);
  }

  function rerenderBracket(details, tournament) {
    const slot = details.querySelector('.editor-bracket-slot');
    if (slot) slot.innerHTML = bracketMarkup(tournament);
  }

  /* ------------------------------------------------------------------ */
  /* Заявки                                                              */
  /* ------------------------------------------------------------------ */

  const APPLICATION_STATUS = {
    pending: 'Ожидает',
    accepted: 'Принята',
    rejected: 'Отклонена'
  };

  function applicationsRelay() {
    return String(state.data?.site?.relayUrl || '').trim().replace(/\/+$/, '');
  }

  function updateApplicationsBadge() {
    if (!ui.applicationsBadge) return;
    const count = Number(state.pendingCount) || 0;
    ui.applicationsBadge.textContent = String(count);
    ui.applicationsBadge.hidden = count < 1;
  }

  function applicationPlayersMarkup(players) {
    if (!players.length) return '<li class="app-player app-player--empty">—</li>';
    return players.map((player) => `
      <li class="app-player">
        <span>${esc(player.name)}</span>
        <span class="app-player__grade">${esc(player.grade)}</span>
      </li>`).join('');
  }

  function applicationCardMarkup(application) {
    const isPending = application.status === 'pending';
    const decided = application.decidedAt
      ? ` · решение ${App.fmtDate(application.decidedAt, true)}`
      : '';
    const startText = application.startsAt
      ? ` · проведение ${App.fmtDate(application.startsAt, true)}`
      : '';
    return `
      <article class="app-card ${isPending ? 'app-card--pending' : ''}" data-app="${esc(application.id)}">
        <div class="app-card__head">
          <div>
            <h3>${esc(application.teamName)}</h3>
            <div class="app-card__meta">
              ${esc(App.gameName(application.game))} · ${esc(application.tournamentName)} ·
              ${App.fmtDate(application.createdAt, true)}${startText}${decided}
            </div>
          </div>
          <span class="app-status app-status--${esc(application.status)}">${esc(APPLICATION_STATUS[application.status] || application.status)}</span>
        </div>
        <div class="app-card__captain"><b>Капитан:</b> ${esc(application.captain)}</div>
        <div class="app-card__roster">
          <div>
            <div class="app-roster__title">Основной состав</div>
            <ol class="app-roster">${applicationPlayersMarkup(application.main)}</ol>
          </div>
          ${application.subs.length ? `
            <div>
              <div class="app-roster__title">Запасные</div>
              <ol class="app-roster">${applicationPlayersMarkup(application.subs)}</ol>
            </div>` : ''}
        </div>
        ${isPending ? `
          <div class="app-card__actions">
            <button class="btn btn--primary btn--sm" type="button" data-action="accept-application" data-app-id="${esc(application.id)}">Принять и создать команду</button>
            <button class="btn btn--danger btn--sm" type="button" data-action="reject-application" data-app-id="${esc(application.id)}">Отклонить</button>
          </div>` : `
          <div class="app-card__actions">
            <button class="btn btn--ghost btn--sm" type="button" data-action="delete-application" data-app-id="${esc(application.id)}">Удалить из списка</button>
          </div>`}
      </article>`;
  }

  function renderApplications(message = '') {
    if (!ui.applicationsList) return;

    if (!applicationsRelay()) {
      ui.applicationsList.innerHTML = '<div class="editor-empty">Сначала укажите адрес посредника в разделе «Сайт и тексты» и сохраните данные.</div>';
      return;
    }

    if (!readSaveKey()) {
      ui.applicationsList.innerHTML = `
        <div class="editor-empty">
          <p>Чтобы видеть заявки, введите ключ сохранения — тот же, что используется для кнопки «Сохранить на сайте».</p>
          <button class="btn btn--primary btn--sm" type="button" data-action="connect-applications">Ввести ключ</button>
        </div>`;
      return;
    }

    if (!state.applicationsLoaded && !state.applications.length) {
      ui.applicationsList.innerHTML = `<div class="editor-empty">${esc(message || 'Загружаем заявки…')}</div>`;
      return;
    }

    if (!state.applications.length) {
      ui.applicationsList.innerHTML = '<div class="editor-empty">Новых заявок нет. Как только капитан отправит форму, заявка появится здесь.</div>';
      return;
    }

    const pending = state.applications.filter((application) => application.status === 'pending');
    const decided = state.applications.filter((application) => application.status !== 'pending');
    const parts = [];

    if (pending.length) {
      parts.push(`<div class="app-group"><h2>Ждут решения · ${pending.length}</h2>${pending.map(applicationCardMarkup).join('')}</div>`);
    }
    if (decided.length) {
      parts.push(`<div class="app-group"><h2>Обработанные</h2>${decided.slice(0, 20).map(applicationCardMarkup).join('')}</div>`);
    }

    ui.applicationsList.innerHTML = parts.join('');
  }

  function setApplicationBusy(id, busy) {
    const card = ui.applicationsList?.querySelector(`[data-app="${id}"]`);
    if (!card) return;
    card.classList.toggle('is-busy', busy);
    card.querySelectorAll('button').forEach((button) => {
      button.disabled = busy;
    });
  }

  async function loadApplications({ silent = false } = {}) {
    const relay = applicationsRelay();
    if (!relay) {
      renderApplications();
      return;
    }

    const key = readSaveKey();
    if (!key) {
      renderApplications();
      return;
    }
    if (state.applicationsLoading) return;

    state.applicationsLoading = true;
    try {
      const response = await fetch(`${relay}/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, action: 'list' })
      });
      const result = await response.json().catch(() => null);

      if (response.status === 403) {
        forgetSaveKey();
        renderApplications();
        if (!silent) App.toast('Ключ сохранения не подошёл. Введите его заново.', 'error');
        return;
      }
      if (!result?.ok) {
        throw new Error(result?.error || `Сервер ответил кодом ${response.status}.`);
      }

      const previous = state.applicationsLoaded ? state.pendingCount : null;
      state.applications = Array.isArray(result.applications) ? result.applications : [];
      state.pendingCount = Number(result.pendingCount) || 0;
      state.applicationsLoaded = true;

      renderApplications();
      updateApplicationsBadge();

      if (previous !== null && state.pendingCount > previous) {
        const newest = state.applications.find((application) => application.status === 'pending');
        App.toast(
          newest ? `Новая заявка: «${newest.teamName}»` : 'Поступила новая заявка',
          'ok'
        );
      }
    } catch (error) {
      if (!silent) App.toast(`Не удалось загрузить заявки: ${error.message}`, 'error');
      if (!state.applicationsLoaded) {
        renderApplications(`Не удалось загрузить заявки: ${error.message}`);
      }
    } finally {
      state.applicationsLoading = false;
    }
  }

  function mergeAcceptedTeam(result) {
    const application = result.application;
    const team = result.team;
    const tournament = state.data.tournaments.find((item) => item.id === application?.tournamentId);

    if (!tournament || !team) {
      if (!state.dirty) {
        App.loadData(true)
          .then((raw) => {
            state.data = normalizeData(raw);
            renderSiteForm();
            renderTournaments();
            setStatus('Данные сайта обновлены', 'is-saved');
          })
          .catch(() => {});
      } else {
        App.toast('Команда создана на сайте. Обновите опубликованные данные, чтобы увидеть её здесь.', 'info');
      }
      return;
    }

    if (!tournament.teams.some((item) => item.id === team.id)) {
      tournament.teams.push(normalizeTeam(team));
      state.openIds.add(tournament.id);
      renderTournaments();
    }
    if (!state.dirty) setStatus('Заявка принята: команда добавлена на сайте', 'is-saved');
  }

  async function decideApplication(id, action) {
    const application = state.applications.find((item) => item.id === id);
    if (!application || application.status !== 'pending') return;

    if (action === 'accept') {
      const tournament = state.data.tournaments.find((item) => item.id === application.tournamentId);
      const target = tournament?.name || application.tournamentName;
      if (!window.confirm(`Принять заявку «${application.teamName}» и создать команду в турнире «${target}»?`)) {
        return;
      }
    } else if (!window.confirm(`Отклонить заявку «${application.teamName}»?`)) {
      return;
    }

    const relay = applicationsRelay();
    if (!relay) {
      App.toast('Сначала укажите адрес посредника', 'error');
      return;
    }
    const key = ensureSaveKey();
    if (!key) return;

    setApplicationBusy(id, true);
    try {
      const response = await fetch(`${relay}/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, action, id })
      });
      const result = await response.json().catch(() => null);

      if (response.status === 403) {
        forgetSaveKey();
        renderApplications();
        throw new Error('Ключ сохранения не подошёл. Введите его заново.');
      }
      if (!result?.ok) {
        throw new Error(result?.error || `Сервер ответил кодом ${response.status}.`);
      }

      state.applications = Array.isArray(result.applications) ? result.applications : state.applications;
      state.pendingCount = Number(result.pendingCount) || 0;
      state.applicationsLoaded = true;
      renderApplications();
      updateApplicationsBadge();

      if (action === 'accept') {
        mergeAcceptedTeam(result);
        App.toast(`Заявка принята: «${application.teamName}» в турнире`, 'ok');
      } else {
        App.toast(`Заявка «${application.teamName}» отклонена`, 'ok');
      }
    } catch (error) {
      App.toast(`Не удалось обработать заявку: ${error.message}`, 'error');
      setApplicationBusy(id, false);
      loadApplications({ silent: true });
    }
  }

  async function removeApplication(id) {
    const application = state.applications.find((item) => item.id === id);
    if (!application) return;
    if (!window.confirm(`Удалить заявку «${application.teamName}» из списка? Команда в турнире останется.`)) return;

    const relay = applicationsRelay();
    if (!relay) {
      App.toast('Сначала укажите адрес посредника', 'error');
      return;
    }
    const key = ensureSaveKey();
    if (!key) return;

    setApplicationBusy(id, true);
    try {
      const response = await fetch(`${relay}/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, action: 'delete', id })
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        throw new Error(result?.error || `Сервер ответил кодом ${response.status}.`);
      }

      state.applications = Array.isArray(result.applications) ? result.applications : [];
      state.pendingCount = Number(result.pendingCount) || 0;
      renderApplications();
      updateApplicationsBadge();
      App.toast('Заявка удалена из списка', 'ok');
    } catch (error) {
      App.toast(`Не удалось удалить заявку: ${error.message}`, 'error');
      setApplicationBusy(id, false);
    }
  }

  function startApplicationsPolling() {
    if (applicationsTimer) return;
    applicationsTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && readSaveKey()) {
        loadApplications({ silent: true });
      }
    }, 25000);

    window.addEventListener('focus', () => {
      if (readSaveKey() && state.initialized) loadApplications({ silent: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && readSaveKey() && state.initialized) {
        loadApplications({ silent: true });
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Действия                                                            */
  /* ------------------------------------------------------------------ */

  function createTournament() {
    const tournament = normalizeTournament({
      name: 'Новый турнир',
      game: 'cs',
      status: 'open',
      description: '',
      createdAt: new Date().toISOString()
    });
    state.data.tournaments.push(tournament);
    state.openIds.add(tournament.id);
    renderTournaments();
    markDirty();

    const details = ui.list.querySelector(`[data-id="${tournament.id}"]`);
    if (details) {
      details.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const input = details.querySelector('[data-t-field="name"]');
      if (input) {
        input.focus();
        input.select();
      }
    }
  }

  function createTeam(tournament) {
    const team = normalizeTeam({ name: 'Новая команда', players: [] });
    tournament.teams.push(team);
    renderTournaments();
    markDirty();

    const element = ui.list.querySelector(`[data-team="${team.id}"] [data-team-field="name"]`);
    if (element) {
      element.focus();
      element.select();
    }
  }

  function removeTeam(tournament, team) {
    if (!window.confirm(`Удалить команду «${team.name}»?`)) return;
    tournament.teams = tournament.teams.filter((item) => item.id !== team.id);

    for (const match of tournament.matches) {
      if (match.team1Id === team.id) match.team1Id = null;
      if (match.team2Id === team.id) match.team2Id = null;
      if (match.winnerId === team.id) {
        match.winnerId = null;
        match.score1 = null;
        match.score2 = null;
      }
    }
    recalc(tournament);
    if (collapseByeRounds(tournament)) recalc(tournament);
    renderTournaments();
    markDirty();
  }

  function removeTournament(tournament) {
    if (!window.confirm(`Удалить турнир «${tournament.name}» вместе с командами и сеткой?`)) return;
    state.data.tournaments = state.data.tournaments.filter((item) => item.id !== tournament.id);
    state.openIds.delete(tournament.id);
    renderTournaments();
    markDirty();
  }

  function generateBracket(tournament) {
    if (tournament.teams.length < 2) {
      App.toast('Для сетки нужно минимум две команды', 'error');
      return;
    }
    if (tournament.teams.length > 32) {
      App.toast('Максимум 32 команды в одной сетке', 'error');
      return;
    }
    if (tournament.matches.length && !window.confirm('Пересобрать сетку? Текущие результаты будут удалены.')) {
      return;
    }

    let size = 2;
    while (size < tournament.teams.length) size *= 2;

    const order = seedOrder(size);
    const slots = new Array(size).fill(null);
    order.forEach((seed, slotIndex) => {
      slots[slotIndex] = tournament.teams[seed - 1]?.id || null;
    });

    const rounds = Math.round(Math.log2(size));
    const matches = [];
    for (let round = 0; round < rounds; round += 1) {
      const count = size / 2 ** (round + 1);
      for (let index = 0; index < count; index += 1) {
        matches.push({
          id: newId('match'),
          round,
          index,
          team1Id: null,
          team2Id: null,
          score1: null,
          score2: null,
          winnerId: null,
          bestOf: defaultBestOf(tournament.game, round, rounds)
        });
      }
    }

    for (let index = 0; index < size / 2; index += 1) {
      const match = matches.find((item) => item.round === 0 && item.index === index);
      if (!match) continue;
      match.team1Id = slots[index * 2];
      match.team2Id = slots[index * 2 + 1];
    }

    tournament.matches = matches;
    tournament.size = size;
    if (tournament.status === 'open') tournament.status = 'live';
    recalc(tournament);
    renderTournaments();
    markDirty();
    App.toast('Сетка собрана', 'ok');
  }

  function resetBracket(tournament) {
    if (!window.confirm('Сбросить сетку и удалить все результаты?')) return;
    tournament.matches = [];
    tournament.size = null;
    renderTournaments();
    markDirty();
    App.toast('Сетка сброшена', 'ok');
  }

  function updateScore(tournament, matchElement, details) {
    const match = tournament.matches.find((item) => item.id === matchElement.dataset.match);
    if (!match) return;

    const raw1 = matchElement.querySelector('[data-score="1"]').value;
    const raw2 = matchElement.querySelector('[data-score="2"]').value;
    const value = (raw) => (raw === '' ? null : Math.max(0, Math.min(9, Number.parseInt(raw, 10) || 0)));

    match.score1 = value(raw1);
    match.score2 = value(raw2);

    if (match.score1 !== null && match.score2 !== null && match.score1 !== match.score2) {
      match.winnerId = match.score1 > match.score2 ? match.team1Id : match.team2Id;
    } else {
      match.winnerId = null;
    }

    recalc(tournament);
    rerenderBracket(details, tournament);
    syncSummary(details, tournament);
    markDirty();
  }

  function clearResult(tournament, matchElement, details) {
    const match = tournament.matches.find((item) => item.id === matchElement.dataset.match);
    if (!match) return;
    match.winnerId = null;
    match.score1 = null;
    match.score2 = null;
    recalc(tournament);
    rerenderBracket(details, tournament);
    markDirty();
  }

  async function requestRelay(url, options) {
    let response;
    try {
      response = await fetch(url, options);
    } catch {
      throw new Error('не удалось связаться с сервером отправки. Проверьте адрес и интернет.');
    }
    const result = await response.json().catch(() => null);
    if (!result) {
      throw new Error(`Сервер отправки ответил кодом ${response.status} без JSON.`);
    }
    return result;
  }

  async function testBot() {
    const site = state.data.site;
    const relay = String(site.relayUrl || '').trim().replace(/\/+$/, '');
    if (!relay) {
      App.toast('Сначала укажите адрес посредника для отправки заявок', 'error');
      return;
    }

    if (ui.botStatus) ui.botStatus.textContent = 'Проверяем…';
    try {
      const health = await requestRelay(`${relay}/health`, { method: 'GET' });
      if (!health.ok) {
        throw new Error(health.error || 'Сервер отправки не ответил на проверку.');
      }

      if (!site.botLink && health.username) {
        site.botLink = `https://t.me/${health.username}`;
        const linkInput = document.querySelector('[data-site-field="botLink"]');
        if (linkInput) linkInput.value = site.botLink;
      }

      const send = await requestRelay(`${relay}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `Проверка связи с сайтом «${site.siteName || 'Лига школы №149'}»`
        })
      });
      if (!send.ok) {
        throw new Error(send.error || 'Сервер отправки не смог отправить сообщение в Telegram.');
      }

      updateBotStatus();
      markDirty();
      if (ui.botStatus) {
        ui.botStatus.textContent = 'Подключён';
        ui.botStatus.classList.add('ok');
      }
      App.toast(
        health.username ? `Бот @${health.username} подключён` : 'Отправка заявок подключена',
        'ok'
      );
    } catch (error) {
      updateBotStatus();
      if (ui.botStatus) {
        ui.botStatus.textContent = 'Ошибка';
        ui.botStatus.classList.remove('ok');
      }
      App.toast(`Проверка не удалась: ${error.message}`, 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* События                                                             */
  /* ------------------------------------------------------------------ */

  document.querySelectorAll('[data-site-field]').forEach((element) => {
    element.addEventListener('input', () => {
      const key = element.dataset.siteField;
      state.data.site[key] = key === 'rules'
        ? element.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
        : element.value;
      refreshBrand();
      updateBotStatus();
      markDirty();
    });
  });

  ui.list.addEventListener('toggle', (event) => {
    const details = event.target.closest('.editor-tournament');
    if (!details) return;
    if (details.open) state.openIds.add(details.dataset.id);
    else state.openIds.delete(details.dataset.id);
  }, true);

  ui.list.addEventListener('input', (event) => {
    const details = event.target.closest('.editor-tournament');
    if (!details) return;
    const tournament = findTournament(details.dataset.id);
    if (!tournament) return;

    const teamElement = event.target.closest('.editor-team');
    if (teamElement && event.target.dataset.teamField) {
      const team = findTeam(tournament, teamElement.dataset.team);
      if (!team) return;
      const field = event.target.dataset.teamField;
      if (field === 'players') {
        team.players = event.target.value.split(',').map((player) => player.trim()).filter(Boolean);
      } else {
        team[field] = event.target.value;
      }
      markDirty();
      return;
    }

    if (event.target.dataset.tField) {
      const field = event.target.dataset.tField;
      tournament[field] = field === 'startsAt' ? normalizeStart(event.target.value) : event.target.value;
      syncSummary(details, tournament);
      markDirty();
    }
  });

  ui.list.addEventListener('change', (event) => {
    const details = event.target.closest('.editor-tournament');
    if (!details) return;
    const tournament = findTournament(details.dataset.id);
    if (!tournament) return;

    if (event.target.dataset.tField) {
      const field = event.target.dataset.tField;
      tournament[field] = field === 'startsAt' ? normalizeStart(event.target.value) : event.target.value;
      syncSummary(details, tournament);
      markDirty();
      return;
    }

    if (event.target.dataset.score) {
      updateScore(tournament, event.target.closest('.editor-match'), details);
      return;
    }

    if (event.target.dataset.bestof !== undefined) {
      const matchElement = event.target.closest('.editor-match');
      const match = tournament.matches.find((item) => item.id === matchElement.dataset.match);
      if (!match) return;
      match.bestOf = Number(event.target.value);
      markDirty();
    }
  });

  ui.list.addEventListener('click', (event) => {
    const details = event.target.closest('.editor-tournament');
    if (!details) return;
    const tournament = findTournament(details.dataset.id);
    if (!tournament) return;

    const button = event.target.closest('[data-action]');
    if (!button) return;
    const teamElement = event.target.closest('.editor-team');

    switch (button.dataset.action) {
      case 'add-team':
        createTeam(tournament);
        break;
      case 'delete-team': {
        const team = teamElement ? findTeam(tournament, teamElement.dataset.team) : null;
        if (team) removeTeam(tournament, team);
        break;
      }
      case 'build-bracket':
        generateBracket(tournament);
        break;
      case 'reset-bracket':
        resetBracket(tournament);
        break;
      case 'delete-tournament':
        removeTournament(tournament);
        break;
      case 'clear-result': {
        const matchElement = event.target.closest('.editor-match');
        if (matchElement) clearResult(tournament, matchElement, details);
        break;
      }
      default:
        break;
    }
  });

  /* ------------------------------------------------------------------ */
  /* Верхняя панель                                                      */
  /* ------------------------------------------------------------------ */

  function readSaveKey() {
    try {
      return localStorage.getItem(SAVE_KEY) || '';
    } catch {
      return '';
    }
  }

  function rememberSaveKey(value) {
    try {
      localStorage.setItem(SAVE_KEY, value);
    } catch {
      // Приватный режим может запрещать localStorage.
    }
  }

  function forgetSaveKey() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      // ignore
    }
  }

  function ensureSaveKey() {
    let key = readSaveKey();
    if (key) return key;

    const entered = window.prompt('Введите ключ сохранения. Его выдаёт организатор сайта.');
    if (!entered) return '';
    key = entered.trim();
    if (!key) return '';
    rememberSaveKey(key);
    return key;
  }

  async function saveOnline() {
    const site = state.data.site;
    const relay = String(site.relayUrl || '').trim().replace(/\/+$/, '');
    if (!relay) {
      App.toast('Сначала укажите адрес посредника в блоке «Заявки в Telegram»', 'error');
      return;
    }

    const key = ensureSaveKey();
    if (!key) return;

    if (!window.confirm('Опубликовать изменения на сайте? Их сразу увидят все посетители.')) {
      return;
    }

    setStatus('Сохраняем на сайте…', 'is-dirty');
    try {
      const response = await fetch(`${relay}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, data: buildExport() })
      });
      const result = await response.json().catch(() => null);
      if (!result?.ok) {
        if (response.status === 403) forgetSaveKey();
        throw new Error(result?.error || `Сервер ответил кодом ${response.status}.`);
      }

      state.dirty = false;
      clearTimeout(draftTimer);
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      if (ui.banner) ui.banner.hidden = true;
      setStatus('Сохранено на сайте', 'is-saved');
      App.toast('Изменения сохранены на сайте', 'ok');
    } catch (error) {
      setStatus('Не удалось сохранить на сайте', 'is-dirty');
      App.toast(`Не удалось сохранить: ${error.message}`, 'error');
    }
  }

  function downloadJson() {
    const json = JSON.stringify(buildExport(), null, 2);
    const blob = new Blob([`${json}\n`], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'site.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    saveDraft();
    App.toast('site.json скачан', 'ok');
  }

  async function copyJson() {
    const json = JSON.stringify(buildExport(), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      App.toast('JSON скопирован', 'ok');
    } catch {
      App.toast('Не удалось скопировать JSON', 'error');
    }
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || '{}'));
        if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tournaments)) {
          throw new Error('В файле нет массива tournaments');
        }
        state.data = normalizeData(raw);
        state.openIds = new Set(state.data.tournaments.slice(0, 1).map((tournament) => tournament.id));
        renderSiteForm();
        renderTournaments();
        markDirty();
        App.toast('Данные импортированы', 'ok');
      } catch (error) {
        App.toast(`Не удалось импортировать: ${error.message}`, 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    const action = button?.dataset.action;
    if (!action) return;

    switch (action) {
      case 'download':
        downloadJson();
        break;
      case 'save-online':
        saveOnline();
        break;
      case 'copy-json':
        copyJson();
        break;
      case 'import':
        ui.importInput.click();
        break;
      case 'add-tournament':
        createTournament();
        break;
      case 'reset-draft':
        resetToPublished();
        break;
      case 'test-bot':
        testBot();
        break;
      case 'refresh-applications':
        loadApplications({ silent: false });
        break;
      case 'connect-applications':
        if (ensureSaveKey()) loadApplications({ silent: false });
        break;
      case 'accept-application':
        decideApplication(button.dataset.appId, 'accept');
        break;
      case 'reject-application':
        decideApplication(button.dataset.appId, 'reject');
        break;
      case 'delete-application':
        removeApplication(button.dataset.appId);
        break;
      case 'logout':
        try {
          sessionStorage.removeItem(AUTH_KEY);
        } catch {
          // ignore
        }
        location.reload();
        break;
      default:
        break;
    }
  });

  ui.importInput.addEventListener('change', () => {
    const file = ui.importInput.files?.[0];
    if (file) importJson(file);
    ui.importInput.value = '';
  });

  ui.tabs.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (!button) return;
    state.view = button.dataset.view;
    ui.tabs.querySelectorAll('button').forEach((item) => item.classList.toggle('is-active', item === button));
    ui.viewSite.hidden = state.view !== 'site';
    ui.viewTournaments.hidden = state.view !== 'tournaments';
    ui.viewApplications.hidden = state.view !== 'applications';
    if (state.view === 'applications') loadApplications({ silent: false });
  });

  async function resetToPublished() {
    if (!window.confirm('Вернуть данные, которые сейчас опубликованы на сайте? Черновик в браузере будет удалён.')) return;
    localStorage.removeItem(STORAGE_KEY);
    try {
      const raw = await App.loadData(true);
      state.data = normalizeData(raw);
      state.openIds = new Set(state.data.tournaments.slice(0, 1).map((tournament) => tournament.id));
      renderSiteForm();
      renderTournaments();
      ui.banner.hidden = true;
      setStatus('Опубликованные данные загружены');
      App.toast('Черновик сброшен', 'ok');
    } catch (error) {
      App.toast(`Не удалось загрузить данные: ${error.message}`, 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Вход и старт                                                        */
  /* ------------------------------------------------------------------ */

  let editorStarted = false;

  function showLogin() {
    document.body.classList.add('is-locked');
    if (ui.loginError) ui.loginError.textContent = '';
    if (ui.password) {
      ui.password.value = '';
      window.setTimeout(() => ui.password.focus(), 60);
    }
  }

  async function startEditor() {
    if (editorStarted) return;
    editorStarted = true;

    try {
      const draft = readDraft();
      const raw = draft || await App.loadData(true);

      state.data = normalizeData(raw);
      if (!state.data.tournaments.length) {
        state.data.tournaments = [
          normalizeTournament({ name: 'Турнир по CS 2', game: 'cs', status: 'open', description: '' }),
          normalizeTournament({ name: 'Кубок по Dota 2', game: 'dota', status: 'open', description: '' })
        ];
      }
      state.openIds = new Set(state.data.tournaments.slice(0, 1).map((tournament) => tournament.id));

      renderSiteForm();
      renderTournaments();

      if (draft) {
        ui.banner.hidden = false;
        state.dirty = true;
        setStatus('Открыт черновик из браузера', 'is-dirty');
      } else {
        setStatus('Опубликованные данные загружены');
      }
      state.initialized = true;
      updateApplicationsBadge();
      renderApplications();
      if (readSaveKey()) loadApplications({ silent: true });
      startApplicationsPolling();
    } catch (error) {
      ui.list.innerHTML = `<div class="editor-empty">Не удалось загрузить data/site.json: ${esc(error.message)}</div>`;
      setStatus('Ошибка загрузки', 'is-dirty');
    }
  }

  ui.loginForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = ui.password?.value || '';

    if (passwordHash(value) !== ADMIN_PASSWORD_HASH) {
      if (ui.loginError) ui.loginError.textContent = 'Неверный пароль';
      ui.password?.select();
      return;
    }

    rememberAuthentication();
    if (ui.loginError) ui.loginError.textContent = '';
    if (ui.password) ui.password.value = '';
    document.body.classList.remove('is-locked');
    startEditor();
  });

  if (isAuthenticated()) {
    document.body.classList.remove('is-locked');
    startEditor();
  } else {
    showLogin();
  }
})();
