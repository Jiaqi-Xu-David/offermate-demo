import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeJobDescription, analyzeJobFit, getScoreBreakdown, STUDENT_PROFILE } from '../src/matcher.js';

test('custom vacancies without recognized skills or interests never invent demo keywords', () => {
  const job = analyzeJobDescription({ title: '档案管理员', city: '杭州', description: '负责纸质卷宗的编号、装订与归档，按要求登记借阅记录。' });
  assert.deepEqual(job.tags, []);
  assert.deepEqual(job.hardSkillRequirements, []);
  assert.deepEqual(job.niceToHave, []);
  const fit = analyzeJobFit(STUDENT_PROFILE, job);
  assert.deepEqual(fit.gaps, []);
  assert.deepEqual(fit.matchedNiceToHave, []);
  assert.equal(getScoreBreakdown(STUDENT_PROFILE, job).find((item) => item.label === '硬技能匹配').detail, 'JD 未明确可识别的核心技能，建议核实岗位描述。');
  const concrete = analyzeJobDescription({ title: '数据工程师', city: '杭州', description: '需要 SQL 和 Python，互联网领域。' });
  assert.ok(concrete.tags.includes('SQL'));
  assert.ok(concrete.niceToHave.includes('互联网'));
});

test('vacancies with no extracted core skill show a clarification instead of an empty requirement', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function buildRequirementItems(job)'), source.indexOf('\nfunction renderSummary('));
  const requirements = new Function(body + '; return buildRequirementItems;')();
  assert.equal(requirements({ tags: [], hardSkillRequirements: [], responsibilities: [] })[0], '核心技能以招聘方岗位描述为准。');
});
