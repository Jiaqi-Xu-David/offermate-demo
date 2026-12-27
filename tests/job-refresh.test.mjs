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
