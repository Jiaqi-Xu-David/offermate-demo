import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

async function fixture(apiRequest) {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("elements.logoutButton.addEventListener('click'");
  const end = source.indexOf("\nelements.refreshJobsButton", start);
  let handler;
  let loggedOut = false;
  const elements = {
    logoutButton: { disabled: false, textContent: '退出登录', addEventListener: (_name, callback) => { handler = callback; } },
    sessionStatus: { textContent: '' },
  };
  new Function('elements', 'apiRequest', 'showLogin', source.slice(start, end))(elements, apiRequest, () => { loggedOut = true; });
  return { elements, run: () => handler(), loggedOut: () => loggedOut };
}

test('failed logout keeps the workspace visible and offers a retry', async () => {
  const f = await fixture(async () => { throw new Error('offline'); });
  await f.run();
  assert.equal(f.loggedOut(), false);
  assert.match(f.elements.sessionStatus.textContent, /退出失败/);
  assert.equal(f.elements.logoutButton.disabled, false);
});

test('logout blocks repeated clicks until the server confirms completion', async () => {
  let resolve;
  let calls = 0;
  const f = await fixture(async () => { calls += 1; await new Promise((done) => { resolve = done; }); });
  const pending = f.run();
  assert.equal(f.elements.logoutButton.disabled, true);
  await f.run();
  assert.equal(calls, 1);
  resolve();
  await pending;
  assert.equal(f.loggedOut(), true);
  assert.equal(f.elements.logoutButton.textContent, '退出登录');
});
