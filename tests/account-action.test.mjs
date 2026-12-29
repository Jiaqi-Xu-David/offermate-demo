import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withPendingForm } from '../src/form-submission.js';

async function fixture(fail = false) {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("elements.accountUserForm.addEventListener('submit'");
  const end = source.indexOf('\nrenderResumePlaceholder();', start);
  let handler;
  const user = { id: 'new-user', email: 'hr@example.test', role: 'hr' };
  const state = { accountUsers: [] };
  const attributes = new Map();
  const elements = {
    accountUserForm: {
      addEventListener: (_name, callback) => { handler = callback; },
      getAttribute: (key) => attributes.get(key) ?? null,
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: (key) => attributes.delete(key),
      querySelectorAll: () => [],
    },
    accountName: { value: '招聘同事' }, accountEmail: { value: user.email },
    accountRole: { value: 'hr' }, accountPassword: { value: 'example-password' },
  };
  new Function('elements', 'state', 'apiRequest', 'refreshAccountUsers', 'renderAccountUsers', 'getRoleLabel', 'withPendingForm', source.slice(start, end))(
    elements, state, async () => { if (fail) throw new Error('offline'); return { user }; },
    async () => { throw new Error('refresh unavailable'); }, () => {}, () => 'HR', withPendingForm,
  );
  await handler({ preventDefault() {} });
  return { state, elements, user };
}

test('account creation uses the confirmed user even if list refresh is unavailable', async () => {
  const { state, elements, user } = await fixture();
  assert.deepEqual(state.accountUsers, [user]);
  assert.match(state.accountResult, /已创建账号/);
  assert.equal(elements.accountPassword.value, '');
});

test('failed account creation retains input for retry without adding a user', async () => {
  const { state, elements } = await fixture(true);
  assert.deepEqual(state.accountUsers, []);
  assert.equal(state.accountResult, 'offline');
  assert.equal(elements.accountPassword.value, 'example-password');
});

test('account deletion requires confirmation and removes only a server-confirmed account', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function createAccountUserCard('), source.indexOf('\nfunction renderAccountUsers('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, addEventListener(_name, handler) { this.click = handler; } });
  const target = { id: 'target', email: 'target@example.test', name: '测试账号', role: 'student' };
  const other = { id: 'admin', email: 'admin@example.test', name: '管理员', role: 'admin' };
  const state = { currentUser: other, accountUsers: [target, other] };
  let approved = false;
  let payload = { deletedId: 'different' };
  const calls = [];
  const card = new Function('state', 'document', 'window', 'apiRequest', 'refreshAccountUsers', 'renderAccountUsers', 'getRoleLabel', body + '; return createAccountUserCard;')(
    state, { createElement: node }, { confirm: () => approved }, async (...args) => { calls.push(args); return payload; },
    async () => { throw new Error('list refresh unavailable'); }, () => {}, (role) => role,
  );
  const button = card(target).children[1].children[1];
  await button.click();
  assert.equal(calls.length, 0);
  approved = true;
  await button.click();
  assert.equal(calls.length, 1);
  assert.deepEqual(state.accountUsers, [target, other]);
  assert.match(state.accountResult, /未确认/);
  payload = { deletedId: target.id };
  await button.click();
  assert.deepEqual(state.accountUsers, [other]);
  assert.match(state.accountResult, /已删除账号/);
  await card(other).children[1].children[1].click();
  assert.equal(calls.length, 2);
});

test('account creation ignores stale responses and requires the requested account confirmation', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("elements.accountUserForm.addEventListener('submit'");
  const end = source.indexOf('\nrenderResumePlaceholder();', start);
  let handler, finish, reject;
  const attributes = new Map();
  const original = { id: 'admin-one', role: 'admin' };
  const state = { currentUser: original, accountUsers: [] };
  let renders = 0;
  const elements = {
    accountUserForm: {
      addEventListener: (_name, callback) => { handler = callback; },
      getAttribute: (key) => attributes.get(key) ?? null,
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: (key) => attributes.delete(key),
      querySelectorAll: () => [],
    },
    accountName: { value: '招聘同事' }, accountEmail: { value: ' HR@example.test ' },
    accountRole: { value: 'hr' }, accountPassword: { value: 'example-password' },
  };
  new Function('elements', 'state', 'apiRequest', 'renderAccountUsers', 'getRoleLabel', 'withPendingForm', source.slice(start, end))(
    elements, state, () => new Promise((resolve, fail) => { finish = resolve; reject = fail; }),
    () => { renders += 1; }, (role) => role, withPendingForm,
  );
  const event = { preventDefault() {} };
  const user = { id: 'created-hr', email: 'hr@example.test', role: 'hr' };
  for (const failed of [false, true]) {
    state.currentUser = original;
    const pending = handler(event);
    state.currentUser = { id: 'admin-two', role: 'admin' };
    state.accountResult = '新会话';
    if (failed) reject(new Error('old error')); else finish({ user });
    await pending;
    assert.deepEqual(state.accountUsers, []);
    assert.equal(state.accountResult, '新会话');
    assert.equal(elements.accountPassword.value, 'example-password');
    assert.equal(renders, 0);
  }
  for (const payload of [{}, { user: { ...user, id: ' ' } }, { user: { ...user, email: 'other@example.test' } }, { user: { ...user, role: 'admin' } }]) {
    const pending = handler(event);
    finish(payload);
    await pending;
    assert.deepEqual(state.accountUsers, []);
    assert.match(state.accountResult, /未确认.*刷新/);
    assert.equal(elements.accountPassword.value, 'example-password');
  }
  const pending = handler(event);
  finish({ user });
  await pending;
  assert.deepEqual(state.accountUsers, [user]);
  assert.match(state.accountResult, /已创建账号/);
  assert.equal(elements.accountPassword.value, '');
});

test('account deletion cannot change a different administrator session after a late response', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function createAccountUserCard('), source.indexOf('\nfunction renderAccountUsers('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, addEventListener(_name, handler) { this.click = handler; } });
  const oldAdmin = { id: 'old-admin', role: 'admin' };
  const target = { id: 'target', email: 'target@example.test', name: '测试账号', role: 'student' };
  const state = { currentUser: oldAdmin, accountUsers: [target] };
  let finish, reject;
  let renders = 0;
  const card = new Function('state', 'document', 'window', 'apiRequest', 'renderAccountUsers', 'getRoleLabel', body + '; return createAccountUserCard;')(
    state, { createElement: node }, { confirm: () => true }, () => new Promise((resolve, fail) => { finish = resolve; reject = fail; }),
    () => { renders += 1; }, (role) => role,
  );
  for (const failed of [false, true]) {
    state.currentUser = oldAdmin;
    const button = card(target).children[1].children[1];
    const pending = button.click();
    assert.equal(button.disabled, true);
    state.currentUser = { id: 'new-admin', role: 'admin' };
    const current = [target, { id: 'other' }];
    state.accountUsers = current;
    state.accountResult = '新会话';
    if (failed) reject(new Error('old error')); else finish({ deletedId: target.id });
    await pending;
    assert.equal(state.accountUsers, current);
    assert.equal(state.accountResult, '新会话');
    assert.equal(renders, 0);
  }
});
