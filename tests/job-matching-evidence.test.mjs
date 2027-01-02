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

test('unrecognized duties and unspecified HR requirements remain unspecified', async () => {
  const job = analyzeJobDescription({ title: '档案管理员', city: '杭州', description: '负责纸质卷宗的编号、装订与归档，按要求登记借阅记录。' });
  assert.deepEqual(job.responsibilities, []);
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function buildRequirementItems(job)'), source.indexOf('\nfunction renderSummary('));
  const requirements = new Function(body + '; return buildRequirementItems;')();
  const items = requirements(job);
  assert.deepEqual(items, ['核心技能以招聘方岗位描述为准。', '岗位职责以招聘方岗位描述为准。', '软技能要求以招聘方岗位描述为准。', '语言要求以招聘方岗位描述为准。']);
  const specified = { ...job, responsibilities: ['档案归档'], softSkills: ['沟通协作'], languageRequirements: ['英语 CET-4'] };
  assert.match(requirements(specified)[1], /档案归档/);
  assert.match(requirements(specified)[2], /沟通协作/);
  assert.match(requirements(specified)[3], /英语 CET-4/);
});

test('job location inference never treats the entire JD as a city', () => {
  const title = '档案管理员';
  const description = '执行纸质文件的编号、装订与归档。';
  assert.equal(analyzeJobDescription({ title, city: '', description }).city, '待补充');
  assert.equal(analyzeJobDescription({ title, description }).city, '待补充');
  assert.equal(analyzeJobDescription({ title: 'Database engineer', description: 'Maintain database services.' }).city, '待补充');
  assert.equal(analyzeJobDescription({ title, city: '', description: '工作地点：慕尼黑。' + description }).city, '慕尼黑');
  assert.equal(analyzeJobDescription({ title, city: '杭州', description: '工作地点：深圳。' + description }).city, '杭州');
  assert.equal(analyzeJobDescription({ title, city: '', description: '杭州/远程。' + description }).city, '杭州/远程');
});

test('one physical skill mention is counted once even when aliases overlap', async () => {
  const { parseResumeText } = await import('../src/matcher.js');
  const single = parseResumeText('王同学\n核心技能：MySQL、Google Looker Studio、MS Excel');
  assert.equal(single.skillEvidence.SQL.count, 1);
  assert.equal(single.skillEvidence.Looker.count, 1);
  assert.equal(single.skillEvidence.Excel.count, 1);
  assert.equal(single.skillEvidence.SQL.level, '基础');
  const repeat = parseResumeText('王同学\n核心技能：MySQL、SQL\n项目经历：使用 MySQL 管理数据库。');
  assert.equal(repeat.skillEvidence.SQL.count, 3);
});

test('partial language coverage is identified separately from complete coverage', () => {
  const job = analyzeJobDescription({ title: '研发助理', city: '杭州', description: '需要 SQL，英语 CET-6，能够阅读英文技术文档和进行英语口语沟通。' });
  assert.equal(job.languageRequirements.length, 3);
  const dimension = (languages) => getScoreBreakdown({ ...STUDENT_PROFILE, languages }, job).find((item) => item.label === '语言要求');
  const partial = dimension(['英文文档阅读']);
  assert.equal(partial.points, 3);
  assert.match(partial.detail, /1\/3.*部分/);
  assert.doesNotMatch(partial.detail, /^语言能力满足 JD 要求$/);
  assert.equal(dimension(['英语 CET-6', '英文文档阅读', '英语口语沟通']).points, 5);
  assert.equal(dimension(['英语 CET-6', '英文文档阅读', '英语口语沟通']).detail, '语言能力满足 JD 要求');
  assert.equal(dimension([]).points, 0);
  assert.match(dimension([]).detail, /仍有差距/);
});

test('explicit multi-city vacancies preserve all options when scoring location fit', () => {
  const description = '需要 SQL，负责业务数据整理。';
  const explicit = analyzeJobDescription({ title: '研发助理', city: '上海/杭州/远程', description });
  assert.equal(explicit.city, '上海/杭州/远程');
  const labelled = analyzeJobDescription({ title: '研发助理', description: '工作地点：上海、杭州。' + description });
  assert.equal(labelled.city, '上海/杭州');
  const points = (cityPreferences, job) => getScoreBreakdown({ ...STUDENT_PROFILE, cityPreferences }, job)
    .find((item) => item.label === '地点匹配').points;
  for (const city of ['上海', '杭州']) {
    assert.equal(points([city], explicit), 10);
    assert.equal(points([city], labelled), 10);
  }
  assert.equal(points(['远程'], explicit), 10);
  assert.equal(points(['远程'], labelled), 0);
  assert.equal(points(['北京'], explicit), 0);
});

test('written English qualification alone does not verify spoken workplace communication', () => {
  const job = analyzeJobDescription({
    title: '研发助理', city: '杭州',
    description: '需要 SQL，英语 CET-4，可阅读英文技术文档，并能进行英语口语沟通。',
  });
  assert.deepEqual(new Set(job.languageRequirements), new Set(['英语 CET-4', '英文文档阅读', '英语口语沟通']));
  const dimension = (languages) => getScoreBreakdown({ ...STUDENT_PROFILE, languages }, job)
    .find((item) => item.label === '语言要求');
  assert.equal(dimension(['英语 CET-6']).points, 3);
  assert.match(dimension(['英语 CET-6']).detail, /2\/3.*部分/);
  assert.equal(dimension(['英语 CET-6', '英语口语沟通']).points, 5);
  const spokenOnly = { ...job, languageRequirements: ['英语口语沟通'] };
  const spoken = (languages) => getScoreBreakdown({ ...STUDENT_PROFILE, languages }, spokenOnly)
    .find((item) => item.label === '语言要求');
  assert.equal(spoken(['英语 CET-6']).points, 0);
  assert.equal(spoken(['英语口语沟通']).points, 5);
});

test('core skill coverage uses the same evidence as skill scoring, not interest or location labels', async () => {
  const { getSkillMatchDetails } = await import('../src/matcher.js');
  const job = { ...analyzeJobDescription({ title: '研发助理', city: '杭州', description: '需要 SQL 和 Python。' }),
    niceToHave: ['Python'] };
  const profile = {
    skills: [], experiences: [], interests: ['Python'], cityPreferences: ['杭州', 'SQL'],
    rawResume: '', skillEvidence: {},
  };
  const fit = analyzeJobFit(profile, job);
  assert.deepEqual(fit.matchedTags, []);
  assert.deepEqual(new Set(fit.gaps), new Set(['SQL', 'Python']));
  assert.deepEqual(fit.matchedNiceToHave, ['Python']);
  assert.ok(getSkillMatchDetails(profile, job).every((detail) => detail.score === 0));
  const textOnly = { ...profile, rawResume: '使用 SQL 完成数据库课程项目。' };
  assert.deepEqual(analyzeJobFit(textOnly, job).matchedTags, ['SQL']);
  const contradictory = { ...profile, skills: ['SQL'], skillEvidence: { SQL: { count: 0, level: '未体现', sources: [] } } };
  assert.deepEqual(analyzeJobFit(contradictory, job).matchedTags, []);
});

test('explicit negative remote location wording never awards a remote match', async () => {
  const { parseResumeText } = await import('../src/matcher.js');
  const onsite = analyzeJobDescription({ title: '研发助理', city: '上海（不支持远程）', description: '需要 SQL。' });
  assert.equal(onsite.city, '上海');
  const labelled = analyzeJobDescription({ title: '研发助理', description: '工作地点：杭州，不接受远程。需要 SQL。' });
  assert.equal(labelled.city, '杭州');
  const remote = analyzeJobDescription({ title: '研发助理', city: '远程', description: '需要 SQL。' });
  const points = (cityPreferences, job) => getScoreBreakdown({ ...STUDENT_PROFILE, cityPreferences }, job)
    .find((item) => item.label === '地点匹配').points;
  assert.equal(points(['远程'], onsite), 0);
  assert.equal(points(['上海'], onsite), 10);
  assert.equal(points(['远程'], labelled), 0);
  assert.equal(points(['不接受远程'], remote), 0);
  assert.equal(points(['no remote'], remote), 0);
  assert.deepEqual(parseResumeText('林同学\n城市偏好：上海，不接受远程').cityPreferences, ['上海']);
  assert.deepEqual(parseResumeText('林同学\nPreferred Location: no remote').cityPreferences, []);
  assert.deepEqual(parseResumeText('林同学\nPreferred Location: remote').cityPreferences, ['远程']);
  assert.deepEqual(parseResumeText('林同学\n城市偏好：上海/可远程').cityPreferences, ['上海', '远程']);
  const hybrid = analyzeJobDescription({ title: '研发助理', city: '杭州/可远程', description: '需要 SQL。' });
  assert.equal(hybrid.city, '杭州/远程');
  assert.equal(points(['远程'], hybrid), 10);
});

test('mandatory or preferred labels do not cross independent JD sentences', async () => {
  const { parseJobDescription } = await import('../src/matcher.js');
  const priority = (description) => Object.fromEntries(parseJobDescription(description).hardSkillRequirements.map((item) => [item.name, item.priority]));
  assert.deepEqual(priority('必须掌握 SQL。Python 优先。'), { SQL: 'required', Python: 'preferred' });
  assert.deepEqual(priority('Python 加分；必须掌握 SQL。'), { SQL: 'required', Python: 'preferred' });
  assert.deepEqual(priority('SQL required. Python preferred.'), { SQL: 'required', Python: 'preferred' });
  assert.deepEqual(priority('必须掌握 SQL。工作中使用 Python。'), { SQL: 'required', Python: 'unclear' });
  const levels = Object.fromEntries(parseJobDescription('必须掌握 SQL。Python 优先。').hardSkillRequirements.map((item) => [item.name, item.requiredLevel]));
  assert.deepEqual(levels, { SQL: '必须', Python: '需具备' });
});
