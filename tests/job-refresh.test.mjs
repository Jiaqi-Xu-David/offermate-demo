import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

test('an empty server job list clears stale vacancies but retains a local custom JD', async () => {
  const body = source.slice(source.indexOf('async function refreshJobs()'), source.indexOf('\nasync function refreshStudentHistory('));
  const oldJob = { id: 'old' };
  const localJob = { id: 'custom-1', source: 'custom' };
  const state = { jobs: [oldJob], selectedJobId: 'old', customJob: null };
  let payload = { jobs: [] };
  const refresh = new Function('state', 'apiRequest', 'enrichJob', body + '; return refreshJobs;')(state, async () => payload, (job) => job);
  await refresh();
  assert.deepEqual(state.jobs, []);
  assert.equal(state.selectedJobId, '');
  state.jobs = [oldJob, localJob];
  state.customJob = localJob;
  state.selectedJobId = 'old';
  await refresh();
  assert.deepEqual(state.jobs, [localJob]);
  assert.equal(state.selectedJobId, localJob.id);
  payload = {};
  await assert.rejects(refresh(), /岗位列表/);
  assert.deepEqual(state.jobs, [localJob]);
});

test('empty job analysis clears old scores, evidence and application actions', () => {
  const body = source.slice(source.indexOf('function renderAnalysis()'), source.indexOf('\nasync function refreshJobs('));
  const node = () => ({ textContent: 'stale', children: ['stale'], style: { setProperty() {} }, replaceChildren(...children) { this.children = children; } });
  const keys = ['selectedJobTitle', 'selectedJobMeta', 'scoreValue', 'scoreRing', 'applicationAction', 'priorityActionPanel', 'resumeDocument', 'jobList', 'compositeList', 'scoreFormula', 'requirementLedger', 'scoreBreakdown', 'confidencePanel', 'confidenceChain', 'evidenceJd', 'evidenceResume', 'skillDetailList', 'screeningSignal', 'rewriteList'];
  const elements = Object.fromEntries(keys.map((key) => [key, node()]));
  const state = { jobs: [], selectedJobId: 'old', profile: {} };
  let snippetJob = 'stale';
  const render = new Function('state', 'elements', 'document', 'hasResumeEvidence', 'clearHighlights', 'renderSnippetPrompt', body + '; return renderAnalysis;')(
    state, elements, { createElement: node }, () => true, () => {}, (job) => { snippetJob = job; },
  );
  render();
  assert.equal(state.selectedJobId, '');
  assert.match(elements.selectedJobTitle.textContent, /暂无岗位/);
  assert.equal(elements.scoreValue.textContent, '--');
  assert.deepEqual(elements.applicationAction.children, []);
  assert.deepEqual(elements.scoreBreakdown.children, []);
  assert.notEqual(elements.evidenceJd.textContent, 'stale');
  assert.equal(snippetJob, undefined);
});

test('empty job pool disables snippet generation and HR interview questions', () => {
  const snippetBody = source.slice(source.indexOf('function renderSnippetPrompt('), source.indexOf('\nfunction renderAdminInsight('));
  const elements = { generateSnippet: { disabled: false }, tailoredSnippet: {}, interviewQuestionList: { replaceChildren(...children) { this.children = children; } } };
  const snippet = new Function('elements', 'state', snippetBody + '; return renderSnippetPrompt;')(elements, { hasParsedResume: true });
  snippet(undefined);
  assert.equal(elements.generateSnippet.disabled, true);
  assert.match(elements.tailoredSnippet.textContent, /暂无岗位/);
  const interviewBody = source.slice(source.indexOf('function renderInterviewQuestions('), source.indexOf('\nfunction renderSnippetPrompt('));
  const interview = new Function('elements', 'state', 'document', 'hasResumeEvidence', 'buildInterviewQuestions', interviewBody + '; return renderInterviewQuestions;')(
    elements, { jobs: [] }, { createElement: () => ({}) }, () => true, () => { throw new Error('no vacancy should be analyzed'); },
  );
  interview({ profile: {} }, { submittedJobs: [], suggestedJobs: [] });
  assert.match(elements.interviewQuestionList.children[0].textContent, /暂无岗位/);
});

