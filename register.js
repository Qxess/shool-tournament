/* ============================================================================
   НАСТРОЙКИ ОТПРАВКИ ЗАЯВОК В TELEGRAM
   ----------------------------------------------------------------------------
   1. Создайте бота у @BotFather и скопируйте его токен.
   2. Напишите боту /start, чтобы он мог присылать вам сообщения.
   3. Вставьте токен и ID чата в константы ниже.
   ID чата можно узнать у @userinfobot или из настроек бота в редакторе.

   ВАЖНО: файл публичный, поэтому используйте отдельного бота для заявок.
   Если токен попадёт в чужие руки — перевыпустите его в @BotFather.
   ========================================================================== */
const TG_BOT_TOKEN = 'ВСТАВЬТЕ_ТОКЕН_СЮДА';
const TG_CHAT_ID = 'ВСТАВЬТЕ_CHAT_ID_СЮДА';

(function () {
  const ui = {
    formCard: document.getElementById('formCard'),
    form: document.getElementById('registerForm'),
    tournament: document.getElementById('tournament'),
    tournamentHint: document.getElementById('tournamentHint'),
    formNotice: document.getElementById('formNotice'),
    formError: document.getElementById('formError'),
    submitBtn: document.getElementById('submitBtn'),
    submitHint: document.getElementById('submitHint'),
    registerEmpty: document.getElementById('registerEmpty'),
    contactText: document.getElementById('contactText'),
    asideTelegram: document.getElementById('asideTelegram')
  };

  const state = {
    tournaments: [],
    site: null,
    telegramUrl: '',
    bot: { token: '', chatId: '', ready: false }
  };

  const PLACEHOLDER = /ВСТАВЬТЕ|PASTE|YOUR_|CHAT_ID_СЮДА/i;

  function readBot(site) {
    // Константы в начале файла имеют приоритет. Если они не заполнены,
    // берём настройки из редактора (data/site.json) — так форма продолжает
    // работать, даже если бот настроен через админку.
    const tokenConstant = String(TG_BOT_TOKEN || '').trim();
    const chatConstant = String(TG_CHAT_ID || '').trim();
    const token = tokenConstant && !PLACEHOLDER.test(tokenConstant)
      ? tokenConstant
      : String(site?.botToken || '').trim();
    const chatId = chatConstant && !PLACEHOLDER.test(chatConstant)
      ? chatConstant
      : String(site?.botChatId || '').trim();
    return { token, chatId, ready: Boolean(token && chatId) };
  }

  function renderContacts() {
    const site = state.site || {};
    state.telegramUrl = App.telegramUrl(site);
    state.bot = readBot(site);

    if (site.contact) {
      ui.contactText.textContent = site.contact;
    } else if (state.bot.ready) {
      ui.contactText.textContent = 'Заявки приходят организатору в Telegram.';
    } else {
      ui.contactText.textContent = 'Организатор ещё не указал контакт. Заявку можно передать лично.';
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
        ? 'Заявка сразу уйдёт организатору в Telegram.'
        : 'Отправка ещё не настроена: добавьте токен и ID чата в js/register.js.';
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
    if (!ui.submitBtn.dataset.busy) {
      ui.submitBtn.disabled = !isOpen;
    }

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

  function clean(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function collectRoster(nickName, className) {
    const nickInputs = [...ui.form.querySelectorAll(`input[name="${nickName}"]`)];
    const classInputs = [...ui.form.querySelectorAll(`input[name="${className}"]`)];
    return nickInputs.map((input, index) => ({
      nick: clean(input.value),
      grade: clean(classInputs[index]?.value)
    }));
  }

  function validateRoster(main, subs) {
    if (main.some((player) => !player.nick)) {
      return 'Укажите никнейм всех пяти игроков основного состава.';
    }
    if (main.some((player) => !player.grade)) {
      return 'Укажите класс каждого игрока основного состава, например «9А».';
    }

    for (const player of subs) {
      if (!player.nick && !player.grade) continue;
      if (!player.nick) return 'Укажите никнейм запасного игрока или очистите его класс.';
      if (!player.grade) return 'Укажите класс запасного игрока, например «9Б».';
    }

    const seen = new Set();
    for (const player of main.concat(subs.filter((item) => item.nick))) {
      const key = player.nick.toLocaleLowerCase('ru');
      if (seen.has(key)) return `Игрок «${player.nick}» указан дважды.`;
      seen.add(key);
    }
    return '';
  }

  function escapeTelegram(value) {
    return String(value ?? '').replace(/[&<>]/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;'
    }[character]));
  }

  function buildText(tournament, teamName, captain, roster) {
    const esc = escapeTelegram;
    const lines = [
      '🏆 <b>Новая заявка на турнир</b>',
      '',
      `<b>Турнир:</b> ${esc(App.gameName(tournament.game))} · ${esc(tournament.name)}`,
      `<b>Команда:</b> ${esc(teamName)}`,
      `<b>Капитан:</b> ${esc(captain)}`,
      '',
      '<b>Основной состав</b>',
      ...roster.main.map((player, index) => `${index + 1}. ${esc(player.nick)} — ${esc(player.grade)}`)
    ];

    if (roster.subs.length) {
      lines.push(
        '',
        '<b>Запасные</b>',
        ...roster.subs.map((player, index) => `${index + 1}. ${esc(player.nick)} — ${esc(player.grade)}`)
      );
    }

    lines.push('', `<i>Отправлено с сайта «${esc(state.site?.siteName || 'Лига школы №149')}»</i>`);
    return lines.join('\n');
  }

  async function sendToBot(text) {
    const { token, chatId } = state.bot;
    if (!token || !chatId) {
      return {
        ok: false,
        error: 'отправка не настроена. Укажите TG_BOT_TOKEN и TG_CHAT_ID в js/register.js.'
      };
    }

    const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
    const body = new URLSearchParams({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: 'true'
    });

    try {
      const response = await fetch(endpoint, { method: 'POST', body });
      const result = await response.json().catch(() => null);
      if (result?.ok) return { ok: true };
      return {
        ok: false,
        error: result?.description || `Telegram ответил кодом ${response.status}.`
      };
    } catch {
      return {
        ok: false,
        error: 'Проверьте интернет и попробуйте ещё раз.'
      };
    }
  }

  function setBusy(busy) {
    if (busy) {
      ui.submitBtn.dataset.busy = '1';
      ui.submitBtn.disabled = true;
      ui.submitBtn.textContent = 'Отправка...';
      ui.submitBtn.setAttribute('aria-busy', 'true');
    } else {
      delete ui.submitBtn.dataset.busy;
      ui.submitBtn.removeAttribute('aria-busy');
      ui.submitBtn.textContent = 'Отправить заявку';
      syncTournamentState();
    }
  }

  function showNotice(message) {
    ui.formNotice.innerHTML = `${App.icon('check', 16)}<span>${App.esc(message)}</span>`;
    ui.formNotice.hidden = false;
  }

  function hideNotice() {
    ui.formNotice.hidden = true;
    ui.formNotice.innerHTML = '';
  }

  function resetForm(tournamentId) {
    ui.form.reset();
    if (tournamentId && [...ui.tournament.options].some((option) => option.value === tournamentId)) {
      ui.tournament.value = tournamentId;
    }
    syncTournamentState();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    ui.formError.textContent = '';
    hideNotice();

    const tournament = selectedTournament();
    if (!tournament || tournament.status !== 'open') {
      ui.formError.textContent = 'Регистрация в этот турнир закрыта. Выберите другой турнир.';
      return;
    }

    const main = collectRoster('player', 'playerClass');
    const subs = collectRoster('sub', 'subClass');
    const rosterError = validateRoster(main, subs);
    if (rosterError) {
      ui.formError.textContent = rosterError;
      return;
    }

    const teamName = clean(ui.form.elements.teamName.value);
    const captain = clean(ui.form.elements.captain.value);
    if (teamName.length < 2) {
      ui.formError.textContent = 'Укажите название команды.';
      return;
    }
    if (captain.length < 2) {
      ui.formError.textContent = 'Укажите контакт капитана.';
      return;
    }

    if (!state.bot.ready) {
      ui.formError.textContent = 'Отправка пока не настроена: добавьте TG_BOT_TOKEN и TG_CHAT_ID в js/register.js.';
      return;
    }

    const roster = {
      main,
      subs: subs.filter((player) => player.nick)
    };
    const text = buildText(tournament, teamName, captain, roster);

    setBusy(true);
    try {
      const result = await sendToBot(text);
      if (result.ok) {
        showNotice('Заявка успешно отправлена организаторам!');
        App.toast('Заявка успешно отправлена организаторам!', 'ok');
        resetForm(tournament.id);
        return;
      }
      ui.formError.textContent = `Не удалось отправить заявку. ${result.error}`;
      App.toast('Не удалось отправить заявку', 'error');
    } finally {
      setBusy(false);
    }
  }

  ui.form.addEventListener('submit', handleSubmit);
  ui.tournament.addEventListener('change', syncTournamentState);
  ui.form.addEventListener('input', hideNotice);
  ui.form.addEventListener('change', hideNotice);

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
