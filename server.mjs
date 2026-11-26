import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readRequestBody(req, maxBytes = 15 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('请求体过大（超过 15MB）');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

const DEFAULT_SERVER_API_URL = 'https://api.deepseek.com/chat/completions';

async function handleAiProxy(req, res) {
  try {
    const raw = await readRequestBody(req);
    const { apiUrl, apiKey, passcode, payload } = JSON.parse(raw);

    if (!payload) {
      return sendJson(res, 400, { error: '缺少 payload 参数' });
    }

    const requiredPasscode = String(process.env.ACCESS_PASSCODE || '').trim();
    if (requiredPasscode && String(passcode || '').trim() !== requiredPasscode) {
      return sendJson(res, 401, { error: '访问口令错误或未填写，请在「4. 词典与设置」中输入正确口令' });
    }

    const clientKey = String(apiKey || '').trim();
    const serverKey = String(process.env.AI_API_KEY || process.env.DEEPSEEK_API_KEY || '').trim();
    const usingServerKey = !clientKey && Boolean(serverKey);
    const finalKey = clientKey || serverKey;

    if (!finalKey) {
      return sendJson(res, 400, { error: '未提供 API Key（可在网页设置填入，或设置环境变量 DEEPSEEK_API_KEY）' });
    }

    const targetUrl = usingServerKey
      ? String(process.env.AI_API_URL || DEFAULT_SERVER_API_URL).trim()
      : String(apiUrl || DEFAULT_SERVER_API_URL).trim();

    const parsedUrl = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return sendJson(res, 400, { error: '仅支持 http/https 接口地址' });
    }

    const upstream = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${finalKey}`,
      },
      body: JSON.stringify(payload),
    });

    const text = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    });
    res.end(text);
  } catch (err) {
    sendJson(res, 502, { error: `代理请求失败：${err.message}` });
  }
}

async function handleStatic(req, res) {
  const urlPath = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, relPath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(fullPath);
    const targetPath = stat.isDirectory() ? path.join(fullPath, 'index.html') : fullPath;
    const ext = path.extname(targetPath).toLowerCase();
    const content = await fs.readFile(targetPath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/health') {
      return sendJson(res, 200, { ok: true, mode: 'local-server' });
    }
    if (req.method === 'GET' && req.url === '/api/ai-status') {
      return sendJson(res, 200, {
        ok: true,
        proxyAvailable: true,
        hasServerKey: Boolean(process.env.AI_API_KEY || process.env.DEEPSEEK_API_KEY),
        requiresPasscode: Boolean(process.env.ACCESS_PASSCODE),
        defaultModel: process.env.AI_DEFAULT_MODEL || 'deepseek-flash',
      });
    }
    if (req.method === 'POST' && req.url === '/api/ai-parse') {
      return handleAiProxy(req, res);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return handleStatic(req, res);
    }
    res.writeHead(405);
    res.end('Method Not Allowed');
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const server = createServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log('\n🥬 腌菜海带打包与标签小工具已启动！');
    console.log(`   电脑访问：http://localhost:${PORT}`);
    const lanUrls = getLanUrls(PORT);
    for (const u of lanUrls) {
      console.log(`   手机同Wi-Fi访问：${u}`);
    }
    console.log('   按 Ctrl+C 停止服务\n');
  });
}
