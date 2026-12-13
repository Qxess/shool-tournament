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
      return Boolean(
        String(site?.relayUrl || '').trim()
        || (String(site?.botToken || '').trim() && String(site?.botChatId || '').trim())
      );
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

      const teamsById = new Map((tournament.teams || []).map((team) => [team.id, team]));
      const maxRound = Math.max(...tournament.matches.map((match) => match.round));

      const columns = [];
      for (let round = 0; round <= maxRound; round += 1) {
        const list = tournament.matches
          .filter((match) => match.round === round)
          .slice()
          .sort((a, b) => a.index - b.index);
        columns.push({ round, list, title: this.roundTitle(list.length) });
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

      container.innerHTML = columns.map((column) => `
        <div class="bracket-round">
          <div class="bracket-round__title">${this.esc(column.title)}</div>
          <div class="bracket-round__matches">
            ${column.list.map((match) => {
              const state = this.matchState(match);
              const classes = [
                'match',
                state.className === 'done' ? 'match--done' : '',
                state.className === 'ready' ? 'match--ready' : ''
              ].filter(Boolean).join(' ');
              const stateClass = state.className === 'done'
                ? 'match__state match__state--done'
                : state.className === 'ready'
                  ? 'match__state match__state--live'
                  : 'match__state';
              return `
                <article class="${classes}" data-match="${match.id}">
                  ${slotMarkup(match, 1, match.team1Id, match.score1)}
                  ${slotMarkup(match, 2, match.team2Id, match.score2)}
                  <div class="match__meta">
                    <span>Bo${match.bestOf}</span>
                    <span class="${stateClass}">${this.esc(state.label)}</span>
                  </div>
                </article>`;
            }).join('')}
          </div>
        </div>`).join('');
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
