function isValidJobDetail(job, requestedId) {
  if (!job || typeof job !== 'object' || Array.isArray(job) ||
      job.id !== requestedId || typeof job.title !== 'string' || !job.title.trim()) return false;

  const textFields = ['description', 'company', 'city', 'salary', 'source'];
  if (textFields.some((field) => job[field] != null && typeof job[field] !== 'string')) return false;

  const listFields = ['tags', 'responsibilities', 'softSkills', 'languageRequirements', 'niceToHave'];
  if (listFields.some((field) => job[field] != null &&
      (!Array.isArray(job[field]) || !job[field].every((item) => typeof item === 'string')))) return false;

  const requirements = job.hardSkillRequirements;
  return requirements == null || (Array.isArray(requirements) && requirements.every((item) =>
    item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim() &&
    (item.requiredLevel == null || typeof item.requiredLevel === 'string')));
}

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
    if (!isValidJobDetail(payload?.job, requestedId)) return { status: 'error' };
    return { status: 'success', job: payload.job };
  } catch {
    return { status: 'error' };
  } finally {
    clearTimeout(timeout);
  }
}
