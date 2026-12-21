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

test('HR listings do not inherit the demo internship schedule', async () => {
  const { default: fs } = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  assert.match(source, /if \(job\.source === 'hr'\) \{\s*elements\.arrangements\.append\(createLabelValue\('p', '工作安排', '以招聘方发布的岗位描述为准。'\)\);\s*return;/);
});

test('job status announcements have a live container before any content is inserted', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../job.html', import.meta.url), 'utf8');
  const markup = html.match(/<section[^>]+id="job-detail-status"[^>]*>/)?.[0];
  assert.match(markup, /aria-live="polite"/);
  assert.match(markup, /aria-atomic="true"/);
  assert.doesNotMatch(markup, /\bhidden\b/);
  const script = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /elements\.status\.hidden/);
  assert.match(script, /function showJob\(\) \{\s*elements\.status\.replaceChildren\(\);/);
});
