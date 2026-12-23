import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withPendingForm } from '../src/form-submission.js';

test('HR job creation prevents concurrent submissions and restores controls after failure', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("elements.adminForm.addEventListener('submit'");
  const end = source.indexOf("\nelements.accountUserForm.addEventListener", start);
  let handler;
  const attributes = new Map();
  const button = { disabled: false, textContent: '分析并添加' };
  const state = { jobs: [] };
  const elements = {
    adminForm: {
      addEventListener: (_name, callback) => { handler = callback; },
      getAttribute: (key) => attributes.get(key) ?? null,
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: (key) => attributes.delete(key),
      querySelectorAll: () => [button],
    },
    adminTitle: { value: '研发助理' },
    adminCity: { value: '杭州' },
    adminDescription: { value: '负责 Java 项目开发与维护。' },
    adminDialog: { close() {} },
  };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const apiRequest = async () => {
    calls += 1;
    await gate;
    throw new Error('网络不可用');
  };
  new Function('elements', 'state', 'apiRequest', 'enrichJob', 'render', 'renderAdminJobs', 'withPendingForm', source.slice(start, end))(
    elements, state, apiRequest, (job) => job, () => {}, () => {}, withPendingForm,
  );
  const event = { preventDefault() {} };
  const first = handler(event);
  const duplicate = handler(event);
  try {
    assert.equal(calls, 1);
    assert.equal(button.disabled, true);
    assert.equal(attributes.get('aria-busy'), 'true');
  } finally {
    release();
    await Promise.all([first, duplicate]);
  }
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '分析并添加');
  assert.equal(attributes.has('aria-busy'), false);
  assert.equal(state.adminResult, '网络不可用');
  assert.equal(elements.adminDescription.value, '负责 Java 项目开发与维护。');
  assert.deepEqual(state.jobs, []);
  await handler(event);
  assert.equal(calls, 2);
});