test('manual vacancy refresh blocks duplicates, keeps resume status and ignores obsolete results', async () => {
  const body = source.slice(source.indexOf("elements.refreshJobsButton.addEventListener('click'"), source.indexOf("\nelements.customJdForm.addEventListener"));
  const original = { id: 'student-1', role: 'student' };
  const state = { currentUser: original, parseStatus: '简历已解析' };
  let handler, finish, reject;
  let requests = 0, renders = 0;
  const elements = {
    refreshJobsButton: { disabled: false, textContent: '刷新岗位', addEventListener: (_, callback) => { handler = callback; } },
    jobRefreshStatus: { textContent: '' },
  };
  new Function('elements', 'state', 'refreshJobs', 'renderJobs', 'renderAnalysis', 'renderProfile', body)(
    elements, state, () => { requests += 1; return new Promise((resolve, fail) => { finish = resolve; reject = fail; }); },
    () => { renders += 1; }, () => { renders += 1; }, () => { renders += 1; },
  );
  const first = handler();
  assert.equal(elements.refreshJobsButton.disabled, true);
  await handler();
  assert.equal(requests, 1);
  reject(new Error('网络不可用'));
  await first;
  assert.equal(state.parseStatus, '简历已解析');
  assert.match(elements.jobRefreshStatus.textContent, /刷新失败.*网络不可用/);
  assert.equal(elements.refreshJobsButton.disabled, false);
  assert.equal(renders, 0);
  const second = handler();
  finish();
  await second;
  assert.equal(renders, 2);
  assert.match(elements.jobRefreshStatus.textContent, /已更新/);
  for (const failed of [false, true]) {
    state.currentUser = original;
    const pending = handler();
    state.currentUser = { id: 'student-2', role: 'student' };
    elements.jobRefreshStatus.textContent = '新会话';
    elements.refreshJobsButton.disabled = true;
    elements.refreshJobsButton.textContent = '新会话处理中';
    if (failed) reject(new Error('old error')); else finish();
    await pending;
    assert.equal(renders, 2);
    assert.equal(elements.jobRefreshStatus.textContent, '新会话');
    assert.equal(elements.refreshJobsButton.textContent, '新会话处理中');
    assert.equal(elements.refreshJobsButton.disabled, true);
    elements.refreshJobsButton.disabled = false;
  }
});

test('invalid or duplicate vacancy IDs preserve the last confirmed list and selection', async () => {
  const body = source.slice(source.indexOf('async function refreshJobs()'), source.indexOf('\nasync function refreshStudentHistory('));
  const customJob = { id: 'custom', source: 'custom' };
  const confirmed = [customJob, { id: 'confirmed' }];
  const state = { jobs: confirmed, selectedJobId: 'confirmed', customJob };
  let payload;
  const refresh = new Function('state', 'apiRequest', 'enrichJob', body + '; return refreshJobs;')(
    state, async () => payload, (job) => job,
  );
  for (const invalid of [null, {}, { jobs: [null] }, { jobs: [{ id: '' }] },
    { jobs: [{ id: ' ' }] }, { jobs: [{ id: 7 }] }, { jobs: [{ id: 'same' }, { id: 'same' }] }]) {
    payload = invalid;
    await assert.rejects(refresh(), /有效岗位列表/);
    assert.equal(state.jobs, confirmed);
    assert.equal(state.selectedJobId, 'confirmed');
  }
  payload = { jobs: [{ id: 'confirmed', title: '更新岗位' }] };
  await refresh();
  assert.deepEqual(state.jobs, [customJob, payload.jobs[0]]);
  assert.equal(state.selectedJobId, 'confirmed');
});

test('a generated resume snippet survives unrelated renders but not changed resume or vacancy', () => {
  const prompt = source.slice(source.indexOf('function renderSnippetPrompt('), source.indexOf('\nfunction renderAdminInsight('));
  const click = source.slice(source.indexOf("elements.generateSnippet.addEventListener('click'"), source.indexOf('\nelements.openAdminModal.addEventListener'));
  const first = { id: 'a', title: '研发助理' };
  const second = { id: 'b', title: '数据助理' };
  const state = { currentUser: { id: 'student' }, hasParsedResume: true, profile: { name: '候选人' }, jobs: [first, second], selectedJobId: first.id };
  let handler;
  let builds = 0;
  const elements = {
    generateSnippet: { disabled: false, addEventListener(_name, callback) { handler = callback; } },
    tailoredSnippet: { textContent: '', classList: { add() {}, remove() {} } },
  };
  const render = new Function('elements', 'state', 'buildTailoredResumeSnippet', 'window', prompt + click + '; return renderSnippetPrompt;')(
    elements, state, (profile, job) => { builds++; return `${profile.name} 的 ${job.title} 表达`; }, { setTimeout() {} },
  );
  render(first);
  handler();
  assert.equal(elements.tailoredSnippet.textContent, '候选人 的 研发助理 表达');
  render(first);
  assert.equal(elements.tailoredSnippet.textContent, '候选人 的 研发助理 表达');
  assert.equal(builds, 1);
  state.selectedJobId = second.id;
  render(second);
  assert.match(elements.tailoredSnippet.textContent, /已选择「数据助理」/);
  handler();
  state.profile = { name: '新简历' };
  render(second);
  assert.match(elements.tailoredSnippet.textContent, /点击生成/);
  handler();
  state.currentUser = { id: 'another-student' };
  render(second);
  assert.match(elements.tailoredSnippet.textContent, /点击生成/);
  handler();
  const updated = { ...second, title: '更新后的岗位' };
  state.jobs = [first, updated];
  render(updated);
  assert.match(elements.tailoredSnippet.textContent, /已选择「更新后的岗位」/);
  handler();
  state.hasParsedResume = false;
  render(updated);
  assert.equal(elements.generateSnippet.disabled, true);
  assert.doesNotMatch(elements.tailoredSnippet.textContent, /新简历 的/);
});
