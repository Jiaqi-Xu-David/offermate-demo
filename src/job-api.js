export async function fetchJobDetails(fetchImpl, jobId, baseUrl = '/api/jobs/', { timeoutMs = 15_000 } = {}) {
  const requestedId = String(jobId ?? '').trim();
  if (!requestedId) {
    return { status: 'not-found' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl}${encodeURIComponent(requestedId)}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (response.status === 404) {
      return { status: 'not-found' };
    }
    if (!response.ok) {
      return { status: 'error' };
    }

    const payload = await response.json();
    if (!payload?.job) {
      return { status: 'not-found' };
    }
    if (payload.job.id !== requestedId) return { status: 'error' };
    return { status: 'success', job: payload.job };
  } catch {
    return { status: 'error' };
  } finally {
    clearTimeout(timeout);
  }
}
