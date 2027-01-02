import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Exercise the actual UI action with its state and rendering dependencies stubbed.
async function actionFixture({ existing, failMutation = false, responseOverride }) {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function toggleStudentApplication('), source.indexOf('\nfunction renderApplicationAction('));
  const application = { id: 'application-1', jobId: 'job-1', status: 'submitted', createdAt: '2026-11-30T10:00:00Z' };
  const state = { applications: existing ? [application] : [], applicationPendingJobId: '' };
  const calls = [];
  const apiRequest = async (path, options) => {
    calls.push([path, options.method]);
    if (failMutation) throw new Error('offline');
    return responseOverride ?? (existing ? { withdrawn: true, jobId: 'job-1' } : { application });
  };
  const action = new Function('state', 'getApplicationForJob', 'apiRequest', 'refreshStudentApplications', 'renderApplicationAction', 'renderJobs', 'renderAnalysis', `${body}; return toggleStudentApplication;`)(
    state, () => existing ? application : undefined, apiRequest,
    async () => { throw new Error('refresh unavailable'); }, () => {}, () => {}, () => {},
  );
  await action({ id: 'job-1', title: '数据分析师' });
  return { state, calls, application };
}

test('successful application remains successful without a second list request', async () => {
  const { state, calls, application } = await actionFixture({ existing: false });
  assert.equal(state.applicationNoticeTone, 'success');
  assert.deepEqual(state.applications, [application]);
  assert.equal(calls.length, 1);
  assert.equal(state.applicationPendingJobId, '');
});

test('successful withdrawal immediately removes its application locally', async () => {
  const { state } = await actionFixture({ existing: true });
  assert.equal(state.applicationNoticeTone, 'success');
  assert.deepEqual(state.applications, []);
});

test('failed mutation preserves the previous application and allows retry', async () => {
  const { state, application } = await actionFixture({ existing: true, failMutation: true });
  assert.equal(state.applicationNoticeTone, 'error');
  assert.deepEqual(state.applications, [application]);
  assert.equal(state.applicationPendingJobId, '');
});

test('students can withdraw existing applications after removing their resume', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderApplicationAction(job)'), source.indexOf('\nfunction renderPriorityActionPanel('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, addEventListener() {}, replaceChildren(...children) { this.children = children; } });
  const state = { applicationPendingJobId: '', profile: {}, applicationNotice: '' };
  const elements = { applicationAction: node() };
  let application = { jobId: 'job-1', resumeId: null, createdAt: '2026-11-30T10:00:00Z' };
  let hasEvidence = false;
  const render = new Function('elements', 'state', 'document', 'getApplicationForJob', 'hasResumeEvidence', 'formatApplicationTime', 'toggleStudentApplication', body + '; return renderApplicationAction;')(
    elements, state, { createElement: node }, () => application, () => hasEvidence, () => '11月30日', () => {},
  );
  render({ id: 'job-1' });
  assert.equal(elements.applicationAction.children[1].disabled, false);
  assert.equal(elements.applicationAction.children[1].textContent, '撤回投递');
  assert.match(elements.applicationAction.children[0].children[1].textContent, /原简历已不可用/);
  state.applicationPendingJobId = 'job-2';
  render({ id: 'job-1' });
  assert.equal(elements.applicationAction.children[1].disabled, true);
  state.applicationPendingJobId = '';
  application = undefined;
  render({ id: 'job-1' });
  assert.equal(elements.applicationAction.children[1].disabled, true);
  hasEvidence = true;
  render({ id: 'job-1' });
  assert.equal(elements.applicationAction.children[1].disabled, false);
});

test('deleting a resume clears only the affected local application resume references', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderResumeHistory()'), source.indexOf('\nfunction appendResumeLine('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, setAttribute() {}, addEventListener(_name, handler) { this.click = handler; }, replaceChildren(...children) { this.children = children; } });
  const elements = { resumeHistoryList: node() };
  const state = { currentUser: { name: '求职者' }, history: { matchRuns: [{ resumeId: 'resume-1', fileName: 'cv.pdf', createdAt: '2026-11-30T10:00:00Z' }] }, applications: [{ jobId: 'job-1', resumeId: 'resume-1' }, { jobId: 'job-2', resumeId: 'resume-2' }] };
  const render = new Function('elements', 'state', 'document', 'window', 'apiRequest', 'createEmptyProfile', 'refreshStudentHistory', 'DEFAULT_PARSE_STATUS', 'render', 'renderProfile', body + '; return renderResumeHistory;')(
    elements, state, { createElement: node }, { confirm: () => true }, async () => ({ deleted: true, resumeId: 'resume-1' }), () => ({}), async () => {}, '等待简历', () => {}, () => {},
  );
  render();
  await elements.resumeHistoryList.children[0].children[2].click();
  assert.deepEqual(state.applications, [{ jobId: 'job-1', resumeId: null }, { jobId: 'job-2', resumeId: 'resume-2' }]);
});


test('unconfirmed application responses do not create invalid local records or claim success', async () => {
  const invalidResponses = [
    {},
    { application: { jobId: 'job-1', status: 'submitted' } },
    { application: { id: 'application-2', jobId: 'job-2', status: 'submitted' } },
    { application: { id: 'application-1', jobId: 'job-1', status: 'withdrawn' } },
  ];
  for (const responseOverride of invalidResponses) {
    const { state, calls } = await actionFixture({ existing: false, responseOverride });
    assert.equal(state.applicationNoticeTone, 'error');
    assert.deepEqual(state.applications, []);
    assert.equal(state.applicationPendingJobId, '');
    assert.equal(calls.length, 1);
  }
});

test('unconfirmed withdrawal responses retain the existing local application', async () => {
  for (const responseOverride of [{}, { withdrawn: false, jobId: 'job-1' }, { withdrawn: true, jobId: 'job-2' }]) {
    const { state, application, calls } = await actionFixture({ existing: true, responseOverride });
    assert.equal(state.applicationNoticeTone, 'error');
    assert.deepEqual(state.applications, [application]);
    assert.equal(state.applicationPendingJobId, '');
    assert.equal(calls.length, 1);
  }
});

test('local custom JDs show analysis-only status and cannot send an HR application', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function toggleStudentApplication('), source.indexOf('\nfunction renderPriorityActionPanel('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, addEventListener() {}, replaceChildren(...children) { this.children = children; } });
  const elements = { applicationAction: node() };
  const state = { applications: [], applicationPendingJobId: '', profile: {}, applicationNotice: '' };
  const calls = [];
  const handlers = new Function('elements', 'state', 'document', 'getApplicationForJob', 'hasResumeEvidence', 'apiRequest', 'renderJobs', 'renderAnalysis', body + '; return { renderApplicationAction, toggleStudentApplication };')(
    elements, state, { createElement: node }, () => undefined, () => true, async (...args) => { calls.push(args); return {}; }, () => {}, () => {},
  );
  const job = { id: 'custom-1', title: '本地研发岗位', source: 'custom' };
  handlers.renderApplicationAction(job);
  assert.equal(elements.applicationAction.children[1].disabled, true);
  assert.match(elements.applicationAction.children[0].children[1].textContent, /不会提交给 HR/);
  await handlers.toggleStudentApplication(job);
  assert.deepEqual(calls, []);
  assert.deepEqual(state.applications, []);
  assert.equal(state.applicationPendingJobId, '');
  handlers.renderApplicationAction({ id: 'published-1', source: 'hr' });
  assert.equal(elements.applicationAction.children[1].disabled, false);
});

test('malformed application list is rejected without erasing confirmed applications', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function refreshStudentApplications()'), source.indexOf('\nfunction mapUploadedCandidate('));
  const previous = [{ id: 'a1', jobId: 'j1', status: 'submitted' }];
  const state = { currentUser: { role: 'student' }, applications: previous };
  let payload;
  const refresh = new Function('state', 'apiRequest', body + '; return refreshStudentApplications;')(state, async () => payload);
  for (payload of [{}, { applications: null }, { applications: [null] }, { applications: [{ id: 'a2', status: 'submitted' }] }]) {
    await assert.rejects(refresh(), /投递列表/);
    assert.deepEqual(state.applications, previous);
  }
  payload = { applications: [] };
  await refresh();
  assert.deepEqual(state.applications, []);
  payload = { applications: previous };
  await refresh();
  assert.deepEqual(state.applications, previous);
});

test('an application response is shown only on its originating vacancy and ignored after account change', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function toggleStudentApplication('), source.indexOf('\nfunction renderPriorityActionPanel('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, addEventListener() {}, replaceChildren(...children) { this.children = children; } });
  const elements = { applicationAction: node() };
  const state = { currentUser: { id: 'student-a' }, applications: [], applicationPendingJobId: '', profile: {} };
  const job = { id: 'a', title: '研发实习' };
  const response = { application: { id: 'app-a', jobId: 'a', status: 'submitted' } };
  let finish;
  const handlers = new Function('elements', 'state', 'document', 'getApplicationForJob', 'hasResumeEvidence', 'formatApplicationTime', 'apiRequest', 'renderJobs', 'renderAnalysis', body + '; return { renderApplicationAction, toggleStudentApplication };')(
    elements, state, { createElement: node }, (id) => state.applications.find((item) => item.jobId === id), () => true, () => '今天',
    () => new Promise((resolve) => { finish = resolve; }), () => {}, () => {},
  );
  let pending = handlers.toggleStudentApplication(job);
  handlers.renderApplicationAction({ id: 'b', title: '其他岗位' });
  finish(response);
  await pending;
  handlers.renderApplicationAction({ id: 'b', title: '其他岗位' });
  assert.equal(elements.applicationAction.children[0].children.length, 2);
  handlers.renderApplicationAction(job);
  assert.match(elements.applicationAction.children[0].children[2].textContent, /已投递/);
  state.applications = [];
  pending = handlers.toggleStudentApplication(job);
  state.currentUser = { id: 'student-b' };
  state.applicationPendingJobId = 'b';
  state.applicationNotice = '';
  finish(response);
  await pending;
  assert.deepEqual(state.applications, []);
  assert.equal(state.applicationPendingJobId, 'b');
  assert.equal(state.applicationNotice, '');
});

test('resume deletion preserves data on unconfirmed responses and allows retry', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderResumeHistory()'), source.indexOf('\nfunction appendResumeLine('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, setAttribute() {}, addEventListener(_name, handler) { this.click = handler; }, replaceChildren(...children) { this.children = children; } });
  const elements = { resumeHistoryList: node() };
  const resume = { id: 'resume-1', fileName: 'cv.pdf' };
  const run = { resumeId: resume.id, fileName: resume.fileName, createdAt: '2026-11-30T10:00:00Z' };
  const state = { currentUser: { name: '测试用户' }, history: { resumes: [resume], matchRuns: [run] }, applications: [{ jobId: 'a', resumeId: resume.id }], hasParsedResume: true, resumeText: '简历内容' };
  let response = { deleted: true, resumeId: 'different' };
  const render = new Function('elements', 'state', 'document', 'window', 'apiRequest', 'createEmptyProfile', 'refreshStudentHistory', 'DEFAULT_PARSE_STATUS', 'render', 'renderProfile', body + '; return renderResumeHistory;')(
    elements, state, { createElement: node }, { confirm: () => true }, async () => response, () => ({}), async () => { throw new Error('offline'); }, '等待简历', () => {}, () => {},
  );
  render();
  const button = elements.resumeHistoryList.children[0].children[2];
  await button.click();
  assert.equal(button.disabled, false);
  assert.deepEqual(state.history.resumes, [resume]);
  assert.equal(state.applications[0].resumeId, resume.id);
  assert.equal(state.hasParsedResume, true);
  assert.match(state.parseStatus, /未确认/);
  response = { deleted: true, resumeId: resume.id };
  await button.click();
  assert.deepEqual(state.history.resumes, []);
  assert.deepEqual(state.history.matchRuns, []);
  assert.equal(state.applications[0].resumeId, null);
  assert.equal(state.hasParsedResume, false);
  assert.match(state.parseStatus, /已删除.*刷新/);
});

test('keyboard focus survives application status changes without moving to another vacancy or account', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function toggleStudentApplication('), source.indexOf('\nfunction renderPriorityActionPanel('));
  const document = { activeElement: null };
  const node = () => ({
    children: [], append(...children) { this.children.push(...children); },
    focus() { if (!this.disabled) document.activeElement = this; },
    addEventListener(_name, handler) { this.click = handler; },
    replaceChildren(...children) {
      if (this.children.includes(document.activeElement)) document.activeElement = null;
      this.children = children;
    },
  });
  document.createElement = node;
  const elements = { applicationAction: node() };
  const state = { currentUser: { id: 'student-a' }, applications: [], applicationPendingJobId: '', profile: {} };
  const job = { id: 'a', title: '研发实习' };
  let finish;
  const handlers = new Function('elements', 'state', 'document', 'getApplicationForJob', 'hasResumeEvidence', 'formatApplicationTime', 'apiRequest', 'renderJobs', 'renderAnalysis', body + '; return { renderApplicationAction, toggleStudentApplication };')(
    elements, state, document, (id) => state.applications.find((item) => item.jobId === id), () => true, () => '今天',
    () => new Promise((resolve) => { finish = resolve; }), () => {}, () => handlers.renderApplicationAction(job),
  );
  handlers.renderApplicationAction(job);
  elements.applicationAction.children[1].focus();
  handlers.renderApplicationAction(job);
  assert.equal(document.activeElement, elements.applicationAction.children[1]);
  const pending = elements.applicationAction.children[1].click();
  assert.equal(elements.applicationAction.children[1].disabled, true);
  assert.equal(document.activeElement, elements.applicationAction.children[0]);
  finish({ application: { id: 'app-a', jobId: 'a', status: 'submitted' } });
  await pending;
  assert.equal(document.activeElement, elements.applicationAction.children[1]);
  assert.equal(document.activeElement.textContent, '撤回投递');
  handlers.renderApplicationAction({ id: 'b' });
  assert.equal(document.activeElement, null);
  elements.applicationAction.children[1].focus();
  state.currentUser = { id: 'student-b' };
  handlers.renderApplicationAction({ id: 'b' });
  assert.equal(document.activeElement, null);
  const elsewhere = node();
  elsewhere.focus();
  handlers.renderApplicationAction({ id: 'b' });
  assert.equal(document.activeElement, elsewhere);
});

test('deleting an older resume with a failed history refresh preserves the active resume', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderResumeHistory()'), source.indexOf('\nfunction appendResumeLine('));
  const node = () => ({ children: [], append(...children) { this.children.push(...children); }, setAttribute() {}, addEventListener(_name, handler) { this.click = handler; }, replaceChildren(...children) { this.children = children; } });
  const elements = { resumeHistoryList: node() };
  const profile = { name: '当前简历', skills: ['Java'] };
  const newest = { id: 'resume-new', fileName: 'new.pdf', profile };
  const older = { id: 'resume-old', fileName: 'old.pdf' };
  const state = { currentUser: { name: '学生' }, profile, resumeText: '当前简历 Java', resumeFileName: 'new.pdf', hasParsedResume: true,
    history: { resumes: [newest, older], matchRuns: [{ resumeId: newest.id, fileName: newest.fileName }, { resumeId: older.id, fileName: older.fileName }] },
    applications: [{ jobId: 'a', resumeId: older.id }, { jobId: 'b', resumeId: newest.id }] };
  const render = new Function('elements', 'state', 'document', 'window', 'apiRequest', 'createEmptyProfile', 'refreshStudentHistory', 'DEFAULT_PARSE_STATUS', 'render', 'renderProfile', body + '; return renderResumeHistory;')(
    elements, state, { createElement: node }, { confirm: () => true }, async () => ({ deleted: true, resumeId: older.id }), () => ({}),
    async () => { throw new Error('offline'); }, '等待简历', () => {}, () => {},
  );
  render();
  await elements.resumeHistoryList.children[1].children[2].click();
  assert.deepEqual(state.history.resumes, [newest]);
  assert.equal(state.profile, profile);
  assert.equal(state.resumeText, '当前简历 Java');
  assert.equal(state.resumeFileName, 'new.pdf');
  assert.equal(state.hasParsedResume, true);
  assert.deepEqual(state.applications, [{ jobId: 'a', resumeId: null }, { jobId: 'b', resumeId: newest.id }]);
  assert.match(state.parseStatus, /已删除.*当前简历已保留/);
});
