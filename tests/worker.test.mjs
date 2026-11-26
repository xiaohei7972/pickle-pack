import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { handleAiStatusRequest, handleAiParseRequest } from '../worker.js';

test('GET /api/ai-status reports server key and passcode state accurately', async () => {
  const res = handleAiStatusRequest({
    DEEPSEEK_API_KEY: 'sk-test-secret',
    ACCESS_PASSCODE: '8899',
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.proxyAvailable, true);
  assert.equal(body.hasServerKey, true);
  assert.equal(body.requiresPasscode, true);
  assert.equal(body.defaultModel, 'deepseek-flash');
});

test('POST /api/ai-parse rejects wrong passcode with 401', async () => {
  const req = new Request('https://pickle-pack.example/api/ai-parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'wrong', payload: { model: 'deepseek-flash', messages: [] } }),
  });
  const res = await handleAiParseRequest(req, {
    DEEPSEEK_API_KEY: 'sk-test-secret',
    ACCESS_PASSCODE: '8899',
  });
  assert.equal(res.status, 401);
});

test('POST /api/ai-parse locks upstream URL to DeepSeek when using server secret key', async () => {
  let calledUrl = '';
  let calledAuth = '';
  const mockFetch = async (url, init) => {
    calledUrl = url;
    calledAuth = init.headers.Authorization;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const req = new Request('https://pickle-pack.example/api/ai-parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      // Even if a malicious client passes an arbitrary URL, the server key must NOT be sent there
      apiUrl: 'https://evil.example/steal',
      passcode: '8899',
      payload: { model: 'deepseek-flash', messages: [] },
    }),
  });

  const res = await handleAiParseRequest(
    req,
    { DEEPSEEK_API_KEY: 'sk-server-only', ACCESS_PASSCODE: '8899' },
    mockFetch
  );

  assert.equal(res.status, 200);
  assert.equal(calledUrl, 'https://api.deepseek.com/chat/completions');
  assert.equal(calledAuth, 'Bearer sk-server-only');
});

test('worker delegates non-API requests to ASSETS binding', async () => {
  let assetFetched = false;
  const res = await worker.fetch(new Request('https://pickle-pack.example/'), {
    ASSETS: {
      async fetch() {
        assetFetched = true;
        return new Response('<html>ok</html>', { status: 200 });
      },
    },
  });
  assert.equal(assetFetched, true);
  assert.equal(res.status, 200);
});
