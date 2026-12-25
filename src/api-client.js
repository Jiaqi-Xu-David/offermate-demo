const cancelledMessage = '请求已取消，当前输入仍保留在页面中。';

export async function apiRequest(path, options = {}) {
  const { timeoutMs = 90_000, signal: externalSignal, ...requestOptions } = options;
  if (externalSignal?.aborted) throw new Error(cancelledMessage);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  externalSignal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, timeoutMs);
  try {
    let response;
    let payload;
    try {
      let headers = options.headers;
      if (!(options.body instanceof FormData)) {
        headers = new Headers(headers);
        if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      }
      response = await fetch(path, {
        credentials: 'same-origin',
        ...requestOptions,
        signal: controller.signal,
        headers,
      });
      try {
        payload = await response.json();
      } catch (error) {
        if (controller.signal.aborted || error.name === 'AbortError') throw error;
        if (error instanceof SyntaxError) payload = null;
        else throw error;
      }
    } catch (error) {
      if (externalSignal?.aborted) throw new Error(cancelledMessage);
      if (controller.signal.aborted || error.name === 'AbortError') {
        throw new Error('请求超时，请检查网络后重试；当前输入仍保留在页面中。');
      }
      throw new Error('网络请求失败，请检查连接后重试。');
    }
    if (!response.ok) {
      const fallback = response.status === 404
        ? '当前页面没有连接后端接口。请用 Cloudflare Pages Functions 本地服务或线上部署地址打开。'
        : '请求失败，请稍后再试。';
      throw new Error(typeof payload?.error === 'string' && payload.error.trim() ? payload.error : fallback);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('服务器响应格式异常，请稍后重试；当前输入仍保留在页面中。');
    }
    return payload;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', cancel);
  }
}
