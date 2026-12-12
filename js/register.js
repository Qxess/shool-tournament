(function () {
  const ui = {
    formCard: document.getElementById('formCard'),
    form: document.getElementById('registerForm'),
    tournament: document.getElementById('tournament'),
    tournamentHint: document.getElementById('tournamentHint'),
    formError: document.getElementById('formError'),
    submitBtn: document.getElementById('submitBtn'),
    submitHint: document.getElementById('submitHint'),
    successCard: document.getElementById('successCard'),
    successEyebrow: document.getElementById('successEyebrow'),
    successTitle: document.getElementById('successTitle'),
    successText: document.getElementById('successText'),
    successMeta: document.getElementById('successMeta'),
    applicationText: document.getElementById('applicationText'),
    openTelegramBtn: document.getElementById('openTelegramBtn'),
    copyAgainBtn: document.getElementById('copyAgainBtn'),
    downloadBtn: document.getElementById('downloadBtn'),
    againBtn: document.getElementById('againBtn'),
    successBracket: document.getElementById('successBracket'),
    registerEmpty: document.getElementById('registerEmpty'),
    contactText: document.getElementById('contactText'),
    asideTelegram: document.getElementById('asideTelegram')
  };

  const state = {
    tournaments: [],
    site: null,
    telegramUrl: '',
    bot: { token: '', chatId: '', ready: false },
    last: null
  };

  function readBot(site) {
    const token = String(site?.botToken || '').trim();
    const chatId = String(site?.botChatId || '').trim();
    return { token, chatId, ready: Boolean(token && chatId) };
  }

  function defaultSubmitLabel() {
    return state.bot.ready ? 'Отправить заявку' : 'Собрать заявку';
  }

  function renderContacts() {
    const site = state.site || {};
    state.telegramUrl = App.telegramUrl(site);
    state.bot = readBot(site);

    if (site.contact) {
      ui.contactText.textContent = site.contact;
    } else if (state.bot.ready) {
      ui.contactText.textContent = 'Заявки приходят организатору в Telegram.';
    } else if (state.telegramUrl) {
      ui.contactText.textContent = 'Заявку можно отправить организатору в Telegram.';
    } else {
      ui.contactText.textContent = 'Организатор ещё не указал контакт. Заявку можно сохранить и передать лично.';
    }

    if (state.telegramUrl) {
      ui.asideTelegram.href = state.telegramUrl;
      ui.asideTelegram.textContent = 'Открыть бота';
      ui.asideTelegram.hidden = false;
    } else {
      ui.asideTelegram.hidden = true;
    }

    if (ui.submitHint) {
      ui.submitHint.textContent = state.bot.ready
        ? 'Заявка сразу отправится организатору в Telegram.'
        : 'Сайт подготовит текст заявки. Отправить его можно в Telegram или любым другим способом.';
    }
    if (ui.submitBtn && !ui.submitBtn.dataset.busy) {
      ui.submitBtn.textContent = defaultSubmitLabel();
    }
  }

  function requestedTournamentId() {
    return new URLSearchParams(window.location.search).get('tournament');
  }

  function selectedTournament() {
    return state.tournaments.find((tournament) => tournament.id === ui.tournament.value) || null;
  }

  function syncTournamentState() {
    const tournament = selectedTournament();
    const isOpen = tournament?.status === 'open';
    ui.submitBtn.disabled = !isOpen;

    if (!tournament) {
      ui.tournamentHint.textContent = '';
      return;
    }
    if (isOpen) {
      ui.tournamentHint.textContent = `Регистрация открыта. Уже заявлено команд: ${tournament.teamsCount}.`;
    } else {
      ui.tournamentHint.textContent = 'Регистрация в этот турнир закрыта — выбрать можно только открытый турнир.';
    }
  }

  function renderTournamentOptions() {
    const requested = requestedTournamentId();
    const open = state.tournaments.filter((tournament) => tournament.status === 'open');
    const options = state.tournaments.slice();

    if (!options.length || !open.length) {
      ui.formCard.hidden = true;
      ui.registerEmpty.hidden = false;
      return;
    }

    ui.registerEmpty.hidden = true;
    ui.formCard.hidden = false;

    ui.tournament.innerHTML = options.map((tournament) => {
      const closed = tournament.status !== 'open';
      const label = `${App.gameName(tournament.game)} · ${tournament.name}${closed ? ' — закрыта' : ''}`;
      return `<option value="${App.esc(tournament.id)}" ${closed ? 'data-closed="1"' : ''}>${App.esc(label)}</option>`;
    }).join('');

    const preferred = [requested, ...open.map((tournament) => tournament.id)]
      .find((id) => id && open.some((tournament) => tournament.id === id));

    if (preferred) ui.tournament.value = preferred;
    syncTournamentState();
  }

  function collectPlayers() {
    const main = [...ui.form.querySelectorAll('input[name="player"]')]
      .map((input) => input.value.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const subs = [...ui.form.querySelectorAll('input[name="sub"]')]
      .map((input) => input.value.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return { main, subs, all: main.concat(subs) };
  }

  function validatePlayers(players) {
    if (players.main.length !== 5) {
      return 'Заполните всех пять игроков основного состава.';
    }
    const seen = new Set();
    for (const player of players.all) {
      const key = player.toLocaleLowerCase('ru');
      if (seen.has(key)) return `Игрок «${player}» указан дважды.`;
      seen.add(key);
    }
    return '';
  }

  function buildText(tournament, teamName, captain, school, players) {
    const lines = [
      `Заявка на турнир: ${tournament.name} (${App.gameName(tournament.game)})`,
      `Команда: ${teamName}`,
      `Капитан: ${captain}`,
      `Школа и класс: ${school}`,
      '',
      'Основной состав:',
      ...players.main.map((player, index) => `${index + 1}. ${player}`)
    ];

    if (players.subs.length) {
      lines.push('', 'Запасные:', ...players.subs.map((player, index) => `${index + 1}. ${player}`));
    }

    lines.push('', `Отправлено с сайта «${state.site?.siteName || 'Школьная лига'}»`);
    return lines.join('\n');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Резервный способ для браузеров без Clipboard API.
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function sendToBot(text) {
    const { token, chatId } = state.bot;
    const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
    const body = new URLSearchParams({
      chat_id: chatId,
      text,
      disable_web_page_preview: 'true'
    });

    try {
      const response = await fetch(endpoint, { method: 'POST', body });
      const result = await response.json().catch(() => null);
      if (result?.ok) return { ok: true };
      return {
        ok: false,
        error: result?.description || `Telegram ответил кодом ${response.status}`
      };
    } catch (error) {
      // Если Telegram не отдал CORS-заголовки, пробуем непрозрачный запрос:
      // он всё равно доставляет сообщение, но ответ прочитать нельзя.
      try {
        await fetch(endpoint, { method: 'POST', mode: 'no-cors', body });
        return { ok: true };
      } catch {
        return { ok: false, error: error.message };
      }
    }
  }

  function showSuccess(tournament, payload, mode) {
    const sent = mode === 'sent';
    const fallback = mode === 'fallback';

    ui.formCard.hidden = true;
    ui.registerEmpty.hidden = true;
    ui.successCard.hidden = false;

    if (ui.successEyebrow) {
      ui.successEyebrow.textContent = sent ? 'Заявка отправлена' : 'Заявка готова';
    }
    ui.successTitle.textContent = sent
      ? 'Заявка у организатора'
      : fallback
        ? 'Отправьте вручную'
        : 'Остался один шаг';
    ui.successText.textContent = sent
      ? 'Заявка отправлена организатору в Telegram. Ответ придёт в чат с ботом.'
      : fallback
        ? 'Автоматическая отправка не удалась. Текст уже скопирован — откройте Telegram и отправьте его вручную.'
        : state.telegramUrl
          ? 'Текст заявки уже скопирован. Откройте чат с организатором и вставьте его в сообщение.'
          : 'Текст заявки готов. Скопируйте его и передайте организатору удобным способом.';

    ui.successMeta.innerHTML = `
      <div><dt>Турнир</dt><dd>${App.esc(App.gameName(tournament.game))} · ${App.esc(tournament.name)}</dd></div>
      <div><dt>Команда</dt><dd>${App.esc(payload.teamName)}</dd></div>
      <div><dt>Капитан</dt><dd>${App.esc(payload.captain)}</dd></div>
      <div><dt>Школа</dt><dd>${App.esc(payload.school)}</dd></div>`;

    ui.applicationText.value = payload.text;
    ui.successBracket.href = `./bracket.html?id=${encodeURIComponent(tournament.id)}`;

    if (state.telegramUrl) {
      ui.openTelegramBtn.href = state.telegramUrl;
      ui.openTelegramBtn.textContent = 'Открыть бота';
      ui.openTelegramBtn.hidden = false;
    } else {
      ui.openTelegramBtn.hidden = true;
    }

    ui.successCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    ui.formError.textContent = '';

    const tournament = selectedTournament();
    if (!tournament || tournament.status !== 'open') {
      ui.formError.textContent = 'Регистрация в этот турнир закрыта. Выберите другой турнир.';
      return;
    }

    const players = collectPlayers();
    const playerError = validatePlayers(players);
    if (playerError) {
      ui.formError.textContent = playerError;
      return;
    }

    const teamName = ui.form.teamName.value.replace(/\s+/g, ' ').trim();
    const captain = ui.form.captain.value.replace(/\s+/g, ' ').trim();
    const school = ui.form.school.value.replace(/\s+/g, ' ').trim();
    const text = buildText(tournament, teamName, captain, school, players);

    ui.submitBtn.dataset.busy = '1';
    ui.submitBtn.disabled = true;
    ui.submitBtn.textContent = state.bot.ready ? 'Отправляем…' : 'Готовим…';

    try {
      const copied = await copyText(text);
      state.last = { text, teamName, tournamentId: tournament.id, sent: false };

      if (state.bot.ready) {
        const result = await sendToBot(text);
        if (result.ok) {
          state.last.sent = true;
          showSuccess(tournament, { text, teamName, captain, school }, 'sent');
          App.toast('Заявка отправлена в Telegram', 'ok');
          return;
        }

        showSuccess(tournament, { text, teamName, captain, school }, 'fallback');
        App.toast(`Не удалось отправить автоматически: ${result.error}`, 'error');
        return;
      }

      showSuccess(tournament, { text, teamName, captain, school }, 'manual');
      if (copied) {
        App.toast('Текст заявки скопирован', 'ok');
      } else {
        App.toast('Скопируйте текст заявки вручную', 'error');
      }

      if (state.telegramUrl) {
        window.open(state.telegramUrl, '_blank', 'noopener');
      }
    } finally {
      delete ui.submitBtn.dataset.busy;
      ui.submitBtn.disabled = false;
      ui.submitBtn.textContent = defaultSubmitLabel();
    }
  }

  ui.form.addEventListener('submit', handleSubmit);
  ui.tournament.addEventListener('change', syncTournamentState);

  ui.copyAgainBtn.addEventListener('click', async () => {
    if (!state.last) return;
    const ok = await copyText(state.last.text);
    App.toast(ok ? 'Скопировано' : 'Не удалось скопировать — выделите текст вручную', ok ? 'ok' : 'error');
  });

  ui.downloadBtn.addEventListener('click', () => {
    if (!state.last) return;
    const safeName = state.last.teamName
      .toLocaleLowerCase('ru')
      .replace(/[^a-zа-яё0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'zayavka';
    const blob = new Blob([state.last.text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zayavka-${safeName}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });

  ui.againBtn.addEventListener('click', () => {
    ui.successCard.hidden = true;
    ui.formCard.hidden = false;
    if (!ui.tournament.value) {
      const firstOpen = state.tournaments.find((tournament) => tournament.status === 'open');
      if (firstOpen) ui.tournament.value = firstOpen.id;
    }
    syncTournamentState();
    ui.formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('teamName')?.focus();
  });

  (async function init() {
    try {
      const data = await App.ready();
      state.site = data.site;
      state.tournaments = data.tournaments || [];
      renderContacts();
      renderTournamentOptions();
    } catch (error) {
      ui.formCard.hidden = true;
      ui.registerEmpty.hidden = false;
      const paragraph = ui.registerEmpty.querySelector('p');
      if (paragraph) paragraph.textContent = `Не удалось загрузить турниры: ${error.message}`;
    }
  })();
})();
