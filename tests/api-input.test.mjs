import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from '../functions/_lib/api.js';

test('JSON request reader tolerates non-object payloads without crashing handlers', async () => {
  for (const body of ['null', '[]', '42', 'true', '"hello"', '{broken']) {
    const request = new Request('https://example.test/api/login', { method: 'POST', body });
    assert.deepEqual(await readJson(request), {});
  }
  const body = { email: 'student@example.test', password: 'example-password' };
  assert.deepEqual(await readJson(new Request('https://example.test/api/login', {
    method: 'POST', body: JSON.stringify(body),
  })), body);
});
