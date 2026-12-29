import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

test('late role-specific list responses cannot replace the new session lists', async () => {
  const applications = source.slice(source.indexOf('async function refreshStudentApplications()'), source.indexOf('\nfunction mapUploadedCandidate('));
  const candidates = source.slice(source.indexOf('async function refreshHrCandidates()'), source.indexOf('\nasync function refreshRoleData('));
  const state = { currentUser: null, applications: [], candidates: [], accountUsers: [] };
  let finish;
  const handlers = new Function('state', 'apiRequest', 'mapUploadedCandidate', 'refreshHrCandidateMatches', applications + candidates + '; return { refreshStudentApplications, refreshHrCandidates, refreshAccountUsers };')(
    state, () => new Promise((resolve) => { finish = resolve; }), (item) => item, (items) => { state.candidates = items; },
  );
  for (const [role, action, key, payload] of [
    ['student', 'refreshStudentApplications', 'applications', { applications: [{ id: 'a1', jobId: 'j1', status: 'submitted' }] }],
    ['hr', 'refreshHrCandidates', 'candidates', { uploadedCandidates: [{ id: 'candidate-a' }] }],
    ['admin', 'refreshAccountUsers', 'accountUsers', { users: [{ id: 'account-a' }] }],
  ]) {
    state.currentUser = { role, id: 'old' };
    const pending = handlers[action]();
    state.currentUser = { role, id: 'new' };
    const current = [{ id: 'new-record' }];
    state[key] = current;
    finish(payload);
    await pending;
    assert.equal(state[key], current);
  }
});

test('a role refresh stops after the active account changes', async () => {
  const body = source.slice(source.indexOf('async function refreshRoleData()'), source.indexOf('\nfunction render()'));
  const state = { currentUser: { role: 'student' } };
  let finish;
  let historyCalls = 0;
  let applicationCalls = 0;
  const refresh = new Function('state', 'refreshActionsForRole', 'refreshJobs', 'refreshStudentHistory', 'refreshStudentApplications', 'refreshHrCandidates', 'refreshAccountUsers', body + '; return refreshRoleData;')(
    state, () => ['jobs', 'history', 'applications'], () => new Promise((resolve) => { finish = resolve; }),
    async () => { historyCalls += 1; }, async () => { applicationCalls += 1; }, async () => {}, async () => {},
  );
  const pending = refresh();
  state.currentUser = { role: 'student' };
  finish();
  await pending;
  assert.equal(historyCalls, 0);
  assert.equal(applicationCalls, 0);
});

test('invalid HR and admin list responses preserve confirmed records, while genuine empty lists clear them', async () => {
  const body = source.slice(source.indexOf('async function refreshHrCandidates()'), source.indexOf('\nasync function refreshRoleData('));
  const state = { currentUser: null, candidates: [], accountUsers: [] };
  let payload;
  const handlers = new Function('state', 'apiRequest', 'mapUploadedCandidate', 'refreshHrCandidateMatches', body + '; return { refreshHrCandidates, refreshAccountUsers };')(
    state, async () => payload, (item) => item, (items) => { state.candidates = items; },
  );
  for (const [role, action, key, field] of [
    ['hr', 'refreshHrCandidates', 'candidates', 'uploadedCandidates'],
    ['admin', 'refreshAccountUsers', 'accountUsers', 'users'],
  ]) {
    state.currentUser = { role, id: 'active' };
    const previous = [{ id: 'confirmed' }];
    state[key] = previous;
    for (const invalid of [{}, { [field]: null }, { [field]: {} }, { [field]: [null] }, { [field]: [{ id: ' ' }] }]) {
      payload = invalid;
      await assert.rejects(handlers[action](), /未返回有效/);
      assert.equal(state[key], previous);
    }
    payload = { [field]: [{ id: 'new-record' }] };
    await handlers[action]();
    assert.deepEqual(state[key], [{ id: 'new-record' }]);
    payload = { [field]: [] };
    await handlers[action]();
    assert.deepEqual(state[key], []);
  }
});
