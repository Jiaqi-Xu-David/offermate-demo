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
