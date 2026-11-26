const DEFAULT_SERVER_API_URL = 'https://api.deepseek.com/chat/completions';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function handleAiStatusRequest(env = {}) {
  return jsonResponse({
    ok: true,
    proxyAvailable: true,
    hasServerKey: Boolean(env.AI_API_KEY || env.DEEPSEEK_API_KEY),
    requiresPasscode: Boolean(env.ACCESS_PASSCODE),
    defaultModel: env.AI_DEFAULT_MODEL || 'deepseek-flash',
  });
}

export async function handleAiParseRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400);
  }

  const { apiUrl, apiKey, passcode, payload } = body || {};
  if (!payload || typeof payload !== 'object') {
    return jsonResponse({ error: '缺少 payload 参数' }, 400);
  }

  // Optional family passcode guard to prevent unauthorized usage of your Worker quota
  const requiredPasscode = String(env.ACCESS_PASSCODE || '').trim();
  if (requiredPasscode && String(passcode || '').trim() !== requiredPasscode) {
    return jsonResponse(
      { error: '访问口令错误或未填写，请在「4. 词典与设置」中输入正确的云端访问口令' },
      401
    );
  }

  const clientKey = String(apiKey || '').trim();
  const serverKey = String(env.AI_API_KEY || env.DEEPSEEK_API_KEY || '').trim();
  const usingServerKey = !clientKey && Boolean(serverKey);
  const finalKey = clientKey || serverKey;

  if (!finalKey) {
    return jsonResponse(
      { error: '未配置 API Key：请在 Cloudflare Workers Secret 中设置 DEEPSEEK_API_KEY，或在网页设置中填入你的 API Key' },
      400
    );
  }

  // Security: when using the server's secret key, lock upstream URL to env.AI_API_URL or official DeepSeek endpoint
  // so an untrusted client cannot redirect the server's secret Authorization header to an arbitrary host.
  const targetUrlStr = usingServerKey
    ? String(env.AI_API_URL || DEFAULT_SERVER_API_URL).trim()
    : String(apiUrl || DEFAULT_SERVER_API_URL).trim();

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrlStr);
  } catch {
    return jsonResponse({ error: 'API 接口地址格式无效' }, 400);
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return jsonResponse({ error: '仅支持 http/https 接口地址' }, 400);
  }

  try {
    const upstream = await fetchImpl(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${finalKey}`,
      },
      body: JSON.stringify(payload),
    });

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonResponse({ error: `上游 AI 接口请求失败：${err.message}` }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/ai-status' && request.method === 'GET') {
      return handleAiStatusRequest(env);
    }

    if (url.pathname === '/api/ai-parse') {
      return handleAiParseRequest(request, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static assets binding (ASSETS) not configured.', { status: 404 });
  },
};
