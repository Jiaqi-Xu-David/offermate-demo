import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Exercise the actual UI action with its state and rendering dependencies stubbed.
async function actionFixture({ existing, failMutation = false }) {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function toggleStudentApplication('), source.indexOf('\nfunction renderApplicationAction('));
  const application = { id: 'application-1', jobId: 'job-1', createdAt: '2026-11-30T10:00:00Z' };
  const state = { applications: existing ? [application] : [], applicationPendingJobId: '' };
  const calls = [];
  const apiRequest = async (path, options) => {
    calls.push([path, options.method]);
    if (failMutation) throw new Error('offline');
    return existing ? { withdrawn: true, jobId: 'job-1' } : { application };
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
