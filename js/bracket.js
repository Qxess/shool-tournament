(function () {
  const state = {
    tournaments: [],
    currentId: null,
    loading: false
  };

  const elements = {
    tabs: document.getElementById('tournamentTabs'),
    title: document.getElementById('pageTitle'),
    subtitle: document.getElementById('pageSubtitle'),
    champion: document.getElementById('champion'),
    meta: document.getElementById('bracketMeta'),
    hint: document.getElementById('bracketHint'),
    bracket: document.getElementById('bracket'),
    teams: document.getElementById('teams'),
    teamsCount: document.getElementById('teamsCount'),
    refresh: document.getElementById('refreshBtn')
  };

  function siteName() {
    return App.data?.site?.siteName || 'Лига школы №149';
  }

  function renderTabs() {
    if (!state.tournaments.length) {
      elements.tabs.innerHTML = '';
      return;
    }
    elements.tabs.innerHTML = state.tournaments.map((tournament) => `
      <a href="?id=${encodeURIComponent(tournament.id)}"
         data-id="${App.esc(tournament.id)}"
         class="${tournament.id === state.currentId ? 'is-active' : ''}">
        <span class="dot dot--${tournament.game === 'dota' ? 'dota' : 'cs'}"></span>
        ${App.esc(App.gameName(tournament.game))}
      </a>`).join('');
  }

  function renderChampion(tournament) {
    if (!tournament.champion) {
      elements.champion.hidden = true;
      elements.champion.innerHTML = '';
      return;
    }
    elements.champion.hidden = false;
    elements.champion.innerHTML = `
      <div class="champion__icon">${App.icon('trophy', 30)}</div>
      <div>
        <div class="champion__label">Чемпион турнира</div>
        <div class="champion__name">${App.esc(tournament.champion.name)}</div>
      </div>
      <div class="champion__meta">
        ${App.esc(tournament.name)}<br>
        ${App.esc(App.gameName(tournament.game))}
      </div>`;
  }

  function renderMeta(tournament) {
    const groupFormat = App.isGroupBracket(tournament);
    const rounds = App.bracketRoundCount(tournament) || tournament.rounds;
    const roundsText = groupFormat
      ? 'группы по 3 + плей-офф'
      : rounds
        ? `${rounds} ${App.plural(rounds, 'раунд', 'раунда', 'раундов')}`
        : 'сетка не собрана';
    elements.meta.innerHTML = `
      <span class="status-badge status-badge--${App.esc(tournament.status)}">${App.esc(App.statusLabel(tournament.status))}</span>
      <span class="chip chip--${tournament.game === 'dota' ? 'dota' : 'cs'}">${App.esc(App.gameName(tournament.game))}</span>
      <span>${tournament.teamsCount} ${App.esc(App.pluralTeams(tournament.teamsCount))} · ${roundsText}</span>
      ${tournament.startsAt ? `<span>${App.esc(App.fmtDate(tournament.startsAt, true))}</span>` : ''}`;
  }

  function renderHint(tournament) {
    if (!elements.hint) return;
    const hasMatches = Boolean(tournament.matches && tournament.matches.length);
    elements.hint.hidden = !hasMatches;
    if (!hasMatches) return;
    elements.hint.textContent = App.isGroupBracket(tournament)
      ? 'Групповой этап: команды делятся на группы по 3 и играют с двумя соперниками по группе; две лучшие команды из группы выходят в плей-офф, проигравшие полуфиналы играют за 3-е место. Сетку можно прокручивать вправо.'
      : 'Сетку можно прокручивать вправо — колонки соответствуют раундам плей-офф.';
  }

  function renderPage(tournament) {
    document.title = `${tournament.name} — сетка | ${siteName()}`;
    elements.title.textContent = tournament.name;
    elements.subtitle.textContent = tournament.description || `Турнир школы №149 по ${App.gameName(tournament.game)}`;

    renderTabs();
    renderChampion(tournament);
    renderMeta(tournament);
    renderHint(tournament);

    const previousScroll = elements.bracket.scrollLeft;
    App.renderBracket(elements.bracket, tournament);
    if (previousScroll) elements.bracket.scrollLeft = previousScroll;

    App.renderTeamsGrid(elements.teams, tournament.teams, 'Заявки на этот турнир ещё не одобрены.');
    elements.teamsCount.textContent = tournament.teams.length
      ? `· ${tournament.teams.length}`
      : '';
  }

  function renderNoTournaments() {
    document.title = `Сетка недоступна — ${siteName()}`;
    elements.title.textContent = 'Пока нет турниров';
    elements.subtitle.textContent = 'Организатор ещё не создал ни одного турнира.';
    elements.tabs.innerHTML = '';
    elements.champion.hidden = true;
    if (elements.hint) elements.hint.hidden = true;
    elements.meta.innerHTML = '';
    elements.bracket.innerHTML = `
      <div class="bracket-empty">
        <div class="bracket-empty__icon">${App.icon('bracket', 28)}</div>
        <h3>Здесь появится турнирная сетка</h3>
        <p>Когда организатор создаст турнир и добавит команды, сетка будет доступна на этой странице.</p>
      </div>`;
    elements.teams.innerHTML = '<div class="empty"><b>Команд пока нет</b><span>Загляните позже.</span></div>';
  }

  function renderError(message) {
    elements.meta.innerHTML = '';
    if (elements.hint) elements.hint.hidden = true;
    elements.bracket.innerHTML = `
      <div class="bracket-empty">
        <div class="bracket-empty__icon">${App.icon('shield', 28)}</div>
        <h3>Не удалось загрузить сетку</h3>
        <p>${App.esc(message)}</p>
        <button class="btn btn--ghost btn--sm" id="retryBracketBtn" type="button">Попробовать снова</button>
      </div>`;
    document.getElementById('retryBracketBtn')?.addEventListener('click', () => load(true));
  }

  function pickTournament() {
    const params = new URLSearchParams(location.search);
    const requestedId = params.get('id');
    const found = state.tournaments.find((tournament) => tournament.id === requestedId);
    const initial = found || state.tournaments[0];
    if (!initial) return null;

    state.currentId = initial.id;
    if (params.get('id') !== initial.id) {
      const url = new URL(location.href);
      url.searchParams.set('id', initial.id);
      history.replaceState({ id: initial.id }, '', url);
    }
    return initial;
  }

  async function load(force = false) {
    if (state.loading) return;
    state.loading = true;
    if (elements.refresh) elements.refresh.disabled = true;

    try {
      const data = await App.ready(force);
      state.tournaments = data.tournaments || [];

      if (!state.tournaments.length) {
        renderNoTournaments();
        return;
      }

      const current = state.tournaments.find((tournament) => tournament.id === state.currentId);
      const tournament = current || pickTournament();
      if (!tournament) {
        renderNoTournaments();
        return;
      }
      renderPage(tournament);
    } catch (error) {
      renderError(error.message);
      App.toast('Не удалось загрузить данные', 'error');
    } finally {
      state.loading = false;
      if (elements.refresh) elements.refresh.disabled = false;
    }
  }

  function setCurrent(id, push = true) {
    if (!id || state.currentId === id) return;
    const tournament = state.tournaments.find((item) => item.id === id);
    if (!tournament) return;

    state.currentId = id;
    if (push) {
      const url = new URL(location.href);
      url.searchParams.set('id', id);
      history.pushState({ id }, '', url);
    }
    elements.bracket.scrollLeft = 0;
    renderPage(tournament);
  }

  elements.tabs.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-id]');
    if (!link) return;
    event.preventDefault();
    setCurrent(link.dataset.id);
  });

  window.addEventListener('popstate', () => {
    const params = new URLSearchParams(location.search);
    const id = params.get('id');
    if (id && state.tournaments.some((tournament) => tournament.id === id)) {
      setCurrent(id, false);
    }
  });

  if (elements.refresh) {
    elements.refresh.addEventListener('click', async () => {
      await load(true);
      if (state.currentId) App.toast('Сетка обновлена', 'ok', 1800);
    });
  }

  load();
})();
