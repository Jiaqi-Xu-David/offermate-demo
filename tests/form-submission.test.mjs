import test from 'node:test';
import assert from 'node:assert/strict';
import { withPendingForm } from '../src/form-submission.js';

function fixture() {
  const attributes = new Map();
  const button = { disabled: false, textContent: '登录' };
  const form = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    querySelectorAll: () => [button],
  };
  return { form, button };
}

test('pending forms block duplicate requests and restore button state after completion', async () => {
  const { form, button } = fixture();
  let release;
  let calls = 0;
  const pending = withPendingForm(form, async () => {
    calls += 1;
    await new Promise((resolve) => { release = resolve; });
  });
  assert.equal(form.getAttribute('aria-busy'), 'true');
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, '处理中…');
  await withPendingForm(form, () => { calls += 1; });
  assert.equal(calls, 1);
  release();
  await pending;
  assert.equal(form.getAttribute('aria-busy'), null);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '登录');
});

test('failed submission releases the guard so the user can retry', async () => {
  const { form, button } = fixture();
  await assert.rejects(withPendingForm(form, async () => { throw new Error('offline'); }), /offline/);
  assert.equal(button.disabled, false);
  let retried = false;
  await withPendingForm(form, async () => { retried = true; });
  assert.equal(retried, true);
});
