/**
 * Cloudflare Worker: приём заявок с сайта и отправка их в Telegram.
 *
 * Зачем нужен: из российских сетей api.telegram.org часто недоступен,
 * поэтому браузер посетителя не может отправить сообщение напрямую.
 * Сайт отправляет заявку сюда, а Worker уже обращается к Telegram
 * со своих серверов. Токен бота хранится в секретах Worker'а и не
 * попадает в публичные файлы сайта.
 *
 * Переменные окружения:
 *   TG_BOT_TOKEN    (секрет) — токен бота из @BotFather;
 *   TG_CHAT_ID      (секрет) — ID чата, куда приходят заявки
 *                              (сначала напишите боту /start);
 *   TG_THREAD_ID    (необязательно) — ID темы в форум-группе;
 *   ALLOWED_ORIGINS (необязательно) — адреса сайта через запятую.
 *                   Если не задано, разрешены запросы с любого сайта.
 *
 * Адреса:
 *   GET  /health  — проверка: жив ли Worker и видит ли он бота;
 *   POST /        — тело {"text": "..."} — отправка сообщения.
 */

const TEXT_LIMIT = 4000;
const BODY_LIMIT = 20000;
const RATE_LIMIT_MAX = 8;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const HITS_TTL_MS = 60 * 60 * 1000;

const recentHits = new Map();
let lastCleanup = 0;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = resolveOrigin(origin, env);
    const cors = corsHeaders(allowedOrigin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (!allowedOrigin) {
      return json({ ok: false, error: 'Этот сайт не разрешён для отправки заявок.' }, 403, cors);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      return handleHealth(env, cors);
    }

    if (request.method === 'POST' && (path === '/' || path === '/send')) {
      return handleSend(request, env, cors);
    }

    return json({ ok: false, error: 'Неизвестный адрес запроса.' }, 404, cors);
  }
};

async function handleHealth(env, cors) {
  try {
    const me = await telegram(env, 'getMe');
    return json({ ok: true, username: me?.username || '' }, 200, cors);
  } catch (error) {
    return json({ ok: false, error: errorMessage(error) }, 200, cors);
  }
}

async function handleSend(request, env, cors) {
  const chatId = String(env.TG_CHAT_ID || '').trim();
  if (!chatId) {
    return json(
      { ok: false, error: 'В настройках Worker\'а не задан секрет TG_CHAT_ID.' },
      500,
      cors
    );
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!allowRequest(ip)) {
    return json(
      { ok: false, error: 'Слишком много заявок подряд. Подождите несколько минут.' },
      429,
      cors
    );
  }

  let payload = null;
  try {
    const raw = await request.text();
    if (raw.length > BODY_LIMIT) {
      return json({ ok: false, error: 'Слишком большое сообщение.' }, 413, cors);
    }
    payload = JSON.parse(raw || '{}');
  } catch {
    return json({ ok: false, error: 'Некорректный запрос: ожидается JSON.' }, 400, cors);
  }

  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (text.length < 10) {
    return json({ ok: false, error: 'Сообщение пустое или слишком короткое.' }, 400, cors);
  }
  if (text.length > TEXT_LIMIT) {
    return json({ ok: false, error: `Сообщение длиннее ${TEXT_LIMIT} символов.` }, 400, cors);
  }

  try {
    const message = await telegram(env, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: 'true',
      message_thread_id: env.TG_THREAD_ID
    });
    return json({ ok: true, messageId: message?.message_id ?? null }, 200, cors);
  } catch (error) {
    return json({ ok: false, error: errorMessage(error) }, 502, cors);
  }
}

async function telegram(env, method, params = {}) {
  const token = String(env.TG_BOT_TOKEN || '').trim();
  if (!token) {
    throw new Error('В настройках Worker\'а не задан секрет TG_BOT_TOKEN.');
  }

  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    body.set(key, String(value));
  }

  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      body
    });
  } catch {
    throw new Error('Worker не смог связаться с Telegram. Попробуйте отправить заявку ещё раз.');
  }

  const data = await response.json().catch(() => null);
  if (!data?.ok) {
    throw new Error(data?.description || `Telegram ответил кодом ${response.status}.`);
  }
  return data.result;
}

function allowRequest(ip) {
  const now = Date.now();

  if (now - lastCleanup > HITS_TTL_MS) {
    lastCleanup = now;
    for (const [key, times] of recentHits) {
      const fresh = times.filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
      if (fresh.length) recentHits.set(key, fresh);
      else recentHits.delete(key);
    }
  }

  const times = (recentHits.get(ip) || []).filter(
    (time) => now - time < RATE_LIMIT_WINDOW_MS
  );
  if (times.length >= RATE_LIMIT_MAX) {
    recentHits.set(ip, times);
    return false;
  }
  times.push(now);
  recentHits.set(ip, times);
  return true;
}

function resolveOrigin(origin, env) {
  const list = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (!list.length) return '*';

  const clean = String(origin || '').trim().replace(/\/+$/, '');
  // Запрос не из браузера (curl, проверка) — Origin не приходит.
  if (!clean) return list[0];
  return list.includes(clean) ? clean : null;
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra
    }
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : 'Неизвестная ошибка.';
}
