(function () {
  const grid = document.getElementById('tournamentGrid');
  const heroAsideBody = document.getElementById('heroAsideBody');
  const heroAsideCount = document.getElementById('heroAsideCount');

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function highlightGames(line) {
    return App.esc(line)
      .replace(/CS 2/g, '<span class="grad">CS 2</span>')
      .replace(/Dota 2/g, '<span class="grad">Dota 2</span>');
  }

  function applySiteContent(site) {
    if (!site) return;

    const eyebrow = document.getElementById('heroEyebrow');
    if (eyebrow) {
      eyebrow.textContent = site.heroEyebrow || '';
      eyebrow.hidden = !site.heroEyebrow;
    }

    const title = document.getElementById('heroTitle');
    if (title && site.heroTitle) {
      title.innerHTML = String(site.heroTitle)
        .split('\n')
        .map(highlightGames)
        .join('<br>');
    }

    if (site.heroLead) setText('heroLead', site.heroLead);
    if (site.rulesTitle) setText('rulesTitle', site.rulesTitle);
    if (site.ctaTitle) setText('ctaTitle', site.ctaTitle);
    if (site.ctaText) setText('ctaText', site.ctaText);
    if (site.footerNote) setText('footerNote', site.footerNote);

    const rulesList = document.getElementById('rulesList');
    if (rulesList && Array.isArray(site.rules)) {
      rulesList.innerHTML = site.rules.map((rule) => `<li>${App.esc(rule)}</li>`).join('');
      const rulesCard = rulesList.closest('.rules-card');
      if (rulesCard) rulesCard.hidden = site.rules.length === 0;
    }
  }

  function renderStats(stats) {
    if (!stats) return;
    setText('statTeams', Number(stats.teams) || 0);
    setText('statTournaments', Number(stats.tournaments) || 0);
    setText('statMatches', Number(stats.matchesPlayed) || 0);
  }

  function renderHeroAside(tournaments) {
    if (!heroAsideBody) return;

    const open = (tournaments || []).filter((tournament) => tournament.status === 'open');
    const total = (tournaments || []).length;

    if (heroAsideCount) {
      heroAsideCount.textContent = open.length
        ? `${open.length} ${App.pluralTournaments(open.length)}`
        : 'закрыта';
    }

    if (!open.length) {
      heroAsideBody.innerHTML = total
        ? '<p class="hero-aside__empty">Набор в этом сезоне закрыт. Следующий турнир появится здесь.</p>'
        : '<p class="hero-aside__empty">Турниры ещё не созданы.</p>';
      return;
    }

    heroAsideBody.innerHTML = open.map((tournament) => `
      <a class="hero-tournament" href="./register.html?tournament=${encodeURIComponent(tournament.id)}">
        <span class="hero-tournament__game">${App.esc(App.gameName(tournament.game))}</span>
        <span class="hero-tournament__name">${App.esc(tournament.name)}</span>
        ${tournament.startsAt ? `<span class="hero-tournament__meta">${App.esc(App.fmtDate(tournament.startsAt, true))}</span>` : ''}
        <span class="hero-tournament__meta">
          ${tournament.teamsCount} ${App.esc(App.pluralTeams(tournament.teamsCount))} · заявки открыты
        </span>
      </a>`).join('');
  }

  function avatars(preview) {
    if (!preview || !preview.length) {
      return '<span class="tournament-card__teams-text">Состав пока не сформирован</span>';
    }
    return `
      <div class="avatar-stack">
        ${preview.map((team) => `<span class="team-avatar" title="${App.esc(team.name)}">${App.esc(App.teamInitials(team.name))}</span>`).join('')}
      </div>`;
  }

  function cardMarkup(tournament) {
    const isOpen = tournament.status === 'open';
    const champion = tournament.champion
      ? `<div class="tournament-card__champion">Победитель: ${App.esc(tournament.champion.name)}</div>`
      : '';
    const action = isOpen
      ? `<a class="btn btn--primary" href="./register.html?tournament=${encodeURIComponent(tournament.id)}">Подать заявку</a>`
      : `<span class="btn btn--ghost is-disabled">${tournament.status === 'finished' ? 'Турнир завершён' : 'Регистрация закрыта'}</span>`;

    return `
      <article class="tournament-card" data-game="${App.esc(tournament.game)}">
        <div class="tournament-card__top">
          <span class="game-mark game-mark--${tournament.game === 'dota' ? 'dota' : 'cs'}">${tournament.game === 'dota' ? 'Dota 2' : 'CS 2'}</span>
          <span class="status-badge status-badge--${App.esc(tournament.status)}">${App.esc(App.statusLabel(tournament.status))}</span>
        </div>

        <div class="tournament-card__body">
          <h3>${App.esc(tournament.name)}</h3>
          <p class="tournament-card__desc">${App.esc(tournament.description || 'Турнир школы №149 по ' + App.gameName(tournament.game))}</p>

          <div class="tournament-card__meta">
            <span><b>${tournament.teamsCount}</b> ${App.esc(App.pluralTeams(tournament.teamsCount))}</span>
            <span><b>${tournament.matchesPlayed}</b> ${App.esc(App.matchesPhrase(tournament.matchesPlayed))}</span>
            <span>${tournament.size ? `сетка на <b>${tournament.size}</b>` : 'сетка не собрана'}</span>
            ${tournament.startsAt ? `<span>${App.esc(App.fmtDate(tournament.startsAt, true))}</span>` : ''}
          </div>

          <div class="tournament-card__teams">
            ${avatars(tournament.teamPreview)}
            <span class="tournament-card__teams-text">
              ${tournament.teamsCount
                ? `${tournament.teamsCount} ${App.pluralTeams(tournament.teamsCount)} в заявке`
                : 'Станьте первой командой турнира'}
            </span>
          </div>
          ${champion}
        </div>

        <div class="tournament-card__actions">
          <a class="btn btn--ghost" href="./bracket.html?id=${encodeURIComponent(tournament.id)}">
            ${tournament.hasBracket ? 'Смотреть сетку' : 'Страница турнира'}
          </a>
          ${action}
        </div>
      </article>`;
  }

  function renderTournaments(tournaments) {
    if (!tournaments || tournaments.length === 0) {
      grid.innerHTML = `
        <div class="panel" style="grid-column:1/-1;">
          <div class="empty">
            <b>Турниры пока не созданы</b>
            <span>Организатор может добавить их в редакторе данных.</span>
          </div>
        </div>`;
      return;
    }
    grid.innerHTML = tournaments.map(cardMarkup).join('');
  }

  (async function init() {
    try {
      const data = await App.ready();
      applySiteContent(data.site);
      renderStats(data.stats);
      renderHeroAside(data.tournaments);
      renderTournaments(data.tournaments);
    } catch (error) {
      grid.innerHTML = `
        <div class="panel" style="grid-column:1/-1;">
          <div class="empty">
            <b>Не удалось загрузить турниры</b>
            <span>${App.esc(error.message)}</span>
          </div>
        </div>`;
      if (heroAsideBody) {
        heroAsideBody.innerHTML = '<p class="hero-aside__empty">Не удалось загрузить данные. Обновите страницу.</p>';
      }
      App.toast('Не удалось загрузить данные турниров', 'error');
    }
  })();
})();
