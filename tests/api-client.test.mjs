import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest } from '../src/api-client.js';

test('request timeout covers reading the response body even with an external signal', async (t) => {
  for (const signal of [undefined, new AbortController().signal]) {
    t.mock.method(globalThis, 'fetch', async (_path, options) => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
    }));
    let guard;
    try {
      await assert.rejects(Promise.race([
        apiRequest('/api/resumes', { timeoutMs: 10, signal }),
        new Promise((_resolve, reject) => { guard = setTimeout(() => reject(new Error('timeout did not cover body')), 200); }),
      ]), /请求超时/);
    } finally { clearTimeout(guard); }
  }
});

test('invalid successful responses produce an actionable error instead of an empty payload', async (t) => {
  for (const body of ['null', '[]', '<html>gateway error</html>']) {
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 200 }));
    await assert.rejects(apiRequest('/api/login'), /响应格式/);
  }
});

test('request client preserves JSON and multipart payloads and server error messages', async (t) => {
  const form = new FormData();
  form.append('resume', new Blob(['pdf']), 'resume.pdf');
  t.mock.method(globalThis, 'fetch', async (_path, options) => {
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.body, form);
    assert.equal(options.headers, undefined);
    return Response.json({ resume: { id: 'uploaded' } });
  });
  assert.deepEqual(await apiRequest('/api/resumes', { method: 'POST', body: form }), { resume: { id: 'uploaded' } });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: '邮箱或密码不正确。' }, { status: 401 }));
  await assert.rejects(apiRequest('/api/login'), /邮箱或密码不正确/);
});

test('explicit cancellation is distinct from a timeout', async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_path, options) => {
    controller.abort();
    assert.equal(options.signal.aborted, true);
    throw new DOMException('Aborted', 'AbortError');
  });
  await assert.rejects(apiRequest('/api/jobs', { signal: controller.signal }), /请求已取消/);
});

test('already cancelled requests do not start a network operation', async (t) => {
  const controller = new AbortController();
  controller.abort();
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ jobs: [] }));
  await assert.rejects(apiRequest('/api/jobs', { signal: controller.signal }), /请求已取消/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('JSON requests preserve standard Headers and explicit content types', async (t) => {
  const received = [];
  t.mock.method(globalThis, 'fetch', async (_path, options) => {
    received.push(new Headers(options.headers));
    return Response.json({ ok: true });
  });
  await apiRequest('/api/jobs', { headers: new Headers({ Accept: 'application/json' }) });
  await apiRequest('/api/jobs', { method: 'POST', body: '{}', headers: [['content-type', 'application/custom+json']] });
  assert.equal(received[0].get('accept'), 'application/json');
  assert.equal(received[0].get('content-type'), 'application/json');
  assert.equal(received[1].get('content-type'), 'application/custom+json');
});

test('blank server errors retain actionable feedback for login and API failures', async (t) => {
  for (const error of ['', '  \n\t']) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error }, { status: 401 }));
    await assert.rejects(apiRequest('/api/login'), /请求失败，请稍后再试/);
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: ' ' }, { status: 404 }));
  await assert.rejects(apiRequest('/api/jobs'), /没有连接后端接口/);
});
