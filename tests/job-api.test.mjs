import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchJobDetails } from '../src/job-api.js';

test('job details never display a different vacancy than the one requested', async () => {
  const fetchJob = (job) => async () => Response.json({ job });
  assert.deepEqual(await fetchJobDetails(fetchJob({ id: 'other-job' }), 'target-job'), { status: 'error' });
  assert.deepEqual(await fetchJobDetails(fetchJob({ title: '岗位详情' }), 'target-job'), { status: 'error' });
  const job = { id: 'target-job', title: '岗位详情' };
  assert.deepEqual(await fetchJobDetails(fetchJob(job), ' target-job '), { status: 'success', job });
});
