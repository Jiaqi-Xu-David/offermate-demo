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

test('entering a new account hides the previous workspace until the new role has rendered', async () => {
  const session = source.slice(source.indexOf('function getRoleLabel('), source.indexOf('\nfunction renderTags('));
  const entry = source.slice(source.indexOf('async function enterApp('), source.indexOf('\nasync function bootstrapSession('));
  const state = {
    currentUser: { id: 'old-admin', role: 'admin' }, mode: 'account-admin',
    jobs: [{ id: 'old-job' }], candidates: [{ id: 'old-candidate' }], accountUsers: [{ id: 'old-account' }],
    selectedJobId: 'old-job', selectedCandidateId: 'old-candidate', rankings: ['old-ranking'],
    adminResult: 'old-job-result', accountResult: 'old-account-result',
  };
  const elements = {
    appShell: { hidden: false }, loginScreen: { hidden: true }, loginError: {},
    authUserName: {}, authRoleLabel: {}, sessionStatus: { textContent: 'old-status' },
    hrCandidateSearch: {}, hrCandidateStage: {},
  };
  let finish;
  let rendered = false;
  const { enterApp, showLogin } = new Function('state', 'elements', 'resetStudentWorkspaceState', 'refreshRoleData', 'render', session + entry + '; return { enterApp, showLogin };')(
    state, elements, () => {}, () => new Promise((resolve) => { finish = resolve; }),
    () => { assert.equal(elements.appShell.hidden, true); rendered = true; },
  );
  const pending = enterApp({ id: 'new-hr', role: 'hr', name: 'New HR' });
  assert.equal(elements.appShell.hidden, true);
  assert.deepEqual(state.jobs, []);
  assert.deepEqual(state.candidates, []);
  assert.deepEqual(state.accountUsers, []);
  assert.deepEqual(state.rankings, []);
  assert.equal(state.selectedJobId, '');
  assert.equal(state.selectedCandidateId, '');
  assert.notEqual(state.adminResult, 'old-job-result');
  assert.notEqual(state.accountResult, 'old-account-result');
  assert.equal(elements.sessionStatus.textContent, '');
  finish();
  await pending;
  assert.equal(rendered, true);
  assert.equal(elements.appShell.hidden, false);
  assert.equal(elements.loginScreen.hidden, true);

  rendered = false;
  const next = enterApp({ id: 'other', role: 'admin', name: 'Other' });
  showLogin();
  finish();
  await next;
  assert.equal(rendered, false);
  assert.equal(elements.appShell.hidden, true);
  assert.equal(elements.loginScreen.hidden, false);
  assert.equal(state.currentUser, null);
});
