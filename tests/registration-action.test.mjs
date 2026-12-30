import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withPendingForm } from '../src/form-submission.js';

test('confirmed registration with a workspace load failure shows a visible login recovery message', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf("elements.registerForm.addEventListener('submit'"), source.indexOf("\nelements.logoutButton.addEventListener"));
  let handler;
  const attrs = new Map();
  const user = { id: 'student-1', email: 'student@example.test', name: '测试学生', role: 'student' };
  const elements = {
    registerForm: {
      addEventListener: (_, callback) => { handler = callback; },
      getAttribute: key => attrs.get(key) ?? null,
      setAttribute: (key, value) => attrs.set(key, value),
      removeAttribute: key => attrs.delete(key),
      querySelectorAll: () => [],
    },
    registerName: { value: user.name }, registerEmail: { value: user.email },
    registerPassword: { value: 'example-password' }, registerConfirmPassword: { value: 'example-password' },
    registerError: { textContent: '' }, loginError: { textContent: '' }, loginEmail: { value: '' },
    registerDialog: { open: true, close() { this.open = false; } },
  };
  let failPost = true;
  let failLoad = true;
  let response = { user };
  let calls = 0;
  new Function('elements', 'apiRequest', 'enterApp', 'showLogin', 'withPendingForm', body)(
    elements, async () => { calls += 1; if (failPost) throw new Error('邮箱已经注册'); return response; },
    async () => { if (failLoad) throw new Error('岗位加载失败'); },
    message => { elements.loginError.textContent = message; }, withPendingForm,
  );
  const event = { preventDefault() {} };
  await handler(event);
  assert.equal(elements.registerDialog.open, true);
  assert.equal(elements.registerError.textContent, '邮箱已经注册');
  assert.equal(elements.registerPassword.value, 'example-password');
  failPost = false;
  response = { user: { ...user, id: '' } };
  await handler(event);
  assert.equal(elements.registerDialog.open, true);
  assert.match(elements.registerError.textContent, /未确认注册结果/);
  assert.equal(elements.registerPassword.value, 'example-password');
  response = { user };
  await handler(event);
  assert.equal(elements.registerDialog.open, false);
  assert.equal(elements.loginEmail.value, user.email);
  assert.match(elements.loginError.textContent, /注册成功.*登录.*岗位加载失败/);
  assert.equal(elements.registerPassword.value, '');
  assert.equal(elements.registerConfirmPassword.value, '');
  assert.equal(calls, 3);
  failLoad = false;
  elements.registerDialog.open = true;
  elements.registerPassword.value = elements.registerConfirmPassword.value = 'example-password';
  elements.loginError.textContent = '';
  await handler(event);
  assert.equal(elements.registerDialog.open, false);
  assert.equal(elements.loginError.textContent, '');
  assert.equal(elements.registerPassword.value, '');
});
