import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('HR candidate summaries are based on the current job pool when refreshing or adding vacancies', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function mapUploadedCandidate('), source.indexOf('\nasync function refreshAccountUsers('));
  const state = { currentUser: { role: 'hr' }, jobs: [{ id: 'hr-job', title: '研发助理' }], candidates: [], selectedCandidateId: '' };
  const candidate = { id: 'candidate', name: '测试求职者', profile: { name: '测试求职者' }, submittedJobIds: ['hr-job'] };
  const buildSummary = (_candidate, jobs) => jobs?.map((job) => job.title).join('、') ?? '示例岗位';
  const handlers = new Function('state', 'apiRequest', 'createEmptyProfile', 'repairProfileFromRawText', 'buildResumeSummary', 'formatSafeResumeMeta', 'selectCandidateDisplayName', 'hasResumeEvidence', 'buildCandidateMatchSummary', 'sortHrCandidatesForReview', 'resolveHrCandidateSelection', body + '; return { refreshHrCandidates, refreshHrCandidateMatches: typeof refreshHrCandidateMatches === "function" ? refreshHrCandidateMatches : null };')(
    state, async () => ({ uploadedCandidates: [candidate] }), () => ({}), (profile) => profile, () => ({ metaText: '测试大学' }), (text) => text, (profile) => profile.name, () => true, buildSummary, (candidates) => candidates, (candidates) => candidates[0]?.id,
  );
  await handlers.refreshHrCandidates();
  assert.equal(state.candidates[0].matchSummary, '研发助理');
  state.jobs = [{ id: 'new-job', title: '平台工程师' }, ...state.jobs];
  handlers.refreshHrCandidateMatches(state.candidates);
  assert.equal(state.candidates[0].matchSummary, '平台工程师、研发助理');
  assert.match(source, /state\.jobs = \[newJob, .*\];\s*refreshHrCandidateMatches\(state\.candidates\);/);
});
