/* Общие утилиты статического сайта. Данные берутся с Netlify (если админка
   уже что-то сохраняла) или из data/site.json в репозитории. */
(function () {
  // Путь считаем от самого app.js, а не от адреса страницы: так data/site.json
  // находится правильно и в корне сайта, и в любой подпапке GitHub Pages.
  const scriptUrl = document.currentScript && document.currentScript.src;
  const DATA_URL = scriptUrl
    ? new URL('../data/site.json', scriptUrl).href
    : './data/site.json';

  const REMOTE_TIMEOUT_MS = 2500;

  function normalizeRelay(value) {
    return String(value || '').trim().replace(/\/+$/, '');
  }

  function isValidData(data) {
    return Boolean(
      data
      && typeof data === 'object'
      && data.site
      && typeof data.site === 'object'
      && Array.isArray(data.tournaments)
    );
  }

  function isGroupMatch(match) {
    return Boolean(match && match.stage === 'group');
  }

  function isThirdPlaceMatch(match) {
    return Boolean(match && match.stage === 'third-place');
  }

  // Таблица групп по 3 команды: победы, разница и сумма очков.
  // Пока в группе не сыграны все матчи, qualifiers пустые.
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

  // Свежие данные, сохранённые из админки, лежат в Netlify. Если их ещё нет
  // или посредник недоступен, сайт работает на data/site.json из репозитория.
  async function fetchSavedData(relay) {
    if (!relay) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS) : null;
    try {
      const response = await fetch(`${relay}/data?v=${Date.now()}`, {
        cache: 'no-store',
        signal: controller?.signal
      });
      if (!response.ok) return null;
      const data = await response.json();
      if (!isValidData(data)) return null;
      if (!normalizeRelay(data.site.relayUrl)) data.site.relayUrl = relay;
      return data;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const App = {
    data: null,
    dataPromise: null,

    async loadData(force = false) {
      if (this.data && !force) return this.data;
      if (this.dataPromise && !force) return this.dataPromise;
      this.dataPromise = fetch(`${DATA_URL}?v=${Date.now()}`, { cache: 'no-store' })
        .then((response) => {
          if (!response.ok) throw new Error(`Не удалось загрузить данные (${response.status})`);
          return response.json();
        })
        .then(async (local) => {
          const relay = normalizeRelay(local?.site?.relayUrl);
          const remote = await fetchSavedData(relay);
          this.data = remote || local;
          return this.data;
        })
        .finally(() => {
          this.dataPromise = null;
        });
      return this.dataPromise;
    },

    async ready(force = false) {
      const data = await this.loadData(force);
      this.applySite(data.site);
      return data;
    },

    applySite(site) {
      if (!site) return;

      document.querySelectorAll('[data-site-name]').forEach((element) => {
        element.textContent = site.siteName || 'Лига школы №149';
      });

      if (site.siteName) {
        const initials = site.siteName
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => word.charAt(0).toUpperCase())
          .join('');
        if (initials) {
          document.querySelectorAll('.brand__mark').forEach((element) => {
            element.textContent = initials;
          });
        }
        document.title = document.title.replace(/Лига школы №149/g, () => site.siteName);
      }

      document.querySelectorAll('[data-site-tagline]').forEach((element) => {
        element.textContent = site.tagline || '';
      });
      document.querySelectorAll('[data-site-footer-note]').forEach((element) => {
        element.textContent = site.footerNote || '';
      });
      document.querySelectorAll('[data-site-registration-note]').forEach((element) => {
        element.textContent = site.registrationNote || '';
        element.hidden = !site.registrationNote;
      });
      document.querySelectorAll('[data-site-contact]').forEach((element) => {
        element.textContent = site.contact || '';
        element.hidden = !site.contact;
      });
    },

    tournament(id) {
      return (this.data?.tournaments || []).find((item) => item.id === id) || null;
    },

    esc(value) {
      return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character]));
    },

    gameName(game) {
      return game === 'dota' ? 'Dota 2' : game === 'cs' ? 'CS 2' : String(game || '');
    },

    telegramUrl(site) {
      const botLink = String(site?.botLink || '').trim();
      if (botLink) {
        if (/^https?:\/\//i.test(botLink)) return botLink;
        const username = botLink.replace(/^@/, '').trim();
        return username ? `https://t.me/${encodeURIComponent(username)}` : '';
      }
      const username = String(site?.telegram || '').replace(/^@/, '').trim();
      return username ? `https://t.me/${encodeURIComponent(username)}` : '';
    },

    botReady(site) {
      // Токен бота в браузер не попадает: форма шлёт заявку только через
      // серверного посредника (Netlify), адрес которого лежит в site.json.
      return Boolean(String(site?.relayUrl || '').trim());
    },

    statusLabel(status) {
      return {
        open: 'Регистрация',
        live: 'Идёт турнир',
        finished: 'Завершён'
      }[status] || status;
    },

    fmtDate(value, withTime = false) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {})
      });
    },

    plural(number, one, few, many) {
      const n = Math.abs(number) % 100;
      const n1 = n % 10;
      if (n > 10 && n < 20) return many;
      if (n1 > 1 && n1 < 5) return few;
      if (n1 === 1) return one;
      return many;
    },

    pluralTeams(number) {
      return this.plural(number, 'команда', 'команды', 'команд');
    },

    pluralTournaments(number) {
      return this.plural(number, 'турнир', 'турнира', 'турниров');
    },

    matchesPhrase(number) {
      const word = this.plural(number, 'матч', 'матча', 'матчей');
      const lastTwo = Math.abs(number) % 100;
      const last = lastTwo % 10;
      const verb = last === 1 && lastTwo !== 11 ? 'сыгран' : 'сыграно';
      return `${word} ${verb}`;
    },

    teamInitials(name) {
      const words = String(name || '').trim().split(/\s+/).filter(Boolean);
      if (!words.length) return '?';
      if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
      return (words[0][0] + words[1][0]).toUpperCase();
    },

    roundTitle(matchesInRound) {
      const map = {
        1: 'Финал',
        2: 'Полуфинал',
        4: '1/4 финала',
        8: '1/8 финала',
        16: '1/16 финала',
        32: '1/32 финала'
      };
      return map[matchesInRound] || `Раунд на ${matchesInRound * 2}`;
    },

    // Названия колонок как на макете: последняя — финал, дальше назад по
    // сетке полуфинал, четверть-финал, а самые первые раунды — «Раунд N».
    roundTitleFor(round, maxRound) {
      const fromFinal = maxRound - round;
      if (fromFinal === 0) return 'Финал';
      if (fromFinal === 1) return 'Полуфинал';
      if (fromFinal === 2) return 'Четверть-финал';
      return `Раунд ${round + 1}`;
    },

    matchState(match) {
      if (match.winnerId) {
        if (match.score1 === null && match.score2 === null) {
          return { className: 'done', label: 'Тех. победа' };
        }
        return { className: 'done', label: 'Завершён' };
      }
      if (match.team1Id && match.team2Id) {
        return { className: 'ready', label: 'Готов к матчу' };
      }
      return { className: '', label: 'Ожидание' };
    },

    // Матч первого раунда без соперника — это bye. Его не рисуем:
    // команда уже стоит в следующем раунде и ждёт победителя
    // предыдущей пары. Так сетка выглядит как на обычных турнирах.
    bracketMatchVisible(match) {
      if (!match) return false;
      if (match.round === 0) return Boolean(match.team1Id && match.team2Id);
      return true;
    },

    // Сколько раундов реально видно в сетке. Если первый раунд целиком
    // состоит из bye (команд стало меньше), он не считается.
    bracketRoundCount(tournament) {
      if (!tournament || !Array.isArray(tournament.matches)) return 0;
      const rounds = new Set();
      tournament.matches.forEach((match) => {
        if (this.bracketMatchVisible(match)) rounds.add(match.round);
      });
      return rounds.size;
    },

    // Новый формат для числа команд, не кратного 8 (12 команд и т.п.):
    // в матчах появляется пометка stage: 'group'. Старые сетки её не имеют.
    isGroupBracket(tournament) {
      return Boolean(
        tournament
        && Array.isArray(tournament.matches)
        && tournament.matches.some(isGroupMatch)
      );
    },

    renderBracket(container, tournament) {
      if (!container) return;

      if (!tournament.matches || tournament.matches.length === 0) {
        container.innerHTML = `
          <div class="bracket-empty">
            <div class="bracket-empty__icon">${this.icon('bracket', 28)}</div>
            <h3>Сетка ещё не собрана</h3>
            <p>Сетка появится после того, как организатор добавит команды и проведёт жеребьёвку.</p>
          </div>`;
        return;
      }

      if (this.isGroupBracket(tournament)) {
        this.renderGroupBracket(container, tournament);
        return;
      }

      const teamsById = new Map((tournament.teams || []).map((team) => [team.id, team]));
      const maxRound = Math.max(...tournament.matches.map((match) => match.round));
      const thirdPlace = tournament.matches.find(isThirdPlaceMatch) || null;
      const mainMatches = tournament.matches.filter((match) => !isThirdPlaceMatch(match));

      // Высота одной пары строк и вертикальный шаг сетки. Эти же значения
      // заданы в css/style.css (.match, .match__slot), поэтому сетка
      // выстраивается ровно и линии сходятся в центры матчей.
      const matchHeight = 65;
      const matchGap = 16;
      const unit = matchHeight + matchGap;

      const keyOf = (round, index) => `${round}:${index}`;
      const visibleKeys = new Set();
      const visibleByRound = new Map();

      for (let round = 0; round <= maxRound; round += 1) {
        const list = mainMatches
          .filter((match) => match.round === round)
          .slice()
          .sort((a, b) => a.index - b.index)
          .filter((match) => this.bracketMatchVisible(match));
        visibleByRound.set(round, list);
        list.forEach((match) => visibleKeys.add(keyOf(round, match.index)));
      }

      // Сколько вертикальных «клеток» занимает матч вместе с его
      // предыдущими раундами. Скрытые bye-матчи не занимают места.
      const weightCache = new Map();
      const weightOf = (round, index) => {
        const key = keyOf(round, index);
        if (!visibleKeys.has(key)) return 0;
        if (weightCache.has(key)) return weightCache.get(key);
        if (round === 0) {
          weightCache.set(key, 1);
          return 1;
        }
        const weight = Math.max(
          1,
          weightOf(round - 1, index * 2) + weightOf(round - 1, index * 2 + 1)
        );
        weightCache.set(key, weight);
        return weight;
      };

      const rootWeight = Math.max(1, weightOf(maxRound, 0));
      const areaHeight = rootWeight * unit - matchGap;
      const tops = new Map();

      // Раскладываем сетку сверху вниз: матч стоит по центру между
      // двумя матчами предыдущего раунда. Если соперник прошёл без
      // игры (bye), матч встаёт на уровень единственного матча.
      const layout = (round, index, top) => {
        const key = keyOf(round, index);
        if (!visibleKeys.has(key)) return null;

        const children = [];
        if (round > 0) {
          for (const childIndex of [index * 2, index * 2 + 1]) {
            const childKey = keyOf(round - 1, childIndex);
            if (visibleKeys.has(childKey)) {
              children.push({ round: round - 1, index: childIndex, key: childKey });
            }
          }
        }

        let center;
        if (children.length === 0) {
          center = top + unit / 2;
        } else {
          let cursor = top;
          const centers = children.map((child) => {
            const childCenter = layout(child.round, child.index, cursor);
            cursor += weightOf(child.round, child.index) * unit;
            return childCenter;
          });
          center = centers.length === 2
            ? (centers[0] + centers[1]) / 2
            : centers[0];
        }

        tops.set(key, center - matchHeight / 2);
        return center;
      };

      layout(maxRound, 0, 0);
      const finalTop = tops.get(keyOf(maxRound, 0))
        ?? Math.max(0, (areaHeight - matchHeight) / 2);
      const thirdTop = finalTop + matchHeight + 24;
      const finalColumnHeight = thirdPlace
        ? Math.max(areaHeight, thirdTop + matchHeight)
        : areaHeight;

      const columns = [];
      for (let round = 0; round <= maxRound; round += 1) {
        const list = visibleByRound.get(round) || [];
        if (!list.length) continue;
        columns.push({
          round,
          list,
          title: this.roundTitleFor(round, maxRound)
        });
      }

      const slotMarkup = (match, slotNumber, teamId, score) => {
        const team = teamId ? teamsById.get(teamId) : null;
        const isWinner = Boolean(team && match.winnerId === team.id);
        const isLoser = Boolean(team && match.winnerId && match.winnerId !== team.id);
        const otherTeamId = slotNumber === 1 ? match.team2Id : match.team1Id;
        const classes = [
          'match__slot',
          team ? '' : 'is-empty',
          isWinner ? 'is-winner' : '',
          isLoser ? 'is-loser' : '',
          !team && otherTeamId ? 'is-bye' : ''
        ].filter(Boolean).join(' ');

        const name = team ? this.esc(team.name) : (match.round === 0 ? 'Свободный слот' : 'Ожидает соперника');
        const scoreText = score === null || score === undefined ? '' : String(score);
        return `
          <div class="${classes}">
            <span class="match__name">${name}</span>
            <span class="match__score">${scoreText}</span>
          </div>`;
      };

      const championName = tournament.champion ? tournament.champion.name : '';
      const championTop = finalTop + (matchHeight - 34) / 2;

      let thirdMarkup = '';
      if (thirdPlace) {
        const thirdState = this.matchState(thirdPlace);
        const thirdClasses = [
          'match',
          'match--third',
          thirdState.className === 'done' ? 'match--done' : '',
          thirdState.className === 'ready' ? 'match--ready' : ''
        ].filter(Boolean).join(' ');
        thirdMarkup = `
          <div class="bracket-third-place__label" style="top:${thirdTop - 19}px">Матч за 3-е место</div>
          <article class="${thirdClasses}"
                   data-match="${this.esc(thirdPlace.id)}"
                   data-third="1"
                   style="top:${thirdTop}px"
                   title="Bo${thirdPlace.bestOf} · Матч за 3-е место">
            ${slotMarkup(thirdPlace, 1, thirdPlace.team1Id, thirdPlace.score1)}
            ${slotMarkup(thirdPlace, 2, thirdPlace.team2Id, thirdPlace.score2)}
          </article>`;
      }

      container.innerHTML = columns.map((column) => `
        <div class="bracket-round" data-round="${column.round}">
          <div class="bracket-round__title">${this.esc(column.title)}</div>
          <div class="bracket-round__matches" style="height:${column.round === maxRound ? finalColumnHeight : areaHeight}px">
            ${column.list.map((match) => {
              const state = this.matchState(match);
              const classes = [
                'match',
                state.className === 'done' ? 'match--done' : '',
                state.className === 'ready' ? 'match--ready' : ''
              ].filter(Boolean).join(' ');
              return `
                <article class="${classes}"
                         data-match="${match.id}"
                         data-round="${column.round}"
                         data-index="${match.index}"
                         style="top:${tops.get(keyOf(column.round, match.index)) ?? 0}px"
                         title="Bo${match.bestOf} · ${this.esc(state.label)}">
                  ${slotMarkup(match, 1, match.team1Id, match.score1)}
                  ${slotMarkup(match, 2, match.team2Id, match.score2)}
                </article>`;
            }).join('')}
            ${column.round === maxRound ? thirdMarkup : ''}
          </div>
        </div>`).join('') + `
        <div class="bracket-round bracket-round--champion" data-round="${maxRound + 1}">
          <div class="bracket-round__title">Чемпион</div>
          <div class="bracket-round__matches" style="height:${areaHeight}px">
            <div class="bracket-champion${championName ? '' : ' is-empty'}"
                 style="top:${championTop}px"
                 data-champion>
              ${championName ? this.esc(championName) : 'Ожидает финала'}
            </div>
          </div>
        </div>`;

      this.drawBracketLines(container);
    },

    // Сетка с групповым этапом: колонки групп по 3 команды, затем
    // плей-офф (1/4, 1/2, финал) и чемпион. Цвета и карточки матчей —
    // те же, что в обычной сетке.
    renderGroupBracket(container, tournament) {
      const teamsById = new Map((tournament.teams || []).map((team) => [team.id, team]));
      const allMatches = tournament.matches || [];
      const groupMatches = allMatches
        .filter(isGroupMatch)
        .slice()
        .sort((a, b) => a.index - b.index);
      const playoffMatches = allMatches
        .filter((match) => !isGroupMatch(match))
        .slice()
        .sort((a, b) => a.round - b.round || a.index - b.index);
      const standings = computeGroupStandings(allMatches);
      const labels = Array.from(standings.keys()).sort();
      const thirdPlace = playoffMatches.find(isThirdPlaceMatch) || null;
      const mainPlayoff = playoffMatches.filter((match) => !isThirdPlaceMatch(match));

      const matchHeight = 65;
      const matchGap = 16;
      const unit = matchHeight + matchGap;

      const baseRound = mainPlayoff.length
        ? Math.min(...mainPlayoff.map((match) => match.round))
        : 0;
      const maxRound = mainPlayoff.length
        ? Math.max(...mainPlayoff.map((match) => match.round))
        : 0;

      const visibleByRound = new Map();
      for (let round = baseRound; round <= maxRound; round += 1) {
        const list = mainPlayoff
          .filter((match) => match.round === round)
          .slice()
          .sort((a, b) => a.index - b.index);
        if (list.length) visibleByRound.set(round, list);
      }

      const weightOf = (round) => {
        if (round <= baseRound) return 1;
        return 2 ** (round - baseRound);
      };
      const rootWeight = mainPlayoff.length ? weightOf(maxRound) : 1;
      const areaHeight = mainPlayoff.length ? rootWeight * unit - matchGap : 0;
      const tops = new Map();

      const layout = (round, index, top) => {
        if (round <= baseRound) {
          const center = top + matchHeight / 2;
          tops.set(`${round}:${index}`, center - matchHeight / 2);
          return center;
        }
        const children = [index * 2, index * 2 + 1].map((childIndex, childPos) => (
          layout(round - 1, childIndex, top + childPos * weightOf(round - 1) * unit)
        ));
        const center = (children[0] + children[1]) / 2;
        tops.set(`${round}:${index}`, center - matchHeight / 2);
        return center;
      };

      if (mainPlayoff.length) layout(maxRound, 0, 0);
      const finalTop = mainPlayoff.length
        ? (tops.get(`${maxRound}:0`) ?? Math.max(0, (areaHeight - matchHeight) / 2))
        : 0;
      const thirdTop = finalTop + matchHeight + 24;
      const finalColumnHeight = thirdPlace
        ? Math.max(areaHeight, thirdTop + matchHeight)
        : areaHeight;

      const slotMarkup = (match, slotNumber, teamId, score) => {
        const team = teamId ? teamsById.get(teamId) : null;
        const isWinner = Boolean(team && match.winnerId === team.id);
        const isLoser = Boolean(team && match.winnerId && match.winnerId !== team.id);
        const otherTeamId = slotNumber === 1 ? match.team2Id : match.team1Id;
        const classes = [
          'match__slot',
          team ? '' : 'is-empty',
          isWinner ? 'is-winner' : '',
          isLoser ? 'is-loser' : '',
          !team && otherTeamId ? 'is-bye' : ''
        ].filter(Boolean).join(' ');
        const name = team ? this.esc(team.name) : 'Ожидает соперника';
        const scoreText = score === null || score === undefined ? '' : String(score);
        return `
          <div class="${classes}">
            <span class="match__name">${name}</span>
            <span class="match__score">${scoreText}</span>
          </div>`;
      };

      const matchCard = (match, attributes, extraClass = '') => {
        const state = this.matchState(match);
        const classes = [
          'match',
          extraClass,
          state.className === 'done' ? 'match--done' : '',
          state.className === 'ready' ? 'match--ready' : ''
        ].filter(Boolean).join(' ');
        return `
          <article class="${classes}"
                   data-match="${this.esc(match.id)}"
                   ${attributes}
                   title="Bo${match.bestOf} · ${this.esc(state.label)}">
            ${slotMarkup(match, 1, match.team1Id, match.score1)}
            ${slotMarkup(match, 2, match.team2Id, match.score2)}
          </article>`;
      };

      const thirdMarkup = thirdPlace ? `
        <div class="bracket-third-place__label" style="top:${thirdTop - 19}px">Матч за 3-е место</div>
        ${matchCard(thirdPlace, `data-third="1" style="top:${thirdTop}px"`, 'match--third')}` : '';

      const groupColumns = labels.map((label) => {
        const entry = standings.get(label);
        const list = groupMatches.filter((match) => String(match.group || 'A') === label);
        const rows = entry.teams.map((row, index) => {
          const team = teamsById.get(row.teamId);
          const qualify = index < 2 && entry.complete;
          return `
            <div class="group-standing${qualify ? ' is-qualify' : ''}" title="${this.esc(team ? team.name : '')}">
              <span class="group-standing__place">${index + 1}</span>
              <span class="group-standing__name">${this.esc(team ? team.name : '—')}</span>
              <span class="group-standing__wins">${row.wins}</span>
            </div>`;
        }).join('');
        return `
          <div class="bracket-round bracket-group" data-group="${this.esc(label)}">
            <div class="bracket-round__title">Группа ${this.esc(label)}</div>
            <div class="bracket-round__matches bracket-group__matches">
              ${list.map((match) => matchCard(match, `data-group="${this.esc(label)}"`)).join('')}
            </div>
            <div class="group-standings">
              <div class="group-standings__head">
                <span>#</span><span>Команда</span><span>В</span>
              </div>
              ${rows || '<div class="group-standings__empty">Нет команд</div>'}
              <div class="group-standings__note">${entry.complete
                ? '1–2 места выходят в плей-офф'
                : 'Каждая команда играет 2 матча'}</div>
            </div>
          </div>`;
      });

      const playoffColumns = [];
      for (let round = baseRound; round <= maxRound; round += 1) {
        const list = visibleByRound.get(round) || [];
        if (!list.length) continue;
        const isFinalColumn = round === maxRound;
        playoffColumns.push(`
          <div class="bracket-round bracket-round--playoff${round === baseRound ? ' bracket-round--playoff-start' : ''}" data-round="${round}">
            <div class="bracket-round__title">${this.esc(this.roundTitleFor(round, maxRound))}</div>
            <div class="bracket-round__matches" style="height:${isFinalColumn ? finalColumnHeight : areaHeight}px">
              ${list.map((match) => matchCard(
                match,
                `data-round="${round}" data-index="${match.index}" style="top:${tops.get(`${round}:${match.index}`) ?? 0}px"`
              )).join('')}
              ${isFinalColumn ? thirdMarkup : ''}
            </div>
          </div>`);
      }

      const championName = tournament.champion ? tournament.champion.name : '';
      const championTop = finalTop + (matchHeight - 34) / 2;
      const championColumn = mainPlayoff.length ? `
        <div class="bracket-round bracket-round--champion" data-round="${maxRound + 1}">
          <div class="bracket-round__title">Чемпион</div>
          <div class="bracket-round__matches" style="height:${areaHeight}px">
            <div class="bracket-champion${championName ? '' : ' is-empty'}"
                 style="top:${championTop}px"
                 data-champion>
              ${championName ? this.esc(championName) : 'Ожидает финала'}
            </div>
          </div>
        </div>` : '';

      container.innerHTML = groupColumns.join('') + playoffColumns.join('') + championColumn;
      this.drawBracketLines(container);
    },

    drawBracketLines(container) {
      const oldSvg = container.querySelector('.bracket-lines');
      if (oldSvg) oldSvg.remove();

      const matches = Array.from(container.querySelectorAll('.match'));
      if (!matches.length) return;

      const base = container.getBoundingClientRect();
      const originX = base.left + container.clientLeft;
      const originY = base.top + container.clientTop;
      const scrollX = container.scrollLeft;
      const scrollY = container.scrollTop;

      const rectOf = (element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left - originX + scrollX,
          right: rect.right - originX + scrollX,
          centerY: (rect.top + rect.bottom) / 2 - originY + scrollY
        };
      };

      const rounds = new Map();
      matches.forEach((element) => {
        const round = Number(element.dataset.round);
        const index = Number(element.dataset.index);
        if (!Number.isFinite(round) || !Number.isFinite(index)) return;
        if (!rounds.has(round)) rounds.set(round, []);
        rounds.get(round).push({ index, rect: rectOf(element) });
      });
      if (!rounds.size) return;

      const maxRound = Math.max(...rounds.keys());
      const paths = [];

      for (let round = 1; round <= maxRound; round += 1) {
        const previous = rounds.get(round - 1) || [];
        const current = rounds.get(round) || [];
        current.forEach((target) => {
          const first = previous.find((item) => item.index === target.index * 2);
          const second = previous.find((item) => item.index === target.index * 2 + 1);
          if (!first && !second) return;

          // Если соперник прошёл без игры (bye), матч предыдущего
          // раунда соединяем с этим напрямую.
          if (!first || !second) {
            const only = first || second;
            paths.push(`M${only.rect.right} ${only.rect.centerY}H${target.rect.left}`);
            return;
          }

          const middleX = (first.rect.right + target.rect.left) / 2;
          const middleY = (first.rect.centerY + second.rect.centerY) / 2;
          paths.push(`M${first.rect.right} ${first.rect.centerY}H${middleX}`);
          paths.push(`M${second.rect.right} ${second.rect.centerY}H${middleX}`);
          paths.push(`M${middleX} ${first.rect.centerY}V${second.rect.centerY}`);
          paths.push(`M${middleX} ${middleY}H${target.rect.left}`);
        });
      }

      const finalMatch = (rounds.get(maxRound) || [])[0];
      const champion = container.querySelector('.bracket-champion');
      if (finalMatch && champion) {
        const championRect = rectOf(champion);
        paths.push(`M${finalMatch.rect.right} ${finalMatch.rect.centerY}H${championRect.left}`);
      }

      if (!paths.length) return;

      const width = Math.max(container.scrollWidth, 1);
      const height = Math.max(container.scrollHeight, 1);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'bracket-lines');
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = paths.map((d) => `<path d="${d}"/>`).join('');
      container.insertBefore(svg, container.firstChild);

      if (!this._bracketResizeBound) {
        this._bracketResizeBound = true;
        let timer = 0;
        window.addEventListener('resize', () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            const current = document.getElementById('bracket');
            if (current && current.querySelector('.match')) {
              window.App.drawBracketLines(current);
            }
          }, 150);
        });
      }
    },

    renderTeamsGrid(container, teams, emptyText = 'Команды появятся после одобрения заявок.') {
      if (!container) return;
      if (!teams || teams.length === 0) {
        container.innerHTML = `<div class="empty"><b>Пока никого нет</b><span>${this.esc(emptyText)}</span></div>`;
        return;
      }

      container.innerHTML = teams.map((team) => `
        <article class="team-card">
          <div class="team-card__head">
            <span class="team-avatar">${this.esc(this.teamInitials(team.name))}</span>
            <div>
              <h3 title="${this.esc(team.name)}">${this.esc(team.name)}</h3>
              <div class="team-card__sub">${this.esc(team.school || 'Школа №149')}</div>
            </div>
          </div>
          <div class="roster">
            ${(team.players || []).map((player) => `<span>${this.esc(player)}</span>`).join('')}
          </div>
        </article>`).join('');
    },

    toast(message, type = 'info', timeout = 4200) {
      let stack = document.getElementById('toastStack');
      if (!stack) {
        stack = document.createElement('div');
        stack.id = 'toastStack';
        stack.className = 'toast-stack';
        document.body.appendChild(stack);
      }
      const element = document.createElement('div');
      element.className = `toast${type === 'ok' ? ' toast--ok' : type === 'error' ? ' toast--error' : ''}`;
      element.textContent = message;
      stack.appendChild(element);
      window.setTimeout(() => {
        element.style.opacity = '0';
        element.style.transform = 'translateY(6px)';
        element.style.transition = 'opacity .2s, transform .2s';
        window.setTimeout(() => element.remove(), 220);
      }, timeout);
    },

    icon(name, size = 20) {
      const paths = {
        trophy: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v1a4 4 0 0 0 4 4"/><path d="M17 6h3v1a4 4 0 0 1-4 4"/>',
        bracket: '<path d="M4 4h6v5H4z"/><path d="M4 15h6v5H4z"/><path d="M14 8h6v8h-6z"/><path d="M10 6.5h2.5a1.5 1.5 0 0 1 1.5 1.5"/><path d="M10 17.5h2.5a1.5 1.5 0 0 0 1.5-1.5"/>',
        users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
        shield: '<path d="M20 13c0 5-3.5 7.5-8 9-4.5-1.5-8-4-8-9V5l8-3 8 3z"/><path d="m9 12 2 2 4-4"/>',
        telegram: '<path d="m21.5 3.5-9.4 17a.5.5 0 0 1-.9-.1l-2.2-6.5-6.5-2.2a.5.5 0 0 1-.1-.9l17-9.4a.5.5 0 0 1 .7.7Z"/><path d="m9 14 5-5"/>',
        check: '<path d="M20 6 9 17l-5-5"/>',
        arrowLeft: '<path d="m15 18-6-6 6-6"/>',
        external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h6"/>'
      };
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
    }
  };

  window.App = App;

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('.nav-toggle');
    const nav = document.querySelector('.site-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', () => {
        nav.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', nav.classList.contains('is-open') ? 'true' : 'false');
      });
      nav.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => nav.classList.remove('is-open'));
      });
    }
  });
})();
