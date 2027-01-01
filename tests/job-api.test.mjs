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

test('HR vacancy details keep employer-specific application directions separate from the demo', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderJob(job)'), source.indexOf('\nfunction showStatus('));
  const keys = ['company', 'companySubtitle', 'title', 'meta', 'description', 'responsibilities', 'requirements', 'niceToHave', 'applyNotes'];
  const elements = Object.fromEntries(keys.map((key) => [key, {}]));
  const render = new Function('elements', 'COMPANY', 'renderList', 'buildRequirementItems', 'renderNiceToHave', 'renderSummary', 'renderArrangements', body + '; return renderJob;')(
    elements, { subtitle: '示例公司' }, (target, items) => { target.items = items; }, () => [], () => {}, () => {}, () => {},
  );
  render({ source: 'hr', company: '某研究团队', title: '研发助理', city: '北京', salary: '面议', description: '岗位说明' });
  assert.equal(elements.companySubtitle.textContent, '招聘方发布的岗位');
  assert.deepEqual(elements.applyNotes.items, ['投递材料与流程以招聘方发布的岗位描述为准。']);
  render({ source: 'seed', company: '示例公司' });
  assert.match(elements.companySubtitle.textContent, /示例公司/);
  assert.ok(elements.applyNotes.items.some((item) => item.includes('邮件标题')));
});

test('HR detail summary does not mislabel a permanent role as an internship', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function renderSummary(job)'), source.indexOf('\nfunction renderArrangements('));
  const entries = [];
  const renderSummary = new Function('elements', 'createLabelValue', body + '; return renderSummary;')(
    { summary: { append: (entry) => entries.push(entry) } },
    (_tag, label, value) => [label, value],
  );
  renderSummary({ source: 'hr', company: '研发团队', city: '杭州', salary: '面议', title: '全职软件工程师' });
  assert.deepEqual(entries.find(([label]) => label === '类型'), ['类型', '以招聘方岗位描述为准']);
  entries.length = 0;
  renderSummary({ source: 'seed' });
  assert.deepEqual(entries.find(([label]) => label === '类型'), ['类型', '校园招聘岗位']);
});

test('rejects malformed job detail fields instead of handing them to the renderer', async () => {
  const job = { id: 'target-job', title: '研发助理', description: '协助开发服务', tags: ['Python'], hardSkillRequirements: [{ name: 'Python', requiredLevel: '基础' }] };
  const fetchJob = (value) => async () => Response.json({ job: value });
  for (const patch of [
    { title: '' }, { title: null }, { description: 42 },
    { tags: 'Python' }, { responsibilities: '维护服务' }, { softSkills: {} },
    { languageRequirements: [null] }, { niceToHave: [42] },
    { hardSkillRequirements: [null] }, { hardSkillRequirements: [{ name: '' }] },
    { company: {} },
  ]) {
    assert.deepEqual(await fetchJobDetails(fetchJob({ ...job, ...patch }), job.id), { status: 'error' });
  }
  assert.deepEqual(await fetchJobDetails(fetchJob(job), job.id), { status: 'success', job });
});
