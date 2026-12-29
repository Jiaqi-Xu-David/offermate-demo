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

test('HR job creation ignores stale results and rejects unconfirmed job IDs', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("elements.adminForm.addEventListener('submit'");
  const end = source.indexOf("\nelements.accountUserForm.addEventListener", start);
  let handler, finish, reject;
  const attributes = new Map();
  const original = { id: 'hr-one', role: 'hr' };
  const state = { currentUser: original, jobs: [], candidates: [] };
  let closed = 0;
  let rendered = 0;
  const elements = {
    adminForm: {
      addEventListener: (_name, callback) => { handler = callback; },
      getAttribute: (key) => attributes.get(key) ?? null,
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: (key) => attributes.delete(key),
      querySelectorAll: () => [],
    },
    adminTitle: { value: '研发助理' }, adminCity: { value: '杭州' },
    adminDescription: { value: '负责 Java 开发。' },
    adminDialog: { close() { closed += 1; } },
  };
  new Function('elements', 'state', 'apiRequest', 'enrichJob', 'render', 'renderAdminJobs', 'withPendingForm', 'refreshHrCandidateMatches', source.slice(start, end))(
    elements, state, () => new Promise((resolve, fail) => { finish = resolve; reject = fail; }), (job) => job,
    () => { rendered += 1; }, () => { rendered += 1; }, withPendingForm, () => {},
  );
  const event = { preventDefault() {} };
  const job = { id: 'job-one', title: '研发助理', tags: ['Java'], salary: '面议' };
  for (const failed of [false, true]) {
    state.currentUser = original;
    const pending = handler(event);
    state.currentUser = { id: 'hr-two', role: 'hr' };
    state.adminResult = '新会话';
    if (failed) reject(new Error('old error')); else finish({ job });
    await pending;
    assert.deepEqual(state.jobs, []);
    assert.equal(state.adminResult, '新会话');
    assert.equal(closed, 0);
    assert.equal(rendered, 0);
  }
  for (const payload of [{}, { job: { ...job, id: ' ' } }]) {
    const pending = handler(event);
    finish(payload);
    await pending;
    assert.deepEqual(state.jobs, []);
    assert.match(state.adminResult, /未确认.*刷新/);
    assert.equal(closed, 0);
  }
  const pending = handler(event);
  finish({ job });
  await pending;
  assert.deepEqual(state.jobs, [job]);
  assert.equal(closed, 1);
  assert.match(state.adminResult, /已添加/);
});
