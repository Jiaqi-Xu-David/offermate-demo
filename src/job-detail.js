import {
  COMPANY,
  JOBS,
  enrichJob,
  findJobById,
} from './matcher.js';
import { fetchJobDetails } from './job-api.js';

const elements = {
  status: document.querySelector('#job-detail-status'),
  hero: document.querySelector('#job-detail-hero'),
  layout: document.querySelector('#job-detail-layout'),
  company: document.querySelector('#detail-company'),
  companySubtitle: document.querySelector('#detail-company-subtitle'),
  title: document.querySelector('#detail-title'),
  meta: document.querySelector('#detail-meta'),
  description: document.querySelector('#detail-description'),
  responsibilities: document.querySelector('#detail-responsibilities'),
  niceToHave: document.querySelector('#detail-nice-to-have'),
  summary: document.querySelector('#detail-summary'),
  requirements: document.querySelector('#detail-requirements'),
  arrangements: document.querySelector('#detail-arrangements'),
  applyNotes: document.querySelector('#detail-apply-notes'),
};

function createLabelValue(tagName, labelText, valueText) {
  const item = document.createElement(tagName);
  const label = document.createElement('strong');
  label.textContent = labelText;
  item.append(label, document.createTextNode(valueText));
  return item;
}

function renderTags(container, tags, variant = '') {
  container.replaceChildren(
    ...tags.map((tag) => {
      const span = document.createElement('span');
      span.className = variant ? `tag ${variant}` : 'tag';
      span.textContent = tag;
      return span;
    }),
  );
}

function renderList(container, items) {
  container.replaceChildren(
    ...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
}

function buildRequirementItems(job) {
  const hardSkills = (job.hardSkillRequirements ?? [])
    .map((item) => `${item.name}${item.requiredLevel && item.requiredLevel !== '需具备' ? `（${item.requiredLevel}）` : ''}`);

  return [
    hardSkills.length || job.tags?.length
      ? `具备 ${hardSkills.length ? hardSkills.join('、') : job.tags.join('、')} 等岗位相关能力。`
      : '核心技能以招聘方岗位描述为准。',
    job.responsibilities?.length
      ? `能够参与 ${job.responsibilities.slice(0, 2).join('、')}，并稳定推进日常任务。`
      : '岗位职责以招聘方岗位描述为准。',
    (job.softSkills ?? []).length
      ? `具备 ${(job.softSkills ?? []).join('、')} 等协作素质。`
      : job.source === 'hr' ? '软技能要求以招聘方岗位描述为准。' : '具备良好的沟通协作能力和学习意愿。',
    (job.languageRequirements ?? []).length
      ? `满足 ${(job.languageRequirements ?? []).join('、')} 相关要求。`
      : job.source === 'hr' ? '语言要求以招聘方岗位描述为准。' : '能够阅读岗位相关资料并完成基础沟通。',
  ];
}

function renderSummary(job) {
  [
    ['公司', job.company],
    ['地点', job.city],
    ['薪资', job.salary],
    ['类型', job.source === 'hr' ? '以招聘方岗位描述为准' : '校园招聘岗位'],
  ].forEach(([labelText, valueText]) => {
    elements.summary.append(createLabelValue('p', labelText, valueText));
  });
}

function renderArrangements(job) {
  if (job.source === 'hr') {
    elements.arrangements.append(createLabelValue('p', '工作安排', '以招聘方发布的岗位描述为准。'));
    return;
  }
  [
    ['面向对象', '2026 届本科及硕士在校生'],
    ['实习周期', '每周不少于 4 天，连续 3 个月及以上'],
    ['工作方式', job.city === '远程' ? '远程协作' : `${job.city} 办公，支持团队协作安排`],
    ['招聘流程', '简历筛选、业务面试、录用沟通'],
  ].forEach(([labelText, valueText]) => {
    elements.arrangements.append(createLabelValue('p', labelText, valueText));
  });
}

function renderNiceToHave(container, tags) {
  if (tags?.length) {
    renderTags(container, tags);
    return;
  }
  const hint = document.createElement('p');
  hint.className = 'history-empty';
  hint.textContent = '加分方向以岗位描述为准。';
  container.replaceChildren(hint);
}

function renderJob(job) {
  elements.company.textContent = job.company;
  const isHrListing = job.source === 'hr';
  elements.companySubtitle.textContent = isHrListing ? '招聘方发布的岗位' : `${COMPANY.subtitle} · 官方招聘信息`;
  elements.title.textContent = job.title;
  elements.meta.textContent = `${job.company} · ${job.city} · ${job.salary}`;
  elements.description.textContent = job.description;
  renderList(elements.responsibilities, job.responsibilities?.length ? job.responsibilities : ['岗位职责以招聘方岗位描述为准。']);
  renderList(elements.requirements, buildRequirementItems(job));
  renderNiceToHave(elements.niceToHave, job.niceToHave);
  renderSummary(job);
  renderArrangements(job);
  renderList(elements.applyNotes, isHrListing ? ['投递材料与流程以招聘方发布的岗位描述为准。'] : [
    '请提交一页中文简历，PDF 格式优先。',
    '邮件标题建议使用：姓名-学校-岗位名称-每周可实习天数。',
    '如有作品集、项目报告或数据分析案例，可随简历一并附上。',
  ]);
}

function showStatus(message, kind = 'info') {
  elements.status.replaceChildren();
  const content = document.createElement('div');
  content.className = `job-detail-status-card ${kind}`;
  const title = document.createElement('strong');
  title.textContent = message.title;
  const copy = document.createElement('p');
  copy.textContent = message.copy;
  content.append(title, copy);
  elements.status.append(content);
  elements.hero.hidden = true;
  elements.layout.hidden = true;
}

function showJob() {
  elements.status.replaceChildren();
  elements.hero.hidden = false;
  elements.layout.hidden = false;
}

// 只给同一个 id 补充种子岗位里缺失的展示字段（如加分方向），绝不用作兜底岗位。
function mergeStaticExtras(job) {
  const staticJob = findJobById(job.id, JOBS);
  return {
    ...job,
    niceToHave: job.niceToHave ?? staticJob?.niceToHave ?? [],
  };
}

async function renderJobDetailPage() {
  const params = new URLSearchParams(window.location.search);
  const jobId = params.get('id');

  showStatus({ title: '正在加载岗位…', copy: '正在从招聘岗位库读取岗位信息。' }, 'loading');

  const result = await fetchJobDetails(fetch, jobId);

  if (result.status === 'not-found') {
    showStatus({ title: '岗位不存在或已下线', copy: '请返回岗位池查看当前可投递的岗位。' }, 'not-found');
    return;
  }
  if (result.status === 'error') {
    showStatus({ title: '岗位加载失败', copy: '网络异常或服务暂时不可用，请稍后重试。' }, 'error');
    return;
  }

  showJob();
  renderJob(mergeStaticExtras(enrichJob(result.job)));
}

renderJobDetailPage();
