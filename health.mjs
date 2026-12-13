// Netlify Function v2: проверка подключения посредника.
// Адрес: https://<сайт>.netlify.app/health

export const config = { path: '/health' };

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

  const token = String(process.env.TG_BOT_TOKEN || '').trim();
  if (!token) {
    return json({ ok: false, error: 'В настройках сайта не задан TG_BOT_TOKEN.' }, 200, headers);
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, { method: 'POST' });
    const data = await response.json().catch(() => null);
    if (!data?.ok) {
      return json(
        { ok: false, error: data?.description || `Telegram ответил кодом ${response.status}.` },
        200,
        headers
      );
    }
    return json({ ok: true, username: data.result?.username || '' }, 200, headers);
  } catch {
    return json({ ok: false, error: 'Посредник не смог связаться с Telegram.' }, 200, headers);
  }
};
