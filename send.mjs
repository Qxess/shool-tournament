// Netlify Function v2: приём заявки с сайта и отправка в Telegram.
// Адрес: https://<сайт>.netlify.app/send
//
// Переменные окружения (Site configuration → Environment variables):
//   TG_BOT_TOKEN    — токен бота из @BotFather;
//   TG_CHAT_ID      — ID чата организатора;
//   TG_THREAD_ID    — необязательно, ID темы в форум-группе;
//   ALLOWED_ORIGINS — необязательно, адреса сайта через запятую.

const TEXT_LIMIT = 4000;
const BODY_LIMIT = 20000;
const RATE_MAX = 8;
const RATE_WINDOW = 10 * 60 * 1000;

const hits = new Map();

export const config = { path: '/send' };

function allowedOrigin(origin) {
  const list = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (!list.length) return '*';

  const clean = String(origin || '').trim().replace(/\/+$/, '');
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

function rateOk(ip) {
  const now = Date.now();
  const times = (hits.get(ip) || []).filter((time) => now - time < RATE_WINDOW);
  if (times.length >= RATE_MAX) {
    hits.set(ip, times);
    return false;
  }
  times.push(now);
  hits.set(ip, times);
  return true;
}

async function telegram(method, params = {}) {
  const token = String(process.env.TG_BOT_TOKEN || '').trim();
  if (!token) throw new Error('В настройках сайта не задан TG_BOT_TOKEN.');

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
    throw new Error('Посредник не смог связаться с Telegram.');
  }

  const data = await response.json().catch(() => null);
  if (!data?.ok) {
    throw new Error(data?.description || `Telegram ответил кодом ${response.status}.`);
  }
  return data.result;
}

export default async (request) => {
  const origin = request.headers.get('origin') || '';
  const allowed = allowedOrigin(origin);
  const headers = corsHeaders(allowed);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (!allowed) {
    return json({ ok: false, error: 'Этот сайт не разрешён для отправки заявок.' }, 403, headers);
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'Используйте POST.' }, 405, headers);
  }

  const ip = request.headers.get('x-nf-client-connection-ip') || 'unknown';
  if (!rateOk(ip)) {
    return json(
      { ok: false, error: 'Слишком много заявок подряд. Подождите несколько минут.' },
      429,
      headers
    );
  }

  const chatId = String(process.env.TG_CHAT_ID || '').trim();
  if (!chatId) {
    return json({ ok: false, error: 'В настройках сайта не задан TG_CHAT_ID.' }, 500, headers);
  }

  let payload = null;
  try {
    const raw = await request.text();
    if (raw.length > BODY_LIMIT) {
      return json({ ok: false, error: 'Слишком большое сообщение.' }, 413, headers);
    }
    payload = JSON.parse(raw || '{}');
  } catch {
    return json({ ok: false, error: 'Некорректный запрос: ожидается JSON.' }, 400, headers);
  }

  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (text.length < 10) {
    return json({ ok: false, error: 'Сообщение пустое или слишком короткое.' }, 400, headers);
  }
  if (text.length > TEXT_LIMIT) {
    return json({ ok: false, error: `Сообщение длиннее ${TEXT_LIMIT} символов.` }, 400, headers);
  }

  try {
    const message = await telegram('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: 'true',
      message_thread_id: process.env.TG_THREAD_ID
    });
    return json({ ok: true, messageId: message?.message_id ?? null }, 200, headers);
  } catch (error) {
    return json(
      { ok: false, error: error instanceof Error ? error.message : 'Неизвестная ошибка.' },
      502,
      headers
    );
  }
};
