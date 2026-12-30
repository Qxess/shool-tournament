/* Редактор статического site.json: тексты, турниры, команды и сетки. */
(function () {
  // Доступ к чистым функциям редактора из node-тестов (в браузере флага нет).
  if (typeof window !== 'undefined' && window.__SA_EDITOR_TEST__) {
    window.__SA_EDITOR_TEST__.api = {
      normalizeTournament,
      recalc,
      computeGroupStandings,
      collapseByeRounds,
      groupTeamIds,
      applyGroupTeams,
      isGroupPlayoffMatch,
      isAutoOverrideMatch,
      resolveBracketConfig,
      buildBracket,
      nextBracketSize,
      isGroupFormatCount,
      changeMatchTeam,
      playersMarkup
    };
    return;
  }

  const STORAGE_KEY = 'sa_static_editor_v1';
  // Адрес API авторизации на Cloudflare Worker (тот же домен, что и сайт).
  // Пароль, сессии и ключ сохранения живут только на сервере.
  const API_BASE = '/api';
  // Старые ключи клиентской авторизации: удаляем, чтобы не оставались в браузере.
  const LEGACY_KEYS = ['sa_save_key', 'sa_admin_auth'];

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
    footerNote: 'Внутренние турниры школы №149, Красноярск. Организатор свяжется с капитаном команды.'
  };

  const state = {
    data: null,
    view: 'site',
    openIds: new Set(),
    builders: new Map(),
    initialized: false,
    dirty: false,
    applications: [],
    pendingCount: 0,
    applicationsLoaded: false,
    applicationsLoading: false,
    applicationsError: '',
    authenticated: false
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

  function sweepLegacyKeys() {
    try {
      for (const key of LEGACY_KEYS) {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      }
    } catch {
      // Приватный режим может запрещать хранилище — не страшно.
    }
  }

  function apiUrl(path) {
    return `${API_BASE}${path}`;
  }

  /**
   * Запрос к API авторизации на Cloudflare Worker.
   * Cookie сессии HttpOnly, поэтому браузер отправляет её сам (credentials).
   * Заголовок X-Admin-Request — обязательная защита от CSRF для POST.
   */
  async function apiRequest(path, { method = 'GET', body, auth = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-Admin-Request'] = '1';
    }

    let response;
    try {
      response = await fetch(apiUrl(path), {
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {})
      });
    } catch {
      const error = new Error('сервер авторизации недоступен. Проверьте подключение к интернету.');
      error.network = true;
      throw error;
    }

    const result = await response.json().catch(() => null);
    if (!result || typeof result !== 'object') {
      const error = new Error(`сервер авторизации ответил кодом ${response.status}.`);
      error.status = response.status;
      throw error;
    }

    if (response.status === 401 && auth) {
      handleSessionLost();
    }

    if (!response.ok || result.ok === false) {
      const error = new Error(result.error || `сервер ответил кодом ${response.status}.`);
      error.status = response.status;
      error.code = result.code;
      error.result = result;
      throw error;
    }

    return result;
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

  function isGroupMatch(match) {
    return Boolean(match && match.stage === 'group');
  }

  function isThirdPlaceMatch(match) {
    return Boolean(match && match.stage === 'third-place');
  }

  function winnerOf(match) {
    if (!match || !match.winnerId) return null;
    return match.winnerId === match.team1Id || match.winnerId === match.team2Id
      ? match.winnerId
      : null;
  }

  function loserOf(match) {
    const winner = winnerOf(match);
    if (!winner) return null;
    return winner === match.team1Id ? match.team2Id || null : match.team1Id || null;
  }

  function hasGroupStage(tournament) {
    return Boolean(tournament && Array.isArray(tournament.matches) && tournament.matches.some(isGroupMatch));
  }

  // Первый раунд плей-офф группового турнира (для 12 команд — 1/4 финала).
  // Только в нём разрешён ручной выбор команд поверх автоматических слотов.
  function isGroupPlayoffMatch(tournament, match) {
    return Boolean(
      tournament
      && hasGroupStage(tournament)
      && match
      && match.round === 1
      && !isGroupMatch(match)
      && !isThirdPlaceMatch(match)
    );
  }

  // Матч, у которого слоты заполняются автоматически по сетке:
  // все раунды плей-офф (включая 1/4, полуфиналы, финал и матч за 3-е место)
  // и первый раунд плей-офф группового турнира. Ручной выбор в таком матче
  // закрепляется флагами manualTeam1/2 и сохраняется при пересчёте.
  function isAutoOverrideMatch(match) {
    return Boolean(match && !isGroupMatch(match) && (Number(match.round) || 0) >= 1);
  }

  // Групповой формат для чисел команд, не кратных 8, где из групп по 3
  // выходит ровно степень двойки команд: 3, 6 и 12 команд.
  function usesGroupStage(teamCount) {
    const count = Number(teamCount) || 0;
    if (count < 3 || count % 8 === 0 || count % 3 !== 0) return false;
    const qualifiers = (count / 3) * 2;
    return (qualifiers & (qualifiers - 1)) === 0;
  }

  // Групповой формат можно выбрать вручную и для 24 команд (8 групп по 3,
  // 16 выходят в плей-офф). Автовыбор по-прежнему оставляет 24 командам
  // олимпийскую сетку.
  function isGroupFormatCount(teamCount) {
    const count = Number(teamCount) || 0;
    if (count < 3 || count > 32 || count % 3 !== 0) return false;
    const qualifiers = (count / 3) * 2;
    return (qualifiers & (qualifiers - 1)) === 0;
  }

  function nextBracketSize(teamCount) {
    let size = 2;
    while (size < (Number(teamCount) || 0)) size *= 2;
    return size;
  }

  function computeGroupStandings(matches) {
    const list = (Array.isArray(matches) ? matches : [])
      .filter(isGroupMatch)
      .slice()
      .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
    const labels = Array.from(new Set(list.map((match) => String(match.group || 'A')))).sort();
    const result = new Map();

    for (const label of labels) {
      const groupMatches = list.filter((match) => String(match.group || 'A') === label);
      const order = [];
      const stats = new Map();
      const ensure = (teamId) => {
        if (!teamId) return null;
        if (!stats.has(teamId)) {
          stats.set(teamId, {
            teamId,
            wins: 0,
            losses: 0,
            diff: 0,
            scoreFor: 0,
            order: order.length
          });
          order.push(teamId);
        }
        return stats.get(teamId);
      };

      for (const match of groupMatches) {
        ensure(match.team1Id);
        ensure(match.team2Id);
      }

      let sawPair = false;
      let complete = true;
      for (const match of groupMatches) {
        if (!match.team1Id || !match.team2Id) continue;
        sawPair = true;
        const validWinner = match.winnerId === match.team1Id || match.winnerId === match.team2Id;
        if (!validWinner) {
          complete = false;
          continue;
        }
        const first = stats.get(match.team1Id);
        const second = stats.get(match.team2Id);
        if (match.winnerId === match.team1Id) {
          first.wins += 1;
          second.losses += 1;
        } else {
          second.wins += 1;
          first.losses += 1;
        }
        const score1 = Number.isFinite(match.score1) ? match.score1 : 0;
        const score2 = Number.isFinite(match.score2) ? match.score2 : 0;
        first.diff += score1 - score2;
        second.diff += score2 - score1;
        first.scoreFor += score1;
        second.scoreFor += score2;
      }

      if (!sawPair) complete = false;
      const sorted = order
        .map((teamId) => stats.get(teamId))
        .sort((a, b) => (
          b.wins - a.wins
          || b.diff - a.diff
          || b.scoreFor - a.scoreFor
          || a.order - b.order
        ));

      result.set(label, {
        label,
        teams: sorted,
        complete,
        qualifiers: complete
          ? [sorted[0]?.teamId ?? null, sorted[1]?.teamId ?? null]
          : [null, null]
      });
    }

    return result;
  }

  function groupQualifierSlots(standings) {
    const labels = Array.from(standings.keys()).sort();
    const groupCount = labels.length;
    if (!groupCount) return [];
    return seedOrder(groupCount * 2).map((seed) => {
      if (seed <= groupCount) {
        return standings.get(labels[seed - 1])?.qualifiers?.[0] ?? null;
      }
      const entry = standings.get(labels[seed - groupCount - 1]);
      return entry?.qualifiers?.[1] ?? null;
    });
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

    const groups = matches.some(isGroupMatch);
    const clearInvalid = (match) => {
      if (match.winnerId && match.winnerId !== match.team1Id && match.winnerId !== match.team2Id) {
        match.winnerId = null;
        match.score1 = null;
        match.score2 = null;
      }
      if (
        groups
        && isGroupMatch(match)
        && (!match.team1Id || !match.team2Id)
        && (match.winnerId || match.score1 !== null || match.score2 !== null)
      ) {
        match.winnerId = null;
        match.score1 = null;
        match.score2 = null;
      }
    };

    // Первый раунд: группы или обычные пары с bye.
    for (let index = 0; index < (roundSizes[0] || 0); index += 1) {
      const match = byKey.get(`0:${index}`);
      if (!match) continue;
      // В группах и первом раунде олимпийской сетки ручных флагов нет:
      // участники задаются напрямую.
      if (match.manualTeam1) match.manualTeam1 = false;
      if (match.manualTeam2) match.manualTeam2 = false;
      clearInvalid(match);
      if (!groups && !match.winnerId) {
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

    for (let round = 1; round <= maxRound; round += 1) {
      const count = roundSizes[round] || 0;

      if (groups && round === 1) {
        const autoSlots = groupQualifierSlots(computeGroupStandings(matches));
        const positional = [];
        for (let index = 0; index < count; index += 1) {
          const match = byKey.get(`1:${index}`);
          if (!match || isThirdPlaceMatch(match)) continue;
          positional.push(
            { match, value: 'team1Id', flag: 'manualTeam1', autoPos: index * 2 },
            { match, value: 'team2Id', flag: 'manualTeam2', autoPos: index * 2 + 1 }
          );
        }

        const previous = positional.map((slot) => slot.match[slot.value] || null);
        const used = new Set();
        const manual = new Map();

        // Ручной выбор из редактора имеет приоритет над автослотами.
        // Некорректный или повторяющийся ручной выбор снимаем.
        positional.forEach((slot, position) => {
          if (!slot.match[slot.flag]) return;
          const teamId = slot.match[slot.value] || null;
          if (!teamId || used.has(teamId)) {
            slot.match[slot.flag] = false;
            return;
          }
          used.add(teamId);
          manual.set(position, teamId);
        });

        // Остальные слоты заполняем по итогам групп, не допуская дублей.
        // Сначала резервируем «родной» автослот за каждым незакреплённым
        // матчем, чтобы ручной выбор не сдвигал чужие слоты цепочкой.
        const assigned = new Map();
        const pending = [];
        positional.forEach((slot, position) => {
          if (manual.has(position)) {
            assigned.set(position, manual.get(position));
            return;
          }
          const direct = autoSlots[slot.autoPos] ?? null;
          if (!direct) {
            assigned.set(position, null);
            return;
          }
          if (!used.has(direct)) {
            used.add(direct);
            assigned.set(position, direct);
          } else {
            pending.push({ slot, position });
          }
        });

        pending.forEach(({ slot, position }) => {
          const candidate = autoSlots.find((item) => item && !used.has(item)) ?? null;
          if (candidate) used.add(candidate);
          assigned.set(position, candidate);
        });

        positional.forEach((slot, position) => {
          slot.match[slot.value] = assigned.get(position) ?? null;
        });

        positional.forEach((slot, position) => {
          if ((slot.match[slot.value] || null) !== previous[position]) {
            clearMatchResult(slot.match);
          }
        });

        for (let index = 0; index < count; index += 1) {
          const match = byKey.get(`1:${index}`);
          if (!match || isThirdPlaceMatch(match)) continue;
          clearInvalid(match);
        }
        continue;
      }

      // Остальные раунды: авто-победители предыдущих матчей (или проигравшие
      // полуфиналов для матча за 3-е место) + ручные закрепления слотов.
      const roundMatches = [];
      for (let index = 0; index < count; index += 1) {
        const match = byKey.get(`${round}:${index}`);
        if (match) roundMatches.push(match);
      }

      const slots = [];
      const autoPool = [];
      for (const match of roundMatches) {
        if (isGroupMatch(match)) continue;
        let auto1;
        let auto2;
        if (isThirdPlaceMatch(match)) {
          auto1 = loserOf(byKey.get(`${round - 1}:0`));
          auto2 = loserOf(byKey.get(`${round - 1}:1`));
        } else {
          const previousA = byKey.get(`${round - 1}:${match.index * 2}`);
          const previousB = byKey.get(`${round - 1}:${match.index * 2 + 1}`);
          auto1 = previousA?.winnerId ?? null;
          auto2 = previousB?.winnerId ?? null;
        }
        autoPool.push(auto1, auto2);
        slots.push(
          { match, valueKey: 'team1Id', flagKey: 'manualTeam1', auto: auto1 },
          { match, valueKey: 'team2Id', flagKey: 'manualTeam2', auto: auto2 }
        );
      }

      const previous = slots.map((slot) => slot.match[slot.valueKey] || null);
      const used = new Set();
      const pinned = new Set();

      // Ручной выбор имеет приоритет; некорректный или повторяющийся снимаем.
      for (const slot of slots) {
        if (!slot.match[slot.flagKey]) continue;
        const teamId = slot.match[slot.valueKey] || null;
        if (!teamId || used.has(teamId)) {
          slot.match[slot.flagKey] = false;
          continue;
        }
        used.add(teamId);
        pinned.add(slot);
      }

      // Автослоты заполняем без дублей. Если команду автослота занял ручной
      // слот в другом матче этого раунда, отдаём освободившуюся команду из
      // общего пула автослотов (это сохраняет обмен командами местами).
      for (const slot of slots) {
        if (pinned.has(slot)) continue;
        let value = slot.auto;
        if (value && used.has(value)) {
          value = autoPool.find((teamId) => teamId && !used.has(teamId)) ?? null;
        }
        if (value) used.add(value);
        slot.match[slot.valueKey] = value;
      }

      slots.forEach((slot, position) => {
        if ((slot.match[slot.valueKey] || null) !== previous[position]) {
          clearMatchResult(slot.match);
        }
      });

      for (const match of roundMatches) {
        if (isGroupMatch(match)) continue;
        clearInvalid(match);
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

  // Сколько разных команд реально осталось в сетке (без матча за 3-е место).
  function bracketTeamCount(tournament) {
    const ids = new Set();
    for (const match of tournament.matches || []) {
      if (isThirdPlaceMatch(match)) continue;
      if (match.team1Id) ids.add(match.team1Id);
      if (match.team2Id) ids.add(match.team2Id);
    }
    return ids.size;
  }

  // Если турнир уменьшился (например, удалили команду), первый раунд может
  // стать полностью «проходным». Убираем его: участники уже стоят в
  // следующем раунде, а сетка должна соответствовать числу команд —
  // 8 команд играют с четверть-финала, а не с 1/8.
  function collapseByeRounds(tournament) {
    if (hasGroupStage(tournament)) return false;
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

    // Матч за 3-е место нужен только при двух полуфиналах, то есть когда
    // в сетке осталось минимум 4 команды.
    if (bracketTeamCount(tournament) < 4 && tournament.matches.some(isThirdPlaceMatch)) {
      tournament.matches = tournament.matches.filter((match) => !isThirdPlaceMatch(match));
      recalc(tournament);
      changed = true;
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
    const normalized = {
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
    if (match?.stage === 'group') {
      normalized.stage = 'group';
      normalized.group = String(match?.group || 'A').trim().toUpperCase().slice(0, 2) || 'A';
    } else if (isThirdPlaceMatch(match)) {
      normalized.stage = 'third-place';
    }
    if (match?.manualTeam1) normalized.manualTeam1 = true;
    if (match?.manualTeam2) normalized.manualTeam2 = true;
    return normalized;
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
    // Старые поля прямой отправки в Telegram в браузере не нужны.
    delete site.botToken;
    delete site.botChatId;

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
          winnerId: match.winnerId || null,
          ...(match.stage === 'group'
            ? { stage: 'group', group: match.group || 'A' }
            : (isThirdPlaceMatch(match) ? { stage: 'third-place' } : {})),
          ...(match.manualTeam1 ? { manualTeam1: true } : {}),
          ...(match.manualTeam2 ? { manualTeam2: true } : {})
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

  function playerRowMarkup(player, index) {
    return `
      <div class="editor-player" data-player-row>
        <span class="editor-player__num">${index + 1}</span>
        <input class="input editor-player__input"
               data-player-index="${index}"
               value="${esc(player)}"
               placeholder="Фамилия Имя (класс)"
               maxlength="80"
               aria-label="Игрок ${index + 1}">
        <button class="btn btn--ghost btn--sm editor-player__remove"
                type="button"
                data-action="remove-player"
                data-player-index="${index}"
                title="Удалить игрока">×</button>
      </div>`;
  }

  function playersMarkup(team) {
    const players = Array.isArray(team.players) ? team.players : [];
    const canAdd = players.length < 10;
    return `
      <div class="field editor-team__players">
        <label>Игроки · ${players.length}${canAdd ? '' : ' · максимум 10'}</label>
        <div class="editor-player-list">
          ${players.length
            ? players.map(playerRowMarkup).join('')
            : '<div class="editor-player-empty">Состав пока пуст — добавьте первого игрока.</div>'}
        </div>
        <button class="btn btn--ghost btn--sm" type="button" data-action="add-player" ${canAdd ? '' : 'disabled'}>
          + Добавить игрока
        </button>
      </div>`;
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
          ${playersMarkup(team)}
        </div>
      </div>`;
  }

  // Перерисовывает только список игроков команды, не трогая остальные поля.
  function rerenderPlayers(teamElement, team) {
    if (!teamElement) return;
    const current = teamElement.querySelector('.editor-team__players');
    if (!current) return;
    const holder = document.createElement('div');
    holder.innerHTML = playersMarkup(team).trim();
    const next = holder.firstElementChild;
    if (next) current.replaceWith(next);
  }

  function matchTeamMarkup(tournament, match, slotNumber, team, editable) {
    const emptyName = () => {
      if (isGroupMatch(match) || match.round !== 0) return 'Ожидает соперника';
      return 'Свободный слот';
    };
    if (!editable) {
      const rightClass = slotNumber === 2 ? ' editor-match__team--right' : '';
      return `<div class="editor-match__team${rightClass} ${team ? '' : 'is-empty'}" title="${esc(team?.name || emptyName())}">${esc(team?.name || emptyName())}</div>`;
    }

    const autoSlot = isAutoOverrideMatch(match);
    const manualKey = slotNumber === 1 ? 'manualTeam1' : 'manualTeam2';
    const manual = autoSlot && Boolean(match[manualKey]);
    const currentId = slotNumber === 1 ? match.team1Id : match.team2Id;
    const autoName = team?.name || 'не определена';

    let emptyLabel;
    if (autoSlot) {
      emptyLabel = manual ? '— Вернуть авто —' : `— Авто: ${autoName} —`;
    } else {
      emptyLabel = isGroupMatch(match) ? '— Не выбрано —' : '— Свободный слот —';
    }
    const emptySelected = autoSlot ? !manual : !currentId;
    const options = tournament.teams.map((item) => `
      <option value="${esc(item.id)}" ${!emptySelected && item.id === currentId ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
    const classes = [
      'select',
      'editor-match__team',
      'editor-match__team--select',
      slotNumber === 2 ? 'editor-match__team--right' : '',
      team ? '' : 'is-empty',
      autoSlot && manual ? 'is-manual' : ''
    ].filter(Boolean).join(' ');
    const manualNote = autoSlot ? (manual ? ' · выбрано вручную' : ' · автоматически') : '';
    return `
      <select class="${classes}"
              data-team-slot="${slotNumber}"
              aria-label="Команда ${slotNumber === 1 ? 'слева' : 'справа'}"
              title="${esc((team?.name || emptyName()) + manualNote)}">
        <option value="" ${emptySelected ? 'selected' : ''}>${esc(emptyLabel)}</option>
        ${options}
      </select>`;
  }

  function matchMarkup(tournament, match) {
    const team1 = findTeam(tournament, match.team1Id);
    const team2 = findTeam(tournament, match.team2Id);
    const winner = findTeam(tournament, match.winnerId);
    // Редактировать можно любой матч сетки: группы, 1/4, полуфиналы,
    // финал и матч за 3-е место. Ручной выбор хранится в manualTeam1/2.
    const editable = true;
    const score1 = match.score1 === null ? '' : match.score1;
    const score2 = match.score2 === null ? '' : match.score2;
    const hasResult = match.score1 !== null || match.score2 !== null;
    const status = App.matchState(match);
    const thirdClass = isThirdPlaceMatch(match) ? ' editor-match--third' : '';

    return `
      <article class="editor-match${thirdClass}" data-match="${esc(match.id)}">
        ${isThirdPlaceMatch(match) ? '<div class="editor-match__label">Матч за 3-е место</div>' : ''}
        <div class="editor-match__row">
          ${matchTeamMarkup(tournament, match, 1, team1, editable)}
          <input class="input editor-score" type="number" min="0" max="9" inputmode="numeric" data-score="1" value="${score1}" aria-label="Счёт первой команды">
          <span class="editor-match__sep">:</span>
          <input class="input editor-score" type="number" min="0" max="9" inputmode="numeric" data-score="2" value="${score2}" aria-label="Счёт второй команды">
          ${matchTeamMarkup(tournament, match, 2, team2, editable)}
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

    if (hasGroupStage(tournament)) {
      const standings = computeGroupStandings(tournament.matches);
      const labels = Array.from(standings.keys()).sort();
      const groupMatches = tournament.matches
        .filter(isGroupMatch)
        .slice()
        .sort((a, b) => a.index - b.index);

      const groupColumns = labels.map((label) => {
        const entry = standings.get(label);
        const list = groupMatches.filter((match) => String(match.group || 'A') === label);
        const rows = entry.teams.map((row, index) => {
          const team = findTeam(tournament, row.teamId);
          const qualify = index < 2 && entry.complete;
          return `
            <div class="editor-standing${qualify ? ' is-qualify' : ''}">
              <span class="editor-standing__place">${index + 1}</span>
              <span class="editor-standing__name" title="${esc(team?.name || '')}">${esc(team?.name || '—')}</span>
              <span class="editor-standing__wins">${row.wins} ${App.plural(row.wins, 'победа', 'победы', 'побед')}</span>
            </div>`;
        }).join('');
        return `
          <div class="editor-round editor-group" data-group="${esc(label)}">
            <div class="editor-round__title">Группа ${esc(label)}</div>
            <div class="editor-round__matches">
              ${list.map((match) => matchMarkup(tournament, match)).join('')}
            </div>
            ${entry.teams.length ? `<div class="editor-standings">
              <div class="editor-standings__title">${entry.complete ? 'Топ-2 выходят в плей-офф' : 'Положение в группе'}</div>
              ${rows}
            </div>` : ''}
          </div>`;
      }).join('');

      const playoffColumns = [];
      for (let round = 1; round <= maxRound; round += 1) {
        const list = tournament.matches
          .filter((match) => match.round === round && !isGroupMatch(match))
          .slice()
          .sort((a, b) => a.index - b.index);
        if (!list.length) continue;
        playoffColumns.push({ list, title: App.roundTitleFor(round, maxRound) });
      }

      return `<div class="editor-bracket editor-bracket--groups">${groupColumns}${playoffColumns.map((column) => `
        <div class="editor-round editor-round--playoff">
          <div class="editor-round__title">${esc(column.title)}</div>
          <div class="editor-round__matches">
            ${column.list.map((match) => matchMarkup(tournament, match)).join('')}
          </div>
        </div>`).join('')}</div>`;
    }

    const columns = [];
    for (let round = 0; round <= maxRound; round += 1) {
      const list = tournament.matches
        .filter((match) => match.round === round)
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

  function builderFor(tournament) {
    if (!state.builders) state.builders = new Map();
    if (!state.builders.has(tournament.id)) {
      state.builders.set(tournament.id, {
        format: 'auto',
        size: 'auto',
        fill: 'seeded',
        third: true
      });
    }
    return state.builders.get(tournament.id);
  }

  function builderUsesGroups(tournament, builder = builderFor(tournament)) {
    const count = tournament.teams.length;
    if (builder.format === 'groups') return true;
    return builder.format === 'auto' && usesGroupStage(count);
  }

  function builderMarkup(tournament) {
    const builder = builderFor(tournament);
    const count = tournament.teams.length;
    const canGroups = isGroupFormatCount(count);
    const groupMode = builderUsesGroups(tournament, builder);
    const needed = nextBracketSize(Math.max(2, count));
    const groupLabel = canGroups
      ? 'Группы по 3 + плей-офф'
      : 'Группы по 3 + плей-офф (нужно 3, 6, 12 или 24 команды)';
    return `
      <div class="editor-builder" data-builder>
        <div class="field">
          <label>Вид сетки</label>
          <select class="select" data-build="format">
            ${selectOptions(['auto', 'olympic', 'groups'], builder.format, {
              auto: 'Авто (по числу команд)',
              olympic: 'Олимпийская (на выбывание)',
              groups: groupLabel
            })}
          </select>
        </div>
        <div class="field">
          <label>Размер олимпийской сетки</label>
          <select class="select" data-build="size" ${groupMode ? 'disabled' : ''}>
            ${selectOptions(['auto', '2', '4', '8', '16', '32'], builder.size, {
              auto: `Авто (${needed})`,
              2: '2 команды (только финал)',
              4: '4 команды',
              8: '8 команд',
              16: '16 команд',
              32: '32 команды'
            })}
          </select>
        </div>
        <div class="field">
          <label>Заполнение командами</label>
          <select class="select" data-build="fill" ${groupMode ? 'disabled' : ''}>
            ${groupMode
              ? selectOptions(['seeded', 'shuffle'], builder.fill === 'shuffle' ? 'shuffle' : 'seeded', {
                seeded: 'По сеянию',
                shuffle: 'Случайная жеребьёвка'
              })
              : selectOptions(['seeded', 'shuffle', 'manual'], builder.fill, {
                seeded: 'По сеянию',
                shuffle: 'Случайная жеребьёвка',
                manual: 'Пустые слоты — расставить вручную'
              })}
          </select>
        </div>
        <div class="field">
          <label>Матч за 3-е место</label>
          <label class="editor-check">
            <input type="checkbox" data-build="third" ${builder.third ? 'checked' : ''}>
            <span>Проводить</span>
          </label>
        </div>
      </div>`;
  }

  // Перерисовывает только настройки сборки, чтобы сразу показать
  // недоступные для выбранного вида поля.
  function rerenderBuilder(details, tournament) {
    const current = details.querySelector('[data-builder]');
    if (!current) return;
    const holder = document.createElement('div');
    holder.innerHTML = builderMarkup(tournament).trim();
    const next = holder.firstElementChild;
    if (next) current.replaceWith(next);
  }

  function tournamentMetaText(tournament) {
    const dateText = tournament.startsAt ? ` · ${startLabel(tournament.startsAt)}` : '';
    if (hasGroupStage(tournament)) {
      const groups = new Set(tournament.matches.filter(isGroupMatch).map((match) => match.group || 'A')).size;
      return `${tournament.teams.length} ${App.pluralTeams(tournament.teams.length)} · ${groups} ${App.plural(groups, 'группа', 'группы', 'групп')} по 3 + плей-офф${dateText}`;
    }
    return tournament.matches.length
      ? `${tournament.teams.length} ${App.pluralTeams(tournament.teams.length)} · сетка на ${tournament.size || '—'}${dateText}`
      : `${tournament.teams.length} ${App.pluralTeams(tournament.teams.length)} · сетка не собрана${dateText}`;
  }

  function tournamentMarkup(tournament) {
    const isOpen = state.openIds.has(tournament.id);
    const summaryMeta = tournamentMetaText(tournament);
    const bracketNote = 'Команды можно менять в любом матче — в группах, 1/4 финала, полуфиналах, финале и матче за 3-е место. Ручной выбор закрепляется за слотом и сохраняется при пересчёте, пункт «Вернуть авто» возвращает автоматический расчёт. Смена участника сбрасывает результат этого матча и зависимых следующих раундов. Вид сетки, размер, жеребьёвку и матч за 3-е место можно выбрать перед сборкой; «Пустые слоты» создают сетку, которую вы заполняете вручную.';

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
          ${builderMarkup(tournament)}
          <div class="editor-bracket-slot">
            <div class="editor-bracket-note">${esc(bracketNote)}</div>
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

    if (!state.authenticated) {
      ui.applicationsList.innerHTML = '<div class="editor-empty">Войдите как администратор, чтобы увидеть заявки.</div>';
      return;
    }

    if (!state.applicationsLoaded && !state.applications.length) {
      ui.applicationsList.innerHTML = `<div class="editor-empty">${esc(message || state.applicationsError || 'Загружаем заявки…')}</div>`;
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
    if (!state.authenticated) {
      renderApplications();
      return;
    }
    if (state.applicationsLoading) return;

    state.applicationsLoading = true;
    try {
      const result = await apiRequest('/applications', { method: 'POST', body: { action: 'list' } });
      state.applicationsError = '';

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
      if (error.status === 401) return;
      state.applicationsError = `Не удалось загрузить заявки: ${error.message}`;
      if (!silent) App.toast(state.applicationsError, 'error');
      if (!state.applicationsLoaded) {
        renderApplications(state.applicationsError);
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

    setApplicationBusy(id, true);
    try {
      const result = await apiRequest('/applications', { method: 'POST', body: { action, id } });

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
      if (error.status === 401) return;
      App.toast(`Не удалось обработать заявку: ${error.message}`, 'error');
      setApplicationBusy(id, false);
      loadApplications({ silent: true });
    }
  }

  async function removeApplication(id) {
    const application = state.applications.find((item) => item.id === id);
    if (!application) return;
    if (!window.confirm(`Удалить заявку «${application.teamName}» из списка? Команда в турнире останется.`)) return;

    setApplicationBusy(id, true);
    try {
      const result = await apiRequest('/applications', { method: 'POST', body: { action: 'delete', id } });

      state.applications = Array.isArray(result.applications) ? result.applications : [];
      state.pendingCount = Number(result.pendingCount) || 0;
      renderApplications();
      updateApplicationsBadge();
      App.toast('Заявка удалена из списка', 'ok');
    } catch (error) {
      if (error.status === 401) return;
      App.toast(`Не удалось удалить заявку: ${error.message}`, 'error');
      setApplicationBusy(id, false);
    }
  }

  let applicationsPollingStarted = false;

  function startApplicationsPolling() {
    if (applicationsPollingStarted) return;
    applicationsPollingStarted = true;
    applicationsTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && state.authenticated && state.initialized) {
        loadApplications({ silent: true });
      }
    }, 25000);

    window.addEventListener('focus', () => {
      if (state.authenticated && state.initialized) loadApplications({ silent: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.authenticated && state.initialized) {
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
      if (match.team1Id === team.id) {
        match.team1Id = null;
        match.manualTeam1 = false;
      }
      if (match.team2Id === team.id) {
        match.team2Id = null;
        match.manualTeam2 = false;
      }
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

  function shuffleTeams(list) {
    for (let index = list.length - 1; index > 0; index -= 1) {
      const other = Math.floor(Math.random() * (index + 1));
      [list[index], list[other]] = [list[other], list[index]];
    }
    return list;
  }

  function resolveBracketConfig(tournament, config = {}) {
    const count = (tournament.teams || []).length;
    if (count < 2) return { error: 'Для сетки нужно минимум две команды' };
    if (count > 32) return { error: 'Максимум 32 команды в одной сетке' };

    const requested = ['auto', 'olympic', 'groups'].includes(config.format) ? config.format : 'auto';
    const format = requested === 'groups' || (requested === 'auto' && usesGroupStage(count))
      ? 'groups'
      : 'olympic';
    if (format === 'groups' && !isGroupFormatCount(count)) {
      return { error: `Групповой формат доступен для 3, 6, 12 или 24 команд, а сейчас команд: ${count}` };
    }

    let size = null;
    if (format === 'olympic') {
      const needed = nextBracketSize(count);
      const requestedSize = String(config.size || 'auto');
      size = requestedSize === 'auto' ? needed : Number(requestedSize);
      if (![2, 4, 8, 16, 32].includes(size)) size = needed;
      if (size < count) {
        return { error: `В сетке на ${size} мест не хватит места для ${count} команд. Выберите размер ${needed} или больше.` };
      }
    }

    const fill = ['seeded', 'shuffle', 'manual'].includes(config.fill)
      ? config.fill
      : (config.shuffle ? 'shuffle' : 'seeded');
    if (format === 'groups' && fill === 'manual') {
      return { error: 'Для групп выберите «По сеянию» или «Случайная жеребьёвка»: команды распределяются по группам автоматически.' };
    }

    return { format, size, fill, third: config.third !== false };
  }

  // Чистая сборка сетки по настройкам (без обращения к DOM).
  // config: { format: 'auto'|'olympic'|'groups', size: 'auto'|'2'|'4'|'8'|'16'|'32',
  //           fill: 'seeded'|'shuffle'|'manual', third: boolean }
  function buildBracket(tournament, config = {}) {
    const resolved = resolveBracketConfig(tournament, config || {});
    if (resolved.error) return resolved;

    const { format, size, fill, third } = resolved;
    const count = tournament.teams.length;
    const participants = tournament.teams.slice();
    if (fill === 'shuffle') shuffleTeams(participants);
    const matches = [];

    if (format === 'groups') {
      const groupCount = count / 3;
      const groups = Array.from({ length: groupCount }, () => []);
      participants.forEach((team, seedIndex) => {
        const row = Math.floor(seedIndex / groupCount);
        const position = seedIndex % groupCount;
        const groupIndex = row % 2 === 0 ? position : groupCount - 1 - position;
        groups[groupIndex].push(team);
      });

      const qualifiers = groupCount * 2;
      const knockoutRounds = Math.round(Math.log2(qualifiers));
      const totalRounds = knockoutRounds + 1;
      let matchIndex = 0;

      groups.forEach((groupTeams, groupIndex) => {
        const label = String.fromCharCode(65 + groupIndex);
        [[0, 1], [0, 2], [1, 2]].forEach(([first, second]) => {
          matches.push({
            id: newId('match'),
            round: 0,
            index: matchIndex++,
            stage: 'group',
            group: label,
            team1Id: groupTeams[first]?.id || null,
            team2Id: groupTeams[second]?.id || null,
            score1: null,
            score2: null,
            winnerId: null,
            bestOf: defaultBestOf(tournament.game, 0, totalRounds)
          });
        });
      });

      for (let round = 1; round <= knockoutRounds; round += 1) {
        const roundCount = qualifiers / 2 ** round;
        for (let index = 0; index < roundCount; index += 1) {
          matches.push({
            id: newId('match'),
            round,
            index,
            team1Id: null,
            team2Id: null,
            score1: null,
            score2: null,
            winnerId: null,
            bestOf: defaultBestOf(tournament.game, round, totalRounds)
          });
        }
      }

      if (third && knockoutRounds >= 2) {
        matches.push({
          id: newId('match'),
          round: knockoutRounds,
          index: 1,
          stage: 'third-place',
          team1Id: null,
          team2Id: null,
          score1: null,
          score2: null,
          winnerId: null,
          bestOf: 3
        });
      }

      tournament.matches = matches;
      tournament.size = count;
      if (tournament.status === 'open') tournament.status = 'live';
      recalc(tournament);
      return {
        ok: true,
        format,
        size: count,
        fill,
        message: `Сетка собрана: ${groupCount} ${groupCount === 1 ? 'группа' : 'группы'} по 3 команды + плей-офф`
      };
    }

    const rounds = Math.round(Math.log2(size));
    for (let round = 0; round < rounds; round += 1) {
      const roundCount = size / 2 ** (round + 1);
      for (let index = 0; index < roundCount; index += 1) {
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

    if (fill !== 'manual') {
      const order = seedOrder(size);
      const slots = new Array(size).fill(null);
      order.forEach((seed, slotIndex) => {
        slots[slotIndex] = participants[seed - 1]?.id || null;
      });
      for (let index = 0; index < size / 2; index += 1) {
        const match = matches.find((item) => item.round === 0 && item.index === index);
        if (!match) continue;
        match.team1Id = slots[index * 2] ?? null;
        match.team2Id = slots[index * 2 + 1] ?? null;
      }
    }

    // В сетках от 4 команд (есть полуфиналы) добавляем матч за 3-е место.
    if (third && rounds >= 2 && count >= 4) {
      matches.push({
        id: newId('match'),
        round: rounds - 1,
        index: 1,
        stage: 'third-place',
        team1Id: null,
        team2Id: null,
        score1: null,
        score2: null,
        winnerId: null,
        bestOf: 3
      });
    }

    tournament.matches = matches;
    tournament.size = size;
    if (tournament.status === 'open') tournament.status = 'live';
    recalc(tournament);
    return {
      ok: true,
      format,
      size,
      fill,
      message: fill === 'manual'
        ? `Сетка на ${size} собрана пустой — выберите команды в слотах`
        : `Сетка на ${size} собрана`
    };
  }

  function generateBracket(tournament, config = null) {
    const settings = config || {};
    const probe = resolveBracketConfig(tournament, settings);
    if (probe.error) {
      App.toast(probe.error, 'error');
      return;
    }
    if (tournament.matches.length && !window.confirm('Пересобрать сетку? Текущие результаты будут удалены.')) {
      return;
    }
    const result = buildBracket(tournament, settings);
    if (result.error) {
      App.toast(result.error, 'error');
      return;
    }
    renderTournaments();
    markDirty();
    App.toast(result.message, 'ok');
  }

  function resetBracket(tournament) {
    if (!window.confirm('Сбросить сетку и удалить все результаты?')) return;
    tournament.matches = [];
    tournament.size = null;
    renderTournaments();
    markDirty();
    App.toast('Сетка сброшена', 'ok');
  }

  function clearMatchResult(match) {
    if (!match) return;
    match.score1 = null;
    match.score2 = null;
    match.winnerId = null;
  }

  // Уникальные команды группы в порядке появления в её матчах.
  function groupTeamIds(matches, groupLabel) {
    const ids = [];
    const list = matches
      .filter((match) => isGroupMatch(match) && String(match.group || 'A') === groupLabel)
      .slice()
      .sort((a, b) => a.index - b.index);
    for (const match of list) {
      for (const id of [match.team1Id, match.team2Id]) {
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  }

  // Пересобирает матчи группы под нужный состав (все пары по кругу).
  // Результаты сохраняются только у пар, которые остались теми же командами;
  // если команды поменялись местами внутри пары, счёт разворачивается.
  function applyGroupTeams(tournament, groupLabel, teamIds) {
    const groupMatches = tournament.matches
      .filter((match) => isGroupMatch(match) && String(match.group || 'A') === groupLabel)
      .slice()
      .sort((a, b) => a.index - b.index);

    const previous = new Map();
    for (const match of groupMatches) {
      if (!match.team1Id || !match.team2Id) continue;
      const key = [match.team1Id, match.team2Id].sort().join('|');
      previous.set(key, match);
    }

    const pairs = [];
    for (let first = 0; first < teamIds.length; first += 1) {
      for (let second = first + 1; second < teamIds.length; second += 1) {
        pairs.push([teamIds[first], teamIds[second]]);
      }
    }

    groupMatches.forEach((match, position) => {
      const pair = pairs[position];
      if (!pair) {
        match.team1Id = null;
        match.team2Id = null;
        clearMatchResult(match);
        return;
      }

      const before = previous.get([pair[0], pair[1]].sort().join('|'));
      match.team1Id = pair[0];
      match.team2Id = pair[1];
      if (!before) {
        clearMatchResult(match);
        return;
      }

      const sameOrder = before.team1Id === pair[0];
      match.score1 = sameOrder ? before.score1 : before.score2;
      match.score2 = sameOrder ? before.score2 : before.score1;
      match.winnerId = before.winnerId;
      match.bestOf = before.bestOf;
    });

    return groupMatches;
  }

  // Все слоты одного раунда плей-офф (включая матч за 3-е место).
  // Внутри раунда команда может занимать только один слот, поэтому
  // выбор занятой команды меняет слоты местами.
  function playoffSlotPositions(tournament, round) {
    const list = tournament.matches
      .filter((match) => !isGroupMatch(match) && Number(match.round) === Number(round))
      .slice()
      .sort((a, b) => a.index - b.index);
    const positions = [];
    for (const match of list) {
      positions.push(
        { match, slotNumber: 1, teamId: match.team1Id || null },
        { match, slotNumber: 2, teamId: match.team2Id || null }
      );
    }
    return positions;
  }

  // Ручной выбор команды в матче плей-офф (1/4, полуфиналы, финал и матч
  // за 3-е место). Выбранный слот закрепляется за командой (manualTeam1/2).
  // Если команда уже стоит в другом слоте этого же раунда, слоты меняются
  // участниками; ручной остаётся у явно изменённого слота. Пустое значение
  // снимает ручной флаг — пересчёт возвращает автоматический слот.
  function changePlayoffTeam(tournament, match, slotNumber, newId) {
    const valueKey = slotNumber === 1 ? 'team1Id' : 'team2Id';
    const flagKey = slotNumber === 1 ? 'manualTeam1' : 'manualTeam2';
    const otherValueKey = slotNumber === 1 ? 'team2Id' : 'team1Id';
    const otherFlagKey = slotNumber === 1 ? 'manualTeam2' : 'manualTeam1';
    const oldId = match[valueKey] || null;
    const targetId = newId || null;

    if (!targetId) {
      if (!match[flagKey]) return false;
      match[flagKey] = false;
      return true;
    }

    if (targetId === oldId) {
      if (match[flagKey]) return false;
      match[flagKey] = true;
      return true;
    }

    const occupant = playoffSlotPositions(tournament, match.round).find(({ teamId }) => teamId === targetId);

    if (occupant && !oldId) {
      App.toast('Команда уже стоит в другой позиции этого раунда — сначала освободите её слот', 'error');
      return false;
    }

    const wasManual = Boolean(match[flagKey]);
    const wasOtherManual = Boolean(match[otherFlagKey]);

    // Та же пара команд: меняем слоты местами.
    if (occupant && occupant.match === match) {
      match[valueKey] = targetId;
      match[otherValueKey] = oldId;
      match[flagKey] = true;
      if (oldId && (wasManual || wasOtherManual)) match[otherFlagKey] = true;
      else delete match[otherFlagKey];
      clearMatchResult(match);
      return true;
    }

    match[valueKey] = targetId;
    match[flagKey] = true;
    clearMatchResult(match);

    if (occupant) {
      const other = occupant.match;
      const otherSlot = occupant.slotNumber;
      const otherKey = otherSlot === 1 ? 'team1Id' : 'team2Id';
      const otherFlag = otherSlot === 1 ? 'manualTeam1' : 'manualTeam2';
      const occupantWasManual = Boolean(other[otherFlag]);
      if ((other[otherKey] || null) !== oldId) {
        other[otherKey] = oldId;
        clearMatchResult(other);
      }
      // Если перемещённая команда была закреплена вручную (в текущем или
      // в занятом слоте), оставляем её в новом слоте; иначе слот остаётся
      // автоматическим.
      if (oldId && (occupantWasManual || wasManual)) other[otherFlag] = true;
      else delete other[otherFlag];
    }
    return true;
  }

  // Меняет участника матча. В группах состав всегда остаётся ровно из трёх
  // команд: замена пересобирает все пары группы, а команда из другой группы
  // меняется с выбранной местами. Во всех раундах плей-офф (1/4, полуфиналы,
  // финал и матч за 3-е место) ручной выбор закрепляется за слотом.
  // В первом раунде обычной сетки команды меняются местами между слотами.
  function changeMatchTeam(tournament, match, slotNumber, teamId) {
    const slotKey = slotNumber === 1 ? 'team1Id' : 'team2Id';
    const oldId = match[slotKey] || null;
    const newId = teamId || null;

    if (isGroupMatch(match)) {
      if (oldId === newId) return false;
      const groupLabel = String(match.group || 'A');
      const groupMatches = tournament.matches.filter(isGroupMatch);
      const targetIds = groupTeamIds(groupMatches, groupLabel);

      if (!newId) {
        if (!oldId) return false;
        const position = targetIds.indexOf(oldId);
        if (position >= 0) targetIds.splice(position, 1);
        applyGroupTeams(tournament, groupLabel, targetIds);
        return true;
      }

      if (targetIds.includes(newId)) return false;

      if (oldId) {
        const position = targetIds.indexOf(oldId);
        if (position >= 0) targetIds[position] = newId;
        else targetIds.push(newId);
      } else {
        if (targetIds.length >= 3) {
          App.toast('В группе уже три команды — освободите слот и выберите заново', 'error');
          return false;
        }
        targetIds.push(newId);
      }

      const other = groupMatches.find((item) => (
        String(item.group || 'A') !== groupLabel
        && (item.team1Id === newId || item.team2Id === newId)
      ));
      if (other) {
        const otherLabel = String(other.group || 'A');
        const otherIds = groupTeamIds(groupMatches, otherLabel);
        const position = otherIds.indexOf(newId);
        if (position >= 0) {
          if (oldId) otherIds[position] = oldId;
          else otherIds.splice(position, 1);
        }
        applyGroupTeams(tournament, otherLabel, otherIds);
      }

      applyGroupTeams(tournament, groupLabel, targetIds);
      return true;
    }

    if (isAutoOverrideMatch(match)) {
      return changePlayoffTeam(tournament, match, slotNumber, newId);
    }

    if (oldId === newId) return false;

    const firstRound = tournament.matches.filter((item) => item.round === 0 && !isGroupMatch(item) && !isThirdPlaceMatch(item));
    if (newId) {
      const occupant = firstRound.find((item) => item.team1Id === newId || item.team2Id === newId);
      if (occupant) {
        const otherKey = occupant.team1Id === newId ? 'team1Id' : 'team2Id';
        occupant[otherKey] = oldId;
        clearMatchResult(occupant);
        if (occupant !== match) clearMatchResult(match);
      } else {
        clearMatchResult(match);
      }
    } else {
      clearMatchResult(match);
    }
    match[slotKey] = newId;
    return true;
  }

  function matchSlotValue(tournament, match, slotNumber) {
    const valueKey = slotNumber === 1 ? 'team1Id' : 'team2Id';
    if (isAutoOverrideMatch(match)) {
      const flagKey = slotNumber === 1 ? 'manualTeam1' : 'manualTeam2';
      if (!match[flagKey]) return '';
    }
    return match[valueKey] || '';
  }

  function updateMatchTeam(tournament, matchElement, select, details) {
    const match = tournament.matches.find((item) => item.id === matchElement.dataset.match);
    if (!match) return;
    const slotNumber = Number(select.dataset.teamSlot) === 2 ? 2 : 1;
    if (!changeMatchTeam(tournament, match, slotNumber, select.value || null)) {
      // Замена отклонена (дубль в группе или нет места) — возвращаем
      // выпадающий список к фактическому участнику матча.
      select.value = matchSlotValue(tournament, match, slotNumber);
      return;
    }
    recalc(tournament);
    rerenderBracket(details, tournament);
    syncSummary(details, tournament);
    markDirty();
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

      // Проверочное сообщение собирает посредник: браузер не присылает
      // произвольный HTML, только название сайта.
      const send = await requestRelay(`${relay}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          test: true,
          siteName: site.siteName || 'Лига школы №149'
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

    if (teamElement && event.target.dataset.playerIndex !== undefined) {
      const team = findTeam(tournament, teamElement.dataset.team);
      if (!team) return;
      const index = Number(event.target.dataset.playerIndex);
      if (!Array.isArray(team.players)) team.players = [];
      if (Number.isInteger(index) && index >= 0 && index < 10) {
        team.players[index] = event.target.value;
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

    if (event.target.dataset.build) {
      const builder = builderFor(tournament);
      const key = event.target.dataset.build;
      if (key === 'third') {
        builder.third = event.target.checked;
      } else if (key === 'format') {
        builder.format = event.target.value;
        if (builderUsesGroups(tournament, builder) && builder.fill === 'manual') {
          builder.fill = 'seeded';
        }
      } else if (key === 'size') {
        builder.size = event.target.value;
      } else if (key === 'fill') {
        builder.fill = event.target.value;
      }
      rerenderBuilder(details, tournament);
      return;
    }

    if (event.target.dataset.teamSlot) {
      const matchElement = event.target.closest('.editor-match');
      if (matchElement) updateMatchTeam(tournament, matchElement, event.target, details);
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
        generateBracket(tournament, builderFor(tournament));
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
      case 'add-player': {
        const team = teamElement ? findTeam(tournament, teamElement.dataset.team) : null;
        if (!team) break;
        if (!Array.isArray(team.players)) team.players = [];
        if (team.players.length >= 10) break;
        team.players.push('');
        rerenderPlayers(teamElement, team);
        const input = teamElement.querySelector(`[data-player-index="${team.players.length - 1}"]`);
        if (input) input.focus();
        markDirty();
        break;
      }
      case 'remove-player': {
        const team = teamElement ? findTeam(tournament, teamElement.dataset.team) : null;
        if (!team || !Array.isArray(team.players)) break;
        const index = Number(button.dataset.playerIndex);
        if (Number.isInteger(index) && index >= 0 && index < team.players.length) {
          team.players.splice(index, 1);
        }
        rerenderPlayers(teamElement, team);
        markDirty();
        break;
      }
      default:
        break;
    }
  });

  /* ------------------------------------------------------------------ */
  /* Верхняя панель                                                      */
  /* ------------------------------------------------------------------ */

  async function saveOnline() {
    if (!state.authenticated) {
      showLogin();
      return;
    }

    if (!window.confirm('Опубликовать изменения на сайте? Их сразу увидят все посетители.')) {
      return;
    }

    setStatus('Сохраняем на сайте…', 'is-dirty');
    try {
      await apiRequest('/save', { method: 'POST', body: { data: buildExport() } });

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
      if (error.status === 401) {
        setStatus('Сессия истекла — войдите заново', 'is-dirty');
        return;
      }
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
        logout();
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
  let loginBusy = false;

  function showLogin(message = '') {
    document.body.classList.add('is-locked');
    if (ui.loginError) ui.loginError.textContent = message;
    if (ui.password) {
      ui.password.value = '';
      window.setTimeout(() => ui.password.focus(), 60);
    }
  }

  function showEditor() {
    document.body.classList.remove('is-locked');
    if (ui.loginError) ui.loginError.textContent = '';
  }

  function resetEditorState() {
    editorStarted = false;
    state.initialized = false;
    state.applications = [];
    state.pendingCount = 0;
    state.applicationsLoaded = false;
    state.applicationsLoading = false;
    state.applicationsError = '';
    updateApplicationsBadge();
    renderApplications();
  }

  function handleSessionLost() {
    if (!state.authenticated) return;
    state.authenticated = false;
    resetEditorState();
    showLogin('Сессия истекла. Войдите заново.');
    App.toast('Сессия истекла. Войдите заново.', 'error');
  }

  async function logout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: {}, auth: false });
    } catch {
      // Сессию всё равно считаем закрытой на этом устройстве.
    }
    state.authenticated = false;
    resetEditorState();
    showLogin();
    App.toast('Вы вышли из админки', 'ok');
  }

  async function checkSession() {
    try {
      const result = await apiRequest('/auth/session', { auth: false });
      return Boolean(result.authenticated);
    } catch {
      return false;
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
      if (state.authenticated) loadApplications({ silent: true });
      startApplicationsPolling();
    } catch (error) {
      ui.list.innerHTML = `<div class="editor-empty">Не удалось загрузить data/site.json: ${esc(error.message)}</div>`;
      setStatus('Ошибка загрузки', 'is-dirty');
    }
  }

  sweepLegacyKeys();

  ui.loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (loginBusy) return;

    const value = ui.password?.value || '';
    if (!value.trim()) {
      if (ui.loginError) ui.loginError.textContent = 'Введите пароль';
      ui.password?.focus();
      return;
    }

    const button = ui.loginForm.querySelector('button[type="submit"]');
    loginBusy = true;
    if (button) button.disabled = true;
    if (ui.loginError) ui.loginError.textContent = '';

    try {
      // Пароль проверяет только сервер (Cloudflare Worker), в браузере хеша нет.
      await apiRequest('/auth/login', { method: 'POST', body: { password: value }, auth: false });
      state.authenticated = true;
      if (ui.password) ui.password.value = '';
      showEditor();
      startEditor();
    } catch (error) {
      if (ui.loginError) {
        ui.loginError.textContent = error.message || 'Не удалось войти';
      }
      ui.password?.select();
    } finally {
      loginBusy = false;
      if (button) button.disabled = false;
    }
  });

  (async function boot() {
    const active = await checkSession();
    if (active) {
      state.authenticated = true;
      showEditor();
      startEditor();
    } else {
      showLogin();
    }
  })();
})();
