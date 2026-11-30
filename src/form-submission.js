const pendingForms = new WeakSet();

export async function withPendingForm(form, submit) {
  if (pendingForms.has(form)) return;
  pendingForms.add(form);
  const previousBusy = form.getAttribute('aria-busy');
  const buttons = [...form.querySelectorAll('button[type="submit"], button:not([type])')]
    .map((button) => ({ button, disabled: button.disabled, label: button.textContent }));
  form.setAttribute('aria-busy', 'true');
  for (const { button } of buttons) {
    button.disabled = true;
    button.textContent = '处理中…';
  }
  try {
    return await submit();
  } finally {
    pendingForms.delete(form);
    if (previousBusy === null) form.removeAttribute('aria-busy');
    else form.setAttribute('aria-busy', previousBusy);
    for (const { button, disabled, label } of buttons) {
      button.disabled = disabled;
      button.textContent = label;
    }
  }
}
