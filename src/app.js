import { withPendingForm } from './form-submission.js';
import { apiRequest } from './api-client.js';
import { validateResumeUpload } from './resume-upload.js';
import {
  COMPANY,
  SAMPLE_RESUME_TEXT,
  JOBS,
  rankJobs,
  analyzeJobFit,
  analyzeJobDescription,
  buildAdminCandidateInsight,
  buildCandidateMatchSummary,
  buildCandidateFitHighlights,
  buildCompositeCapabilityDetails,
  buildEvidenceConfidenceSummary,
  buildEvidenceTrace,
  filterHrCandidatesForReview,
  buildHrCandidateQueueSummary,
  buildInterviewQuestions,
  buildPotentialAnalysis,
  buildResumeAdvice,
  resolveHrCandidateSelection,
  buildResumeSummary,
  buildScoreExplanation,
  buildTeamComplement,
  buildTailoredResumeSnippet,
  enrichJob,
  parseResumeText,
  sortHrCandidatesForReview,
} from './matcher.js';
import { buildJobDetailUrl } from './job-navigation.js';
import { refreshActionsForRole } from './refresh-plan.js';

const HIGHLIGHT_CLASS = 'hl-target';
const HIGHLIGHT_FLASH_CLASS = 'hl-flash';
const DEFAULT_PARSE_STATUS = '等待上传 PDF 简历。解析完成后会提取技能、经历证据、语言与求职偏好。';

function createEmptyProfile(name = '求职者') {
  return {
    name,
    gender: '未填写',
    headline: '上传 PDF 简历后生成候选人画像',
    target: '上传简历后提取求职偏好',
    cityPreferences: [],
    skills: [],
    languages: [],
    softSkills: [],
    skillEvidence: {},
    interests: [],
    experiences: [],
    rawResume: '',
  };
}

function repairProfileFromRawText(profile, rawText) {
  if (!rawText?.trim()) return profile;
  const reparsedProfile = parseResumeText(rawText);
  return {
    ...profile,
    ...reparsedProfile,
    rawResume: rawText,
  };
}

function formatSafeResumeMeta(metaText, fallback = '简历已解析') {
  const clean = String(metaText ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  if (clean.length > 48 || /(电话|邮箱|联系方式|实习经历|工作职责|个人简历)/.test(clean)) {
    return fallback;
  }
  return clean;
}

const state = {
  mode: 'student',
  currentUser: null,
  profile: createEmptyProfile('求职者'),
  resumeText: '',
  resumeFileName: '',
  hasParsedResume: false,
  customJob: null,
  customJdStatus: '不会把这份 JD 保存到岗位库；分析结果只保留在本次页面会话。',
  jobs: [...JOBS],
  candidates: [],
  accountUsers: [],
  history: { resumes: [], matchRuns: [] },
  applications: [],
  applicationPendingJobId: '',
  applicationNotice: '',
  applicationNoticeJobId: '',
  applicationNoticeTone: '',
  renderedApplicationContext: null,
  generatedSnippet: null,
  selectedJobId: 'data-analyst-intern',
  selectedCandidateId: '',
  hrCandidateFilters: { query: '', stage: 'all' },
  rankings: rankJobs(createEmptyProfile('求职者'), JOBS),
  parseStatus: DEFAULT_PARSE_STATUS,
  adminResult: '粘贴 JD 后，会自动抽取岗位能力标签并加入岗位池。',
  accountResult: '新增后即可用该邮箱和密码登录。',
};

const elements = {
  appShell: document.querySelector('#app-shell'),
  loginScreen: document.querySelector('#login-screen'),
  loginForm: document.querySelector('#login-form'),
  loginEmail: document.querySelector('#login-email'),
  loginPassword: document.querySelector('#login-password'),
  loginError: document.querySelector('#login-error'),
  openRegisterModal: document.querySelector('#open-register-modal'),
  registerDialog: document.querySelector('#register-dialog'),
  closeRegisterModal: document.querySelector('#close-register-modal'),
  registerForm: document.querySelector('#register-form'),
  registerName: document.querySelector('#register-name'),
  registerEmail: document.querySelector('#register-email'),
  registerPassword: document.querySelector('#register-password'),
  registerConfirmPassword: document.querySelector('#register-confirm-password'),
  registerError: document.querySelector('#register-error'),
  logoutButton: document.querySelector('#logout-button'),
  sessionStatus: document.querySelector('#session-status'),
  authUserName: document.querySelector('#auth-user-name'),
  authRoleLabel: document.querySelector('#auth-role-label'),
  studentWorkspace: document.querySelector('#student-workspace'),
  adminWorkspace: document.querySelector('#admin-workspace'),
  accountAdminWorkspace: document.querySelector('#account-admin-workspace'),
  companySubtitle: document.querySelector('#company-subtitle'),
  companyName: document.querySelector('#company-name'),
  studentName: document.querySelector('#student-name'),
  studentHeadline: document.querySelector('#student-headline'),
  studentMeta: document.querySelector('#student-meta'),
  studentTarget: document.querySelector('#student-target'),
  resumeDocument: document.querySelector('#resume-document'),
  resumeUploadForm: document.querySelector('#resume-upload-form'),
  resumeFile: document.querySelector('#resume-file'),
  resumePickerButton: document.querySelector('#resume-picker-button'),
  resumeSubmitButton: document.querySelector('#resume-submit-button'),
  selectedFileName: document.querySelector('#selected-file-name'),
  sampleResumeButton: document.querySelector('#sample-resume-button'),
  resumeHistoryList: document.querySelector('#resume-history-list'),
  parseStatus: document.querySelector('#parse-status'),
  potentialSummary: document.querySelector('#potential-summary'),
  potentialSignals: document.querySelector('#potential-signals'),
  workflowChecklist: document.querySelector('#workflow-checklist'),
  matchDashboardList: document.querySelector('#match-dashboard-list'),
  skillList: document.querySelector('#skill-list'),
  languageList: document.querySelector('#language-list'),
  softSkillList: document.querySelector('#soft-skill-list'),
  jobCount: document.querySelector('#job-count'),
  jobList: document.querySelector('#job-list'),
  refreshJobsButton: document.querySelector('#refresh-jobs-button'),
  jobRefreshStatus: document.querySelector('#job-refresh-status'),
  customJdForm: document.querySelector('#custom-jd-form'),
  customJdJobTitle: document.querySelector('#custom-jd-job-title'),
  customJdCity: document.querySelector('#custom-jd-city'),
  customJdDescription: document.querySelector('#custom-jd-description'),
  customJdStatus: document.querySelector('#custom-jd-status'),
  openAdminModal: document.querySelector('#open-admin-modal'),
  closeAdminModal: document.querySelector('#close-admin-modal'),
  adminDialog: document.querySelector('#admin-job-dialog'),
  adminForm: document.querySelector('#admin-form'),
  adminTitle: document.querySelector('#admin-title'),
  adminCity: document.querySelector('#admin-city'),
  adminDescription: document.querySelector('#admin-description'),
  adminResult: document.querySelector('#admin-result'),
  adminJobCount: document.querySelector('#admin-job-count'),
  adminJobList: document.querySelector('#admin-job-list'),
  candidateCount: document.querySelector('#candidate-count'),
  candidateList: document.querySelector('#candidate-list'),
  hrCandidateSearch: document.querySelector('#hr-candidate-search'),
  hrCandidateStage: document.querySelector('#hr-candidate-stage'),
  adminCandidatePanel: document.querySelector('#admin-candidate-panel'),
  adminCandidateName: document.querySelector('#admin-candidate-name'),
  adminCandidateStatus: document.querySelector('#admin-candidate-status'),
  adminCandidateHighlights: document.querySelector('#admin-candidate-highlights'),
  adminResumeDocument: document.querySelector('#admin-resume-document'),
  adminMatchTitle: document.querySelector('#admin-match-title'),
  adminMatchFormula: document.querySelector('#admin-match-formula'),
  adminMatchBreakdown: document.querySelector('#admin-match-breakdown'),
  teamComplementTitle: document.querySelector('#team-complement-title'),
  teamComplementList: document.querySelector('#team-complement-list'),
  submittedJobList: document.querySelector('#submitted-job-list'),
  screeningRecommendation: document.querySelector('#screening-recommendation'),
  routingRecommendation: document.querySelector('#routing-recommendation'),
  suggestedJobList: document.querySelector('#suggested-job-list'),
  interviewQuestionList: document.querySelector('#interview-question-list'),
  selectedJobTitle: document.querySelector('#selected-job-title'),
  selectedJobMeta: document.querySelector('#selected-job-meta'),
  scoreRing: document.querySelector('#score-ring'),
  scoreValue: document.querySelector('#score-value'),
  priorityActionPanel: document.querySelector('#priority-action-panel'),
  applicationAction: document.querySelector('#application-action'),
  compositeList: document.querySelector('#composite-list'),
  scoreFormula: document.querySelector('#score-formula'),
  requirementLedger: document.querySelector('#requirement-ledger'),
  scoreBreakdown: document.querySelector('#score-breakdown'),
  confidencePanel: document.querySelector('#confidence-panel'),
  confidenceChain: document.querySelector('#confidence-chain'),
  evidenceJd: document.querySelector('#evidence-jd'),
  evidenceResume: document.querySelector('#evidence-resume'),
  skillDetailList: document.querySelector('#skill-detail-list'),
  screeningSignal: document.querySelector('#screening-signal'),
  rewriteList: document.querySelector('#rewrite-list'),
  generateSnippet: document.querySelector('#generate-snippet'),
  tailoredSnippet: document.querySelector('#tailored-snippet'),
  accountUserCount: document.querySelector('#account-user-count'),
  accountUserList: document.querySelector('#account-user-list'),
  accountUserForm: document.querySelector('#account-user-form'),
  accountName: document.querySelector('#account-name'),
  accountEmail: document.querySelector('#account-email'),
  accountRole: document.querySelector('#account-role'),
  accountPassword: document.querySelector('#account-password'),
  accountResult: document.querySelector('#account-result'),
};

function resetStudentWorkspaceState(name = '求职者') {
  state.profile = createEmptyProfile(name);
  state.resumeText = '';
  state.resumeFileName = '';
  state.hasParsedResume = false;
  state.customJob = null;
  state.customJdStatus = '不会把这份 JD 保存到岗位库；分析结果只保留在本次页面会话。';
  state.history = { resumes: [], matchRuns: [] };
  state.applications = [];
  state.applicationPendingJobId = '';
  state.applicationNotice = '';
  state.applicationNoticeJobId = '';
  state.applicationNoticeTone = '';
  state.renderedApplicationContext = null;
  state.generatedSnippet = null;
  state.parseStatus = '等待上传 PDF 简历。解析完成后会提取技能、经历证据、语言与求职偏好。';
  if (elements.selectedFileName) elements.selectedFileName.textContent = '未选择文件';
  if (elements.resumeFile) elements.resumeFile.value = '';
  setResumePending(false);
  if (elements.refreshJobsButton) {
    elements.refreshJobsButton.disabled = false;
    elements.refreshJobsButton.textContent = '刷新岗位';
  }
  if (elements.jobRefreshStatus) elements.jobRefreshStatus.textContent = '';
}


function getRoleLabel(role) {
  return { student: '求职者', hr: 'HR', admin: '管理员' }[role] ?? role;
}

function resetRoleWorkspaceState() {
  state.jobs = [];
  state.candidates = [];
  state.accountUsers = [];
  state.selectedJobId = '';
  state.selectedCandidateId = '';
  state.rankings = [];
  state.adminResult = '粘贴 JD 后，会自动抽取岗位能力标签并加入岗位池。';
  state.accountResult = '新增后即可用该邮箱和密码登录。';
  elements.sessionStatus.textContent = '';
  elements.adminForm?.reset();
  elements.accountUserForm?.reset();
  elements.customJdForm?.reset();
}

function setAuthenticatedUser(user) {
  elements.appShell.hidden = true;
  elements.loginScreen.hidden = false;
  state.currentUser = user;
  resetRoleWorkspaceState();
  state.mode = user.role === 'admin' ? 'account-admin' : user.role === 'hr' ? 'admin' : 'student';
  if (user.role === 'student') resetStudentWorkspaceState(user.name);
  else resetStudentWorkspaceState();
  if (user.role === 'hr') {
    state.hrCandidateFilters = { query: '', stage: 'all' };
    elements.hrCandidateSearch.value = '';
    elements.hrCandidateStage.value = 'all';
  }
  elements.authUserName.textContent = user.name;
  elements.authRoleLabel.textContent = getRoleLabel(user.role);
}

function showLogin(message = '') {
  elements.appShell.hidden = true;
  state.currentUser = null;
  resetStudentWorkspaceState();
  resetRoleWorkspaceState();
  elements.loginScreen.hidden = false;
  elements.loginError.textContent = message;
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

function hasResumeEvidence(profile) {
  const placeholderValues = new Set(['上传后生成', '未识别到', '待补充', '暂无', '']);
  const meaningfulItems = (items = []) =>
    (Array.isArray(items) ? items : [])
      .map((item) => String(item ?? '').trim())
      .filter((item) => item && !placeholderValues.has(item));
  const profileName = String(profile?.name ?? '').trim();
  const hasBrokenName = visibleLength(profileName) <= 1 || isGenericResumeTitle(profileName);
  const skills = meaningfulItems(profile?.skills);
  const languages = meaningfulItems(profile?.languages);
  const softSkills = meaningfulItems(profile?.softSkills);
  const experiences = meaningfulItems(profile?.experiences).filter((item) => item.length >= 12 && /[，。；,.;]|\d|SQL|Python|Excel|Tableau/.test(item));

  return Boolean(skills.length + languages.length + softSkills.length + experiences.length) && !hasBrokenName;
}

function isGenericResumeTitle(line) {
  return ['个人简历', '求职简历', '简历', '我的简历', 'Resume', 'CV'].includes(String(line ?? '').trim());
}

function visibleLength(value) {
  return Array.from(String(value ?? '').trim()).length;
}

function normalizeResumeDisplayText(rawText) {
  const lines = String(rawText ?? '')
    .replace(/\u0000/g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
  const merged = [];
  let singleGlyphBuffer = '';

  lines.forEach((line) => {
    const parts = line.split(/\s+/);
    const normalizedLine =
      parts.length >= 3 && parts.every((part) => visibleLength(part) === 1)
        ? parts.join('')
        : line;

    if (visibleLength(normalizedLine) === 1) {
      singleGlyphBuffer += normalizedLine;
      return;
    }
    if (singleGlyphBuffer) {
      merged.push(singleGlyphBuffer);
      singleGlyphBuffer = '';
    }
    merged.push(normalizedLine);
  });

  if (singleGlyphBuffer) merged.push(singleGlyphBuffer);
  return merged.join('\n');
}

function getDisplayResumeName(lines) {
  const explicit = lines.find((line) => /^(姓名|Name)\s*[：:]/i.test(line));
  if (explicit) {
    const value = explicit.replace(/^(姓名|Name)\s*[：:\s]*/i, '').replace(/[，,；;|].*$/, '').trim();
    if (value) return { name: value, sourceLine: explicit };
  }

  const candidateLine = lines.find((line) => {
    const clean = line.replace(/\s+/g, '');
    return !isGenericResumeTitle(clean) && /^[\u4e00-\u9fa5A-Za-z·]{2,24}$/.test(clean);
  });
  return { name: candidateLine ?? lines[0] ?? '求职者', sourceLine: candidateLine ?? lines[0] ?? '' };
}

function buildResumeStatusWarnings(payload, profile) {
  const warnings = [];
  if (payload.resume.extractionWarning) warnings.push(`OCR 回退：${payload.resume.extractionWarning}`);
  if (profile.parserWarning) warnings.push(`结构化回退：${profile.parserWarning}`);
  return warnings;
}

function getResumeExtractionLabel(textSource = 'pdf-text') {
  return textSource === 'openai-ocr'
    ? 'OpenAI OCR 提取'
    : textSource === 'pdf-text-fallback'
      ? 'PDF 文本提取保底'
      : 'PDF 文本提取';
}

function getResumeParserLabel(profile) {
  return profile.parser === 'deepseek-v4-pro'
    ? 'DeepSeek 结构化解析'
    : profile.parser === 'openai-responses'
      ? 'OpenAI 结构化解析'
      : '本地规则解析';
}

function buildResumeParseStatus(resume, profile, { loadedFromHistory = false } = {}) {
  const warnings = buildResumeStatusWarnings({ resume }, profile);
  const prefix = loadedFromHistory ? '已加载最近一次解析：' : '';
  return `${prefix}${getResumeExtractionLabel(resume.textSource)} + ${getResumeParserLabel(profile)}完成：提取 ${profile.skills.length} 项核心技能、${profile.experiences.length} 条经历证据。${warnings.length ? ` ${warnings.join('；')}` : ''}`;
}

function createLabelValue(tagName, labelText, valueText, className = '') {
  const item = document.createElement(tagName);
  if (className) item.className = className;
  const label = document.createElement('strong');
  label.textContent = labelText;
  item.append(label, document.createTextNode(valueText));
  return item;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getScoreTone(score) {
  if (score >= 80) return 'strong';
  if (score >= 65) return 'medium';
  return 'low';
}

function getApplicationForJob(jobId) {
  return state.applications.find((application) => application.jobId === jobId);
}

function formatApplicationTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '已记录投递';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function getScoreToneLabel(score) {
  if (score >= 80) return '强匹配';
  if (score >= 65) return '可投递';
  return '暂缓';
}

function getConfidenceTone(confidence) {
  if (confidence >= 0.9) return 'high';
  if (confidence >= 0.7) return 'medium';
  return 'low';
}

function selectStudentJob(jobId) {
  state.selectedJobId = jobId;
  renderJobs();
  renderAnalysis();
}

function clearHighlights(container) {
  container.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((node) => {
    node.replaceWith(document.createTextNode(node.textContent));
  });
  container.normalize();
}

function highlightKeyword(container, keyword) {
  if (!container || !keyword?.trim()) return [];

  clearHighlights(container);
  const pattern = new RegExp(escapeRegExp(keyword.trim()), 'gi');
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (parent?.closest(`.${HIGHLIGHT_CLASS}, script, style, textarea, input`)) return NodeFilter.FILTER_REJECT;
      pattern.lastIndex = 0;
      return pattern.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const textNodes = [];

  while (walker.nextNode()) {
    textNodes.push(walker.currentNode);
  }

  return textNodes.flatMap((node) => {
    const matches = [];
    const fragment = document.createDocumentFragment();
    const source = node.nodeValue;
    let cursor = 0;
    pattern.lastIndex = 0;

    source.replace(pattern, (match, index) => {
      if (index > cursor) {
        fragment.append(document.createTextNode(source.slice(cursor, index)));
      }
      const highlight = document.createElement('span');
      highlight.className = `${HIGHLIGHT_CLASS} ${HIGHLIGHT_FLASH_CLASS}`;
      highlight.textContent = match;
      fragment.append(highlight);
      matches.push(highlight);
      cursor = index + match.length;
      return match;
    });

    if (cursor < source.length) {
      fragment.append(document.createTextNode(source.slice(cursor)));
    }

    node.replaceWith(fragment);
    return matches;
  });
}

function scrollFirstMatch(matches) {
  matches[0]?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
}

function highlightEvidenceFocus(focus) {
  const resumeMatches = highlightKeyword(elements.resumeDocument, focus);
  const activeJobCard = elements.jobList.querySelector('.job-card.active');
  const jobMatches = highlightKeyword(activeJobCard, focus);
  scrollFirstMatch(resumeMatches);
  scrollFirstMatch(jobMatches);
}

function renderPotentialAnalysis() {
  if (!hasResumeEvidence(state.profile)) {
    const score = document.createElement('strong');
    score.textContent = '待解析';
    const label = document.createElement('span');
    label.textContent = '上传简历后生成';
    const trend = document.createElement('p');
    trend.textContent = '能力标签会基于技能、项目经历和活动证据生成。';
    elements.potentialSummary.replaceChildren(score, label, trend);
    elements.potentialSignals.replaceChildren(
      Object.assign(document.createElement('p'), { textContent: '当前还没有可用于评估的简历证据。' }),
    );
    return;
  }

  const potential = buildPotentialAnalysis(state.profile);
  const score = document.createElement('strong');
  score.textContent = `${potential.score}`;
  const label = document.createElement('span');
  label.textContent = potential.label;
  const trend = document.createElement('p');
  trend.textContent = potential.trend;
  elements.potentialSummary.replaceChildren(score, label, trend);
  elements.potentialSignals.replaceChildren(
    ...potential.signals.map((signal) => {
      const item = document.createElement('p');
      item.textContent = signal;
      return item;
    }),
  );
}

function renderResumeHistory() {
  if (!elements.resumeHistoryList) return;
  const runs = state.history.matchRuns ?? [];
  if (!runs.length) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = '登录后上传 PDF 简历，这里会保留解析和匹配记录。';
    elements.resumeHistoryList.replaceChildren(empty);
    return;
  }

  elements.resumeHistoryList.replaceChildren(
    ...runs.slice(0, 5).map((run) => {
      const best = run.scores?.[0];
      const item = document.createElement('article');
      item.className = 'history-item';
      const title = document.createElement('strong');
      title.textContent = run.fileName;
      const meta = document.createElement('p');
      meta.textContent = `${new Date(run.createdAt).toLocaleString('zh-CN')} · 最佳匹配：${best ? `${best.title} ${best.score}分` : '暂无评分'}`;
      const remove = document.createElement('button');
      remove.className = 'text-button danger-button';
      remove.type = 'button';
      remove.textContent = '删除记录';
      remove.setAttribute('aria-label', `删除简历记录 ${run.fileName}`);
      remove.addEventListener('click', async () => {
        if (remove.disabled || !window.confirm(`确定删除「${run.fileName}」及其匹配记录吗？此操作无法撤销。`)) return;
        const user = state.currentUser;
        remove.disabled = true;
        let confirmed = false;
        try {
          const payload = await apiRequest(`/api/resumes?resumeId=${encodeURIComponent(run.resumeId)}`, { method: 'DELETE' });
          if (state.currentUser !== user) return;
          if (payload.deleted !== true || payload.resumeId !== run.resumeId) {
            throw new Error('服务器未确认删除结果，请刷新页面后核实简历状态。');
          }
          confirmed = true;
          const activeResumeId = state.history.resumes?.[0]?.id;
          const deletingActiveResume = !activeResumeId || activeResumeId === run.resumeId;
          state.history = {
            ...state.history,
            resumes: (state.history.resumes ?? []).filter((resume) => resume.id !== run.resumeId),
            matchRuns: (state.history.matchRuns ?? []).filter((item) => item.resumeId !== run.resumeId),
          };
          state.applications = state.applications.map((application) => application.resumeId === run.resumeId
            ? { ...application, resumeId: null }
            : application);
          if (deletingActiveResume) {
            state.hasParsedResume = false;
            state.profile = createEmptyProfile(state.currentUser?.name ?? '求职者');
            state.resumeText = '';
            state.resumeFileName = '';
          }
          await refreshStudentHistory();
          if (state.currentUser !== user) return;
          state.parseStatus = state.hasParsedResume
            ? (deletingActiveResume ? '记录已删除，已加载上一份简历。' : '记录已删除，当前简历已保留。')
            : DEFAULT_PARSE_STATUS;
          render();
        } catch (error) {
          if (state.currentUser !== user) return;
          state.parseStatus = confirmed
            ? `记录已删除，但历史记录刷新失败，请刷新页面重新加载。${state.hasParsedResume ? '当前简历已保留。' : ''}`
            : error.message;
          if (confirmed) render();
          else renderProfile();
        } finally {
          remove.disabled = false;
        }
      });
      item.append(title, meta, remove);
      return item;
    }),
  );
}

function appendResumeLine(section, line) {
  if (line.startsWith('-')) {
    let list = section.querySelector('ul');
    if (!list) {
      list = document.createElement('ul');
      section.append(list);
    }
    const item = document.createElement('li');
    item.textContent = line.replace(/^-\s*/, '');
    list.append(item);
    return;
  }

  const paragraph = document.createElement('p');
  paragraph.textContent = line;
  section.append(paragraph);
}

function renderResumePlaceholder(container = elements.resumeDocument) {
  const empty = document.createElement('div');
  empty.className = 'resume-empty-state';
  const title = document.createElement('strong');
  title.textContent = '上传 PDF 后展示简历摘要';
  const copy = document.createElement('p');
  copy.textContent = '页面只展示姓名、学校、求职意向和能力标签，不再直接铺开完整原文。';
  empty.append(title, copy);
  container.replaceChildren(empty);
}

function renderResumeExtractionFallback(rawText, container = elements.resumeDocument) {
  const empty = document.createElement('div');
  empty.className = 'resume-empty-state';
  const title = document.createElement('strong');
  title.textContent = '暂未识别到稳定简历关键词';
  const copy = document.createElement('p');
  const length = String(rawText ?? '').trim().length;
  copy.textContent = length
    ? `已读取约 ${length} 个字符，但姓名、学校、技能或经历字段不足。请确认 PDF 清晰度，配置 OCR 后可自动重试。`
    : '请上传清晰 PDF，解析成功后会自动生成摘要和标签。';
  empty.append(title, copy);
  container.replaceChildren(empty);
}

function renderResumeSummaryCard(profile, container, submittedJobTitles = [], options = {}) {
  const summary = buildResumeSummary(profile, submittedJobTitles);
  const showExperiences = options.showExperiences ?? true;
  const header = document.createElement('div');
  header.className = 'resume-header resume-summary-header';

  const name = document.createElement('h2');
  name.textContent = summary.name;
  const meta = document.createElement('p');
  meta.className = 'resume-summary-meta';
  meta.textContent = summary.metaText;
  const submitted = document.createElement('p');
  submitted.className = 'resume-submitted-line';
  submitted.textContent = summary.submittedText;
  header.append(name, meta, submitted);

  const tagGroups = document.createElement('div');
  tagGroups.className = 'resume-tag-groups';
  summary.tagGroups.forEach((group) => {
    const section = document.createElement('section');
    section.className = 'resume-tag-group';
    const label = document.createElement('strong');
    label.textContent = group.label;
    const tags = document.createElement('div');
    tags.className = 'tag-list tight-tags';
    renderTags(tags, group.tags);
    section.append(label, tags);
    tagGroups.append(section);
  });

  const body = document.createElement('div');
  body.className = 'resume-body';
  if (showExperiences && summary.experiences.length) {
    const experienceSection = document.createElement('section');
    experienceSection.className = 'resume-section resume-compact-experience';
    const heading = document.createElement('h4');
    heading.textContent = '经历证据';
    const list = document.createElement('ul');
    summary.experiences.forEach((experience) => {
      const item = document.createElement('li');
      item.textContent = experience;
      list.append(item);
    });
    experienceSection.append(heading, list);
    body.append(experienceSection);
  }

  container.replaceChildren(header, tagGroups, body);
}

function renderResumeDocumentFromText(rawText, container = elements.resumeDocument, options = {}) {
  const profile = options.profile ? repairProfileFromRawText(options.profile, rawText) : null;
  if (profile?.name && hasResumeEvidence(profile)) {
    renderResumeSummaryCard(profile, container, options.submittedJobTitles ?? [], options.summaryOptions ?? {});
    return;
  }

  const text = normalizeResumeDisplayText(rawText).trim();
  if (!text) {
    renderResumePlaceholder(container);
    return;
  }
  renderResumeExtractionFallback(text, container);
}

function renderProfile() {
  document.body.dataset.mode = state.mode;
  elements.studentWorkspace.hidden = state.mode !== 'student';
  elements.adminWorkspace.hidden = state.mode !== 'admin';
  elements.accountAdminWorkspace.hidden = state.mode !== 'account-admin';
  const workspaceMap = {
    student: elements.studentWorkspace,
    admin: elements.adminWorkspace,
    'account-admin': elements.accountAdminWorkspace,
  };
  const activeWorkspace = workspaceMap[state.mode];
  activeWorkspace?.classList.remove('workspace-fade-in');
  window.requestAnimationFrame(() => activeWorkspace?.classList.add('workspace-fade-in'));
  elements.companySubtitle.textContent = `${COMPANY.name} · ${COMPANY.subtitle}`;
  elements.companyName.textContent = COMPANY.name;
  const resumeSummary = buildResumeSummary(state.profile, []);
  elements.studentName.textContent = resumeSummary.name;
  elements.studentHeadline.textContent = formatSafeResumeMeta(resumeSummary.metaText, '简历摘要待生成');
  const cityText = state.profile.cityPreferences?.length ? state.profile.cityPreferences.join(' / ') : '城市偏好待解析';
  elements.studentMeta.textContent = `${state.profile.gender ?? '未填写'} · ${cityText}`;
  elements.studentTarget.textContent = state.profile.target;
  elements.parseStatus.textContent = state.parseStatus;
  if (state.resumeText.trim()) {
    renderResumeDocumentFromText(state.resumeText, elements.resumeDocument, {
      profile: state.profile,
      summaryOptions: { showExperiences: false },
    });
  } else {
    renderResumePlaceholder();
  }
  renderPotentialAnalysis();
  renderResumeHistory();
  const emptyTag = state.hasParsedResume ? ['未识别到'] : ['上传后生成'];
  renderTags(elements.skillList, state.profile.skills?.length ? state.profile.skills : emptyTag);
  renderTags(elements.languageList, state.profile.languages?.length ? state.profile.languages : emptyTag);
  renderTags(elements.softSkillList, state.profile.softSkills?.length ? state.profile.softSkills : emptyTag);
}

function createWorkflowStep(number, label, detail, status) {
  const item = document.createElement('article');
  item.className = `workflow-step ${status}`;

  const index = document.createElement('span');
  index.className = 'workflow-step-index';
  index.textContent = String(number).padStart(2, '0');

  const content = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = label;
  const copy = document.createElement('p');
  copy.textContent = detail;
  content.append(title, copy);
  item.append(index, content);
  return item;
}

function renderWorkflowChecklist() {
  if (!elements.workflowChecklist) return;
  const hasEvidence = hasResumeEvidence(state.profile);
  const selectedJob = state.jobs.find((job) => job.id === state.selectedJobId) ?? state.jobs[0];
  const selectedAnalysis = state.rankings.find((analysis) => analysis.job.id === selectedJob?.id);
  const gaps = hasEvidence ? (selectedAnalysis?.gaps ?? []).filter(Boolean).slice(0, 2) : [];
  const application = selectedJob ? getApplicationForJob(selectedJob.id) : null;
  const firstOpenStep = hasEvidence ? (application ? 0 : selectedJob ? 3 : 2) : 1;
  const steps = [
    {
      label: hasEvidence ? '简历已解析' : '上传简历',
      detail: hasEvidence
        ? `${state.profile.skills.length} 项能力，${state.profile.experiences.length} 条经历证据`
        : '先上传文字型 PDF，避免只看示例数据',
      done: hasEvidence,
    },
    {
      label: selectedJob ? '已选目标岗位' : '选择目标岗位',
      detail: selectedJob ? selectedJob.title : '从岗位池选择一个岗位查看分析',
      done: Boolean(selectedJob),
    },
    {
      label: selectedJob?.source === 'custom' ? '分析自定义 JD' : application ? '岗位已投递' : hasEvidence ? '投递目标岗位' : '查看匹配结果',
      detail: !selectedJob ? '等待有可分析的岗位' : selectedJob.source === 'custom' ? '仅分析，请通过原招聘渠道投递' : application
        ? `${selectedJob.title} · ${formatApplicationTime(application.createdAt)}`
        : hasEvidence
          ? gaps.length
            ? `投递前优先补：${gaps.join('、')}`
            : '材料已就绪，可提交给 HR'
          : `${state.jobs.length} 个岗位等待匹配`,
      done: Boolean(application),
    },
  ];

  elements.workflowChecklist.replaceChildren(
    ...steps.map((step, index) => {
      const status = step.done ? 'done' : firstOpenStep === index + 1 ? 'active' : 'pending';
      return createWorkflowStep(index + 1, step.label, step.detail, status);
    }),
  );
}

function createPrioritySection(labelText, children) {
  const section = document.createElement('section');
  const label = document.createElement('span');
  label.textContent = labelText;
  section.append(label, ...children);
  return section;
}

async function toggleStudentApplication(job) {
  if (state.applicationPendingJobId || job.source === 'custom') return;
  const user = state.currentUser;
  const existing = getApplicationForJob(job.id);
  state.applicationPendingJobId = job.id;
  state.applicationNotice = '';
  state.applicationNoticeJobId = job.id;
  state.applicationNoticeTone = '';
  renderApplicationAction(job);

  try {
    if (existing) {
      const payload = await apiRequest(`/api/applications?jobId=${encodeURIComponent(job.id)}`, { method: 'DELETE' });
      if (state.currentUser !== user) return;
      if (payload.withdrawn !== true || payload.jobId !== job.id) {
        throw new Error('服务器未确认撤回结果，请刷新页面后核实投递状态。');
      }
      state.applications = state.applications.filter((item) => item.jobId !== job.id);
    } else {
      const payload = await apiRequest('/api/applications', {
        method: 'POST',
        body: JSON.stringify({ jobId: job.id }),
      });
      if (state.currentUser !== user) return;
      const application = payload.application;
      if (typeof application?.id !== 'string' || !application.id.trim() || application.jobId !== job.id || application.status !== 'submitted') {
        throw new Error('服务器未确认投递结果，请刷新页面后核实投递状态。');
      }
      state.applications = [application, ...state.applications.filter((item) => item.jobId !== job.id)];
    }
    state.applicationNotice = existing ? `已撤回「${job.title}」的投递。` : `已投递「${job.title}」，HR 现在可以看到你的材料。`;
    state.applicationNoticeTone = 'success';
  } catch (error) {
    if (state.currentUser === user) {
      state.applicationNotice = error.message;
      state.applicationNoticeTone = 'error';
    }
  } finally {
    if (state.currentUser === user) {
      state.applicationPendingJobId = '';
      renderJobs();
      renderAnalysis();
    }
  }
}

function renderApplicationAction(job) {
  if (!elements.applicationAction) return;
  const previousContext = state.renderedApplicationContext;
  const [previousCopy, previousButton] = elements.applicationAction.children;
  const focused = document.activeElement;
  const restoreFocus = previousContext?.jobId === job.id && previousContext.user === state.currentUser &&
    Boolean(focused && (focused === previousButton || focused === previousCopy));
  const application = getApplicationForJob(job.id);
  const isPending = state.applicationPendingJobId === job.id;
  const hasEvidence = hasResumeEvidence(state.profile);

  const copy = document.createElement('div');
  copy.className = 'application-status-copy';
  copy.tabIndex = -1;
  const title = document.createElement('strong');
  const detail = document.createElement('p');
  if (job.source === 'custom') {
    title.textContent = '自定义 JD 仅用于匹配分析';
    detail.textContent = '此岗位仅在当前会话中可见，不会提交给 HR。请通过原招聘渠道投递。';
  } else if (application) {
    title.textContent = '已投递给 HR';
    detail.textContent = application.resumeId
      ? `${formatApplicationTime(application.createdAt)}提交，这次投递绑定了当时的简历版本。`
      : `${formatApplicationTime(application.createdAt)}提交，原简历已不可用，仍可撤回投递。`;
  } else if (hasEvidence) {
    title.textContent = '准备投递这个岗位';
    detail.textContent = '提交后，当前简历和匹配结果会进入 HR 候选人池。';
  } else {
    title.textContent = '上传简历后可投递';
    detail.textContent = '先完成 PDF 解析，系统会把简历版本和目标岗位一起记录。';
  }
  copy.append(title, detail);

  if (state.applicationNotice && state.applicationNoticeJobId === job.id) {
    const notice = document.createElement('p');
    notice.className = `application-notice ${state.applicationNoticeTone}`;
    notice.textContent = state.applicationNotice;
    copy.append(notice);
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.className = application ? 'secondary-button compact-button' : 'primary-button compact-button';
  button.disabled = job.source === 'custom' || Boolean(state.applicationPendingJobId) || (!application && !hasEvidence);
  button.textContent = isPending ? (application ? '正在撤回...' : '正在投递...') : application ? '撤回投递' : '投递该岗位';
  if (job.source === 'custom') button.textContent = '仅分析';
  button.addEventListener('click', () => toggleStudentApplication(job));
  elements.applicationAction.replaceChildren(copy, button);
  state.renderedApplicationContext = { jobId: job.id, user: state.currentUser };
  if (restoreFocus) (button.disabled ? copy : button).focus({ preventScroll: true });
}

function renderPriorityActionPanel(selectedJob, analysis, advice) {
  if (!elements.priorityActionPanel) return;

  if (!hasResumeEvidence(state.profile)) {
    const title = document.createElement('strong');
    title.textContent = '先上传可识别 PDF 简历';
    const copy = document.createElement('p');
    copy.textContent = '上传后会抽取姓名、学校、经历证据和能力标签，再生成岗位匹配分与简历改写建议。';
    elements.priorityActionPanel.replaceChildren(title, copy);
    return;
  }

  const missingKeywords = (advice.missingKeywords ?? []).slice(0, 4);
  const coveredKeywords = (advice.coveredKeywords ?? []).slice(0, 4);
  const actions = (advice.nextActions ?? []).slice(0, 3);
  const recommendation =
    analysis.score >= 80 ? '建议投递前做一次定向润色' : analysis.score >= 65 ? '先补强关键证据再投递' : '先换更贴近的岗位或补项目';

  const header = document.createElement('div');
  header.className = 'priority-action-header';
  const titleBlock = document.createElement('div');
  const eyebrow = document.createElement('span');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = '优先处理';
  const title = document.createElement('strong');
  title.textContent = recommendation;
  titleBlock.append(eyebrow, title);
  const status = document.createElement('em');
  status.textContent = `${selectedJob.title} · ${analysis.score}分`;
  header.append(titleBlock, status);

  const gapTags = document.createElement('div');
  gapTags.className = 'tag-list tight-tags priority-tags';
  renderTags(gapTags, missingKeywords.length ? missingKeywords : ['暂无明显关键词缺口'], missingKeywords.length ? 'gap' : 'covered');

  const coveredTags = document.createElement('div');
  coveredTags.className = 'tag-list tight-tags priority-tags';
  renderTags(coveredTags, coveredKeywords.length ? coveredKeywords : ['等待更多证据'], 'covered');

  const actionList = document.createElement('ol');
  actions.forEach((action) => {
    const item = document.createElement('li');
    item.textContent = action;
    actionList.append(item);
  });

  const grid = document.createElement('div');
  grid.className = 'priority-action-grid';
  grid.append(
    createPrioritySection('关键词缺口', [gapTags]),
    createPrioritySection('已覆盖能力', [coveredTags]),
    createPrioritySection('建议动作', [actionList]),
  );

  elements.priorityActionPanel.replaceChildren(header, grid);
}

function renderMatchDashboard() {
  renderWorkflowChecklist();
  if (!hasResumeEvidence(state.profile)) {
    const summary = document.createElement('article');
    summary.className = 'match-dashboard-summary';
    const summaryLabel = document.createElement('span');
    summaryLabel.textContent = '岗位池';
    const summaryTitle = document.createElement('strong');
    summaryTitle.textContent = `${state.jobs.length} 个岗位待分析`;
    const summaryMeta = document.createElement('p');
    summaryMeta.textContent = '先上传简历，再生成推荐顺序';
    summary.append(summaryLabel, summaryTitle, summaryMeta);

    elements.matchDashboardList.replaceChildren(
      summary,
      ...state.jobs.slice(0, 3).map((job) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = job.id === state.selectedJobId ? 'match-dashboard-card pending active' : 'match-dashboard-card pending';
        card.style.setProperty('--score', 0);
        card.setAttribute('aria-label', `切换到${job.title}`);
        card.addEventListener('click', () => selectStudentJob(job.id));

        const ring = document.createElement('div');
        ring.className = 'dashboard-score-ring';
        const score = document.createElement('strong');
        score.textContent = '--';
        ring.append(score);

        const content = document.createElement('div');
        content.className = 'dashboard-card-content';
        const title = document.createElement('strong');
        title.textContent = job.title;
        const level = document.createElement('p');
        level.textContent = '等待匹配';
        content.append(title, level);
        card.append(ring, content);
        return card;
      }),
    );
    return;
  }

  const bestMatch = state.rankings[0];
  const viableCount = state.rankings.filter((analysis) => analysis.score >= 65).length;
  const strongCount = state.rankings.filter((analysis) => analysis.score >= 80).length;
  const summary = document.createElement('article');
  summary.className = 'match-dashboard-summary';
  const summaryLabel = document.createElement('span');
  summaryLabel.textContent = '最佳匹配';
  const summaryTitle = document.createElement('strong');
  summaryTitle.textContent = bestMatch ? `${bestMatch.job.title} · ${bestMatch.score}分` : '暂无岗位';
  const summaryMeta = document.createElement('p');
  summaryMeta.textContent = `${strongCount} 个强匹配，${viableCount} 个建议投递`;
  if (state.applications.length) {
    summaryMeta.textContent += `，${state.applications.length} 个已投递`;
  }
  summary.append(summaryLabel, summaryTitle, summaryMeta);

  elements.matchDashboardList.replaceChildren(
    summary,
    ...state.rankings.slice(0, 3).map((analysis, index) => {
      const tone = getScoreTone(analysis.score);
      const card = document.createElement('button');
      card.type = 'button';
      card.className =
        analysis.job.id === state.selectedJobId ? `match-dashboard-card ${tone} active` : `match-dashboard-card ${tone}`;
      card.style.setProperty('--score', analysis.score);
      card.style.setProperty('--delay', `${Math.min(index * 35, 180)}ms`);
      card.setAttribute('aria-label', `切换到${analysis.job.title}匹配分析`);
      card.addEventListener('click', () => selectStudentJob(analysis.job.id));

      const ring = document.createElement('div');
      ring.className = 'dashboard-score-ring';
      const score = document.createElement('strong');
      score.textContent = analysis.score;
      ring.append(score);

      const content = document.createElement('div');
      content.className = 'dashboard-card-content';
      const title = document.createElement('strong');
      title.textContent = analysis.job.title;
      const level = document.createElement('p');
      level.textContent = getScoreToneLabel(analysis.score);
      content.append(title, level);
      card.append(ring, content);
      return card;
    }),
  );
}

function createJobCard(analysis) {
  const hasEvidence = hasResumeEvidence(state.profile);
  const application = getApplicationForJob(analysis.job.id);
  const card = document.createElement('article');
  card.className = analysis.job.id === state.selectedJobId ? 'job-card active' : 'job-card';
  card.dataset.jobId = analysis.job.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `查看${analysis.job.title}匹配分析`);

  card.addEventListener('click', () => selectStudentJob(analysis.job.id));
  card.addEventListener('keydown', (event) => {
    if (event.target !== card) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectStudentJob(analysis.job.id);
    }
  });

  const titleRow = document.createElement('div');
  titleRow.className = 'job-title-row';
  const titleBlock = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = analysis.job.title;
  const meta = document.createElement('p');
  meta.className = 'job-meta';
  meta.textContent = `${analysis.job.company} · ${analysis.job.city} · ${analysis.job.salary}`;
  titleBlock.append(title, meta);

  const score = document.createElement('span');
  score.className = 'mini-score';
  score.textContent = hasEvidence ? analysis.score : '--';
  titleRow.append(titleBlock, score);

  const tagList = document.createElement('div');
  tagList.className = 'tag-list job-keywords';
  renderTags(tagList, analysis.job.tags.slice(0, 4));

  const requirementList = document.createElement('div');
  requirementList.className = 'job-signal-strip';
  [
    ['核心', analysis.job.tags.slice(0, 3).join('、') || '待补充'],
    ['软技能', (analysis.job.softSkills ?? []).slice(0, 2).join('、') || '待补充'],
    ['语言', (analysis.job.languageRequirements ?? []).slice(0, 1).join('、') || '待补充'],
  ].forEach(([labelText, valueText]) => {
    requirementList.append(createLabelValue('span', labelText, valueText));
  });

  const description = document.createElement('p');
  description.className = 'job-description';
  description.textContent = analysis.job.description;

  const level = document.createElement('span');
  level.className = 'job-level';
  if (application) level.classList.add('applied');
  level.textContent = application
    ? `已投递 · ${analysis.level}`
    : hasEvidence
      ? analysis.level
      : '待解析';

  const footer = document.createElement('div');
  footer.className = 'job-card-footer';
  const detailLink = document.createElement(analysis.job.source === 'custom' ? 'span' : 'a');
  detailLink.className = 'job-detail-link';
  detailLink.textContent = analysis.job.source === 'custom' ? '仅当前会话' : '查看公司招聘详情';
  if (analysis.job.source === 'custom') {
    detailLink.setAttribute('aria-label', '自定义 JD 仅在当前会话中可见');
  } else {
    detailLink.href = buildJobDetailUrl(analysis.job.id);
    detailLink.setAttribute('aria-label', `查看${analysis.job.company}${analysis.job.title}招聘详情`);
    detailLink.addEventListener('click', (event) => {
      event.stopPropagation();
    });
  }
  footer.append(level, detailLink);

  card.append(titleRow, description, requirementList, tagList, footer);
  return card;
}

function createAdminJobItem(job) {
  const item = document.createElement('a');
  item.className = 'admin-job-item';
  item.href = buildJobDetailUrl(job.id);
  item.setAttribute('aria-label', `查看${job.company}${job.title}招聘详情`);

  const header = document.createElement('div');
  header.className = 'admin-item-header';
  const title = document.createElement('h3');
  title.textContent = job.title;
  const meta = document.createElement('span');
  meta.textContent = `${job.company} · ${job.city} · ${job.salary}`;
  header.append(title, meta);

  const description = document.createElement('p');
  description.textContent = job.description;

  const tagList = document.createElement('div');
  tagList.className = 'tag-list';
  renderTags(tagList, job.tags);

  const detailGrid = document.createElement('div');
  detailGrid.className = 'admin-job-detail-grid';
  [
    ['核心技能', job.hardSkillRequirements?.map((skill) => `${skill.name}：${skill.requiredLevel}`).join('、') || job.tags.join('、') || '待补充'],
    ['软技能', (job.softSkills ?? []).join('、') || '待补充'],
    ['语言', (job.languageRequirements ?? []).join('、') || '待补充'],
  ].forEach(([labelText, valueText]) => {
    detailGrid.append(createLabelValue('p', labelText, valueText));
  });

  item.append(header, description, detailGrid, tagList);
  return item;
}

function createCandidateCard(candidate) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = candidate.id === state.selectedCandidateId ? 'candidate-card active' : 'candidate-card';
  button.dataset.candidateId = candidate.id;
  button.setAttribute('aria-pressed', String(candidate.id === state.selectedCandidateId));
  button.setAttribute('aria-expanded', String(candidate.id === state.selectedCandidateId));
  button.setAttribute('aria-controls', 'admin-candidate-panel');

  const submittedJobs = candidate.submittedJobIds
    .map((jobId) => state.jobs.find((job) => job.id === jobId)?.title)
    .filter(Boolean);

  const name = document.createElement('h3');
  name.id = `candidate-name-${candidate.id}`;
  name.textContent = candidate.name;
  const meta = document.createElement('p');
  const profile = repairProfileFromRawText(candidate.profile, candidate.rawText);
  const summary = buildResumeSummary(profile, submittedJobs);
  meta.textContent = formatSafeResumeMeta(summary.metaText, `${profile.gender ?? '未填写'} · 简历已解析`);
  const submitted = document.createElement('p');
  submitted.className = 'candidate-submitted';
  submitted.id = `candidate-submitted-${candidate.id}`;
  submitted.textContent = submittedJobs.length ? `已提交：${submittedJobs.join('、')}` : '尚未提交岗位';
  const matchSummary = document.createElement('p');
  matchSummary.className = 'candidate-match-summary';
  matchSummary.id = `candidate-match-summary-${candidate.id}`;
  matchSummary.textContent = candidate.matchSummary;
  const resumeSignals = document.createElement('div');
  resumeSignals.className = 'candidate-resume-signals';
  resumeSignals.id = `candidate-resume-signals-${candidate.id}`;
  renderCandidateResumeSignals(resumeSignals, candidate);
  const fitHighlights = document.createElement('div');
  fitHighlights.className = 'candidate-fit-tags';
  fitHighlights.id = `candidate-fit-highlights-${candidate.id}`;
  renderFitHighlights(fitHighlights, buildCandidateFitHighlights(candidate, state.jobs));
  button.setAttribute('aria-labelledby', name.id);
  button.setAttribute('aria-describedby', [submitted.id, matchSummary.id, resumeSignals.id, fitHighlights.id].join(' '));
  button.append(name, meta, submitted, matchSummary, resumeSignals, fitHighlights);
  button.addEventListener('click', () => {
    state.selectedCandidateId = candidate.id;
    render();
  });
  return button;
}

function renderCandidateResumeSignals(container, candidate) {
  const items = [getResumeExtractionLabel(candidate.textSource ?? 'pdf-text')];
  if (candidate.extractionWarning) items.push('OCR 回退');
  container.replaceChildren(
    ...items.map((label) => {
      const chip = document.createElement('span');
      chip.className = label === 'OCR 回退' ? 'fit-chip neutral warning' : 'fit-chip neutral';
      chip.textContent = label;
      if (candidate.extractionWarning && label === 'OCR 回退') {
        chip.title = candidate.extractionWarning;
        chip.setAttribute('aria-label', `OCR 回退：${candidate.extractionWarning}`);
      }
      return chip;
    }),
  );
}

function prependResumeExtractionNote(container, candidate) {
  if (!candidate.extractionWarning) return;
  const note = document.createElement('div');
  note.className = 'resume-signal-note';
  note.setAttribute('role', 'note');
  const title = document.createElement('strong');
  title.textContent = `${getResumeExtractionLabel(candidate.textSource ?? 'pdf-text')} · OCR 回退`;
  const detail = document.createElement('p');
  detail.textContent = candidate.extractionWarning;
  note.append(title, detail);
  container.prepend(note);
}

function renderFitHighlights(container, highlights) {
  const items = highlights?.length ? highlights : [{ type: 'neutral', label: '等待更多匹配证据' }];
  container.replaceChildren(
    ...items.map((item) => {
      const chip = document.createElement('span');
      chip.className = item.type === 'gap' ? 'fit-chip gap' : 'fit-chip';
      chip.textContent = item.label;
      return chip;
    }),
  );
}

function createTagGroup(labelText, tags) {
  const section = document.createElement('div');
  section.className = 'admin-resume-section';
  const label = document.createElement('strong');
  label.textContent = labelText;
  const tagList = document.createElement('div');
  tagList.className = 'tag-list tight-tags';
  renderTags(tagList, tags.length ? tags : ['未填写']);
  section.append(label, tagList);
  return section;
}

function prependAdminResumeDownload(candidate) {
  if (!candidate.resumeDownloadUrl) return;
  const action = document.createElement('a');
  action.className = 'admin-resume-download';
  action.href = candidate.resumeDownloadUrl;
  action.textContent = '下载原简历';
  action.setAttribute('download', candidate.fileName || 'resume.pdf');
  elements.adminResumeDocument.prepend(action);
}

function getCandidateSubmittedJobTitles(candidate) {
  return (candidate.submittedJobIds ?? [])
    .map((jobId) => state.jobs.find((job) => job.id === jobId)?.title)
    .filter(Boolean);
}

function selectCandidateDisplayName(profile, fallbackName = '求职者') {
  const parsedName = String(profile?.name ?? '').trim();
  if (parsedName && !isGenericResumeTitle(parsedName) && parsedName !== '求职者') return parsedName;
  return fallbackName || '求职者';
}

function renderAdminResume(candidate) {
  const profile = repairProfileFromRawText(candidate.profile, candidate.rawText);
  if (candidate.rawText?.trim()) {
    renderResumeDocumentFromText(candidate.rawText, elements.adminResumeDocument, {
      profile,
      submittedJobTitles: getCandidateSubmittedJobTitles(candidate),
    });
    prependResumeExtractionNote(elements.adminResumeDocument, candidate);
    prependAdminResumeDownload(candidate);
    return;
  }

  if (!hasResumeEvidence(profile)) {
    const empty = document.createElement('div');
    empty.className = 'resume-empty-state';
    const title = document.createElement('strong');
    title.textContent = '候选人尚未上传简历';
    const copy = document.createElement('p');
    copy.textContent = '上传后 HR 可在这里查看简历摘要与关键词，并下载原始文件。';
    empty.append(title, copy);
    elements.adminResumeDocument.replaceChildren(empty);
    return;
  }

  renderResumeSummaryCard(profile, elements.adminResumeDocument, getCandidateSubmittedJobTitles(candidate));
  prependResumeExtractionNote(elements.adminResumeDocument, candidate);
  prependAdminResumeDownload(candidate);
}

function renderAdminMatchReview(candidate, insight) {
  if (!hasResumeEvidence(candidate.profile)) {
    elements.adminMatchTitle.textContent = '等待候选人上传简历';
    elements.adminMatchFormula.textContent = '暂无简历证据，不能生成可信评分。';
    elements.adminMatchBreakdown.replaceChildren();
    return;
  }

  const bestMatch = insight.submittedJobs[0] ?? insight.suggestedJobs[0];
  const bestJob = bestMatch ? state.jobs.find((job) => job.id === bestMatch.id) : null;

  if (!bestJob) {
    elements.adminMatchTitle.textContent = '暂无可评分岗位';
    elements.adminMatchFormula.textContent = '候选人尚未提交可分析岗位。';
    elements.adminMatchBreakdown.replaceChildren();
    return;
  }

  const explanation = buildScoreExplanation(candidate.profile, bestJob);
  elements.adminMatchTitle.textContent = `${bestJob.title} · ${explanation.total}分`;
  elements.adminMatchFormula.textContent = explanation.formula;
  elements.adminMatchBreakdown.replaceChildren(
    ...explanation.breakdown.map((item) => {
      const row = document.createElement('div');
      row.className = 'admin-breakdown-row';
      const header = document.createElement('div');
      const label = document.createElement('strong');
      label.textContent = item.label;
      const score = document.createElement('span');
      score.textContent = item.points;
      header.append(label, score);
      const detail = document.createElement('p');
      detail.textContent = item.detail;
      row.append(header, detail);
      return row;
    }),
  );
}

function updateEvidenceTrace(profile, job, focus, shouldHighlight = true) {
  const trace = buildEvidenceTrace(profile, job, focus);
  elements.evidenceJd.textContent = trace.jdText;
  elements.evidenceResume.textContent = trace.resumeText;
  document.querySelectorAll('[data-evidence-focus]').forEach((node) => {
    node.classList.toggle('active-evidence', node.dataset.evidenceFocus === focus);
  });
  if (shouldHighlight) highlightEvidenceFocus(focus);
}

function renderCompositeCapabilities(profile, job) {
  const capabilities = buildCompositeCapabilityDetails(profile, job);
  elements.compositeList.replaceChildren(
    ...(capabilities.length
      ? capabilities.map((capability) => {
          const item = document.createElement('article');
          item.className = capability.matched ? 'composite-item matched' : 'composite-item';
          const title = document.createElement('strong');
          title.textContent = capability.name;
          const description = document.createElement('p');
          description.textContent = capability.description;
          const evidence = document.createElement('span');
          evidence.textContent = capability.conclusion;
          item.append(title, description, evidence);
          return item;
        })
      : [Object.assign(document.createElement('p'), { textContent: '当前 JD 暂未识别出额外复合能力。' })]),
  );
}

function renderConfidencePanel(profile, job) {
  const summary = buildEvidenceConfidenceSummary(profile, job);
  const score = document.createElement('strong');
  score.textContent = `${summary.averageConfidence}%`;
  const text = document.createElement('p');
  text.textContent = summary.summary;
  const detail = document.createElement('span');
  detail.textContent = `${summary.highConfidenceCount}/${summary.details.length} 项高置信证据`;
  elements.confidencePanel.replaceChildren(score, text, detail);
  elements.confidenceChain.replaceChildren(
    ...summary.details.map((item) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = `confidence-chain-item ${getConfidenceTone(item.confidence)}`;
      node.dataset.evidenceFocus = item.name;
      node.title = item.confidenceReason;
      node.addEventListener('click', () => updateEvidenceTrace(profile, job, item.name));
      const dot = document.createElement('span');
      dot.className = 'confidence-dot';
      const name = document.createElement('strong');
      name.textContent = item.name;
      const label = document.createElement('em');
      label.textContent = item.confidenceLabel;
      node.append(dot, name, label);
      return node;
    }),
  );
}

function renderScoreBreakdown(profile, job) {
  const explanation = buildScoreExplanation(profile, job);
  const breakdown = explanation.breakdown;
  elements.scoreFormula.textContent = explanation.formula;
  const priorityLabels = { required: '必备', preferred: '优先', unclear: '未标明优先级' };
  const statusLabels = { met: '有证据', partial: '部分证据', not_evidenced: '未找到证据' };
  elements.requirementLedger.replaceChildren(
    ...explanation.requirementLedger.map((requirement) => {
      const item = document.createElement('article');
      item.className = `requirement-item ${requirement.status}`;
      const header = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = requirement.name;
      const status = document.createElement('span');
      status.textContent = `${priorityLabels[requirement.priority]} · ${statusLabels[requirement.status]}`;
      header.append(name, status);
      const evidence = document.createElement('p');
      evidence.textContent = `${requirement.explanation} 来源：${requirement.sourceText}`;
      item.append(header, evidence);
      return item;
    }),
  );
  renderConfidencePanel(profile, job);
  elements.scoreBreakdown.replaceChildren(
    ...breakdown.map((item) => {
      const row = document.createElement('div');
      row.className = 'breakdown-row';

      const header = document.createElement('div');
      header.className = 'breakdown-header';
      const label = document.createElement('strong');
      label.textContent = item.label;
      const score = document.createElement('span');
      score.textContent = item.points;
      header.append(label, score);

      const bar = document.createElement('div');
      bar.className = 'breakdown-bar';
      const fill = document.createElement('span');
      fill.style.width = `${Math.round((item.points / item.max) * 100)}%`;
      bar.append(fill);

      const detail = document.createElement('p');
      detail.textContent = item.detail;

      row.append(header, bar, detail);
      return row;
    }),
  );

  const softSkillHeading = document.createElement('div');
  softSkillHeading.className = 'skill-detail-section-heading';
  softSkillHeading.textContent = '软技能与活动经历加分';

  elements.skillDetailList.replaceChildren(
    ...explanation.skillDetails.map((detail) => {
      const row = document.createElement('article');
      row.className = 'skill-detail-row';
      row.dataset.evidenceFocus = detail.name;
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.addEventListener('click', () => updateEvidenceTrace(profile, job, detail.name));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          updateEvidenceTrace(profile, job, detail.name);
        }
      });

      const title = document.createElement('div');
      title.className = 'skill-detail-title';
      const name = document.createElement('strong');
      name.textContent = detail.name;
      const score = document.createElement('span');
      score.textContent = detail.score;
      title.append(name, score);

      const fields = document.createElement('div');
      fields.className = 'skill-detail-fields';
      const fieldRows = [
        ['JD要求', detail.jdRequirement],
        ['简历体现', detail.resumeLevel],
        ['证据', detail.resumeEvidence],
        ['置信度', `${detail.confidenceLabel}：${detail.confidenceReason}`],
        ['来源', detail.sourceText],
      ];
      fieldRows.forEach(([labelText, valueText]) => {
        const className =
          labelText === '来源' ? 'source-field' : labelText === '置信度' ? 'confidence-field' : '';
        fields.append(createLabelValue('p', labelText, valueText, className));
      });

      row.append(title, fields);
      return row;
    }),
    softSkillHeading,
    ...explanation.softSkillDetails.map((detail) => {
      const row = document.createElement('article');
      row.className = detail.matched ? 'skill-detail-row soft-match' : 'skill-detail-row soft-gap';

      const title = document.createElement('div');
      title.className = 'skill-detail-title';
      const name = document.createElement('strong');
      name.textContent = detail.name;
      const score = document.createElement('span');
      score.textContent = detail.matched ? '已体现' : '待补充';
      title.append(name, score);

      const fields = document.createElement('div');
      fields.className = 'skill-detail-fields soft-skill-fields';
      [
        ['JD要求', detail.jdRequirement],
        ['匹配结论', detail.matched ? '简历中有对应体现' : '简历中暂未看到对应体现'],
        ['证据', detail.resumeEvidence],
      ].forEach(([labelText, valueText]) => {
        fields.append(createLabelValue('p', labelText, valueText));
      });

      row.append(title, fields);
      return row;
    }),
  );
  const firstFocus = explanation.skillDetails[0]?.name ?? breakdown[0]?.label;
  if (firstFocus) updateEvidenceTrace(profile, job, firstFocus, false);
}

function renderJobs() {
  state.rankings = hasResumeEvidence(state.profile)
    ? rankJobs(state.profile, state.jobs)
    : state.jobs.map((job) => ({
        job,
        score: 0,
        level: '待解析',
        matchedTags: [],
        matchedNiceToHave: [],
        gaps: job.tags ?? [],
        reasons: [],
      }));
  elements.jobCount.textContent = `${state.rankings.length} 个岗位`;
  elements.jobList.replaceChildren(...state.rankings.map(createJobCard));
  renderMatchDashboard();
  elements.adminResult.textContent = state.adminResult;
}

function renderAdminJobs() {
  elements.adminJobCount.textContent = `${state.jobs.length} 个岗位`;
  elements.adminJobList.replaceChildren(...state.jobs.map(createAdminJobItem));
  elements.adminResult.textContent = state.adminResult;
}

function getVisibleHrCandidates() {
  return filterHrCandidatesForReview(state.candidates, state.jobs, state.hrCandidateFilters);
}

function renderCandidates() {
  const visibleCandidates = getVisibleHrCandidates();
  state.selectedCandidateId = resolveHrCandidateSelection(visibleCandidates, state.selectedCandidateId);
  const isFiltered = state.hrCandidateFilters.query || state.hrCandidateFilters.stage !== 'all';
  const queueSummary = buildHrCandidateQueueSummary(visibleCandidates, state.jobs);
  elements.candidateCount.textContent = isFiltered
    ? `显示 ${visibleCandidates.length}/${state.candidates.length} · ${queueSummary}`
    : queueSummary;
  elements.candidateList.replaceChildren(
    ...(visibleCandidates.length
      ? visibleCandidates.map(createCandidateCard)
      : [
          Object.assign(document.createElement('p'), {
            className: 'history-empty candidate-filter-empty',
            textContent: state.candidates.length ? '没有符合当前筛选条件的候选人。' : '暂无候选人提交简历。',
          }),
        ]),
  );
}

function createAccountUserCard(user) {
  const item = document.createElement('article');
  item.className = user.id === state.currentUser?.id ? 'account-user-card current' : 'account-user-card';

  const main = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = user.name;
  const meta = document.createElement('p');
  meta.textContent = `${user.email} · ${new Date(user.createdAt).toLocaleString('zh-CN')}`;
  main.append(name, meta);

  const actions = document.createElement('div');
  actions.className = 'account-user-actions';
  const role = document.createElement('span');
  role.className = `role-pill ${user.role}`;
  role.textContent = getRoleLabel(user.role);
  const deleteButton = document.createElement('button');
  deleteButton.className = 'secondary-button compact-button';
  deleteButton.type = 'button';
  deleteButton.textContent = user.id === state.currentUser?.id ? '当前账号' : '删除';
  deleteButton.disabled = user.id === state.currentUser?.id;
  deleteButton.addEventListener('click', async () => {
    if (deleteButton.disabled || user.id === state.currentUser?.id) return;
    const currentUser = state.currentUser;
    if (!window.confirm(`确定删除账号 ${user.email}？其关联数据也将被删除，此操作不可撤销。`)) return;
    deleteButton.disabled = true;
    deleteButton.textContent = '正在删除…';
    try {
      const payload = await apiRequest(`/api/admin/users?id=${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      if (state.currentUser !== currentUser) return;
      if (payload?.deletedId !== user.id) {
        throw new Error('服务器未确认删除结果，请刷新页面后核实账号状态。');
      }
      state.accountUsers = state.accountUsers.filter((item) => item.id !== user.id);
      state.accountResult = `已删除账号：${user.email}`;
    } catch (error) {
      if (state.currentUser === currentUser) state.accountResult = error.message;
    } finally {
      deleteButton.disabled = false;
      deleteButton.textContent = '删除';
      if (state.currentUser === currentUser) renderAccountUsers();
    }
  });
  actions.append(role, deleteButton);
  item.append(main, actions);
  return item;
}

function renderAccountUsers() {
  elements.accountUserCount.textContent = `${state.accountUsers.length} 个账号`;
  elements.accountResult.textContent = state.accountResult;
  elements.accountUserList.replaceChildren(
    ...(state.accountUsers.length
      ? state.accountUsers.map(createAccountUserCard)
      : [Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '暂无账号。' })]),
  );
}

function createMatchItem(match) {
  const item = document.createElement('article');
  item.className = 'admin-match-item';
  const title = document.createElement('strong');
  title.textContent = `${match.title} · ${match.score}分`;
  const meta = document.createElement('p');
  meta.textContent = `地点：${match.city}；匹配能力：${match.matchedTags.join('、') || '暂无明显匹配'}`;
  item.append(title, meta);
  if (match.reason) {
    const reason = document.createElement('p');
    reason.className = 'cross-role-reason';
    reason.textContent = match.reason;
    item.append(reason);
  }
  return item;
}

function renderTeamComplement(candidate) {
  if (!hasResumeEvidence(candidate.profile)) {
    elements.teamComplementTitle.textContent = '待上传简历';
    elements.teamComplementList.replaceChildren(
      Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '暂无候选人能力证据。' }),
    );
    return;
  }

  const complement = buildTeamComplement(candidate);
  elements.teamComplementTitle.textContent = `${complement.score} 分互补度`;
  elements.teamComplementList.replaceChildren(
    ...complement.teamGaps.map((gap) => {
      const item = document.createElement('div');
      item.className = complement.matchedGaps.includes(gap) ? 'team-gap matched' : 'team-gap';
      item.textContent = gap;
      return item;
    }),
  );
}

function renderInterviewQuestions(candidate, insight) {
  if (!hasResumeEvidence(candidate.profile)) {
    elements.interviewQuestionList.replaceChildren(
      Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '上传简历后再生成面试问题。' }),
    );
    return;
  }

  const bestMatch = insight.submittedJobs[0] ?? insight.suggestedJobs[0];
  const bestJob = bestMatch ? state.jobs.find((job) => job.id === bestMatch.id) : state.jobs[0];
  if (!bestJob) {
    elements.interviewQuestionList.replaceChildren(
      Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '暂无岗位，暂不能生成定向面试问题。' }),
    );
    return;
  }
  const questions = buildInterviewQuestions(candidate, bestJob);

  elements.interviewQuestionList.replaceChildren(
    ...questions.map((question) => {
      const item = document.createElement('article');
      item.className = 'interview-question-item';
      const focus = document.createElement('strong');
      focus.textContent = question.focus;
      const text = document.createElement('p');
      text.textContent = question.question;
      const reason = document.createElement('span');
      reason.textContent = question.reason;
      item.append(focus, text, reason);
      return item;
    }),
  );
}

function renderSnippetPrompt(selectedJob) {
  if (!selectedJob) {
    state.generatedSnippet = null;
    elements.generateSnippet.disabled = true;
    elements.tailoredSnippet.textContent = '暂无岗位，选择或添加 JD 后再生成简历片段。';
    return;
  }
  if (!state.hasParsedResume) {
    state.generatedSnippet = null;
    elements.generateSnippet.disabled = true;
    elements.tailoredSnippet.textContent = '上传并解析简历后，可以基于当前岗位生成一段可放入简历的项目表达。';
    return;
  }

  elements.generateSnippet.disabled = false;
  const generated = state.generatedSnippet;
  if (generated && generated.user === state.currentUser && generated.profile === state.profile && generated.job === selectedJob) {
    elements.tailoredSnippet.textContent = generated.text;
    return;
  }
  state.generatedSnippet = null;
  elements.tailoredSnippet.textContent = `已选择「${selectedJob.title}」。点击生成后，会基于解析出的经历改写简历片段。`;
}

function renderAdminInsight() {
  const visibleCandidates = getVisibleHrCandidates();
  const candidate = visibleCandidates.find((item) => item.id === state.selectedCandidateId) ?? visibleCandidates[0];
  elements.adminCandidatePanel.hidden = !candidate;
  if (!candidate) return;
  state.selectedCandidateId = candidate.id;
  candidate.profile = repairProfileFromRawText(candidate.profile, candidate.rawText);
  const insight = buildAdminCandidateInsight(candidate, state.jobs);
  const summary = buildResumeSummary(candidate.profile, getCandidateSubmittedJobTitles(candidate));

  elements.adminCandidateName.textContent = `${candidate.name} · ${formatSafeResumeMeta(summary.metaText, `${candidate.profile.gender ?? '未填写'} · 简历已解析`)}`;
  elements.adminCandidateStatus.textContent = candidate.matchSummary;
  renderFitHighlights(elements.adminCandidateHighlights, buildCandidateFitHighlights(candidate, state.jobs));
  renderAdminResume(candidate);
  renderAdminMatchReview(candidate, insight);
  renderTeamComplement(candidate);
  renderInterviewQuestions(candidate, insight);
  elements.submittedJobList.replaceChildren(
    ...(insight.submittedJobs.length
      ? insight.submittedJobs.map(createMatchItem)
      : [Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '暂无已投岗位。' })]),
  );
  elements.screeningRecommendation.textContent = hasResumeEvidence(candidate.profile)
    ? insight.screeningRecommendation
    : '候选人尚未上传简历，暂不能进行初筛判断。';
  elements.routingRecommendation.textContent = hasResumeEvidence(candidate.profile)
    ? insight.routingRecommendation
    : '上传简历后再生成转推荐建议。';
  elements.suggestedJobList.replaceChildren(
    ...(hasResumeEvidence(candidate.profile) && insight.suggestedJobs.length
      ? insight.suggestedJobs.map(createMatchItem)
      : [Object.assign(document.createElement('p'), { className: 'history-empty', textContent: '暂无更合适的转推荐岗位。' })]),
  );
}

function renderAnalysis() {
  const selectedJob = state.jobs.find((job) => job.id === state.selectedJobId) ?? state.jobs[0];
  state.selectedJobId = selectedJob?.id ?? '';
  if (!selectedJob) {
    elements.selectedJobTitle.textContent = '暂无岗位';
    elements.selectedJobMeta.textContent = '请刷新列表或添加自定义 JD。';
    elements.scoreValue.textContent = '--';
    elements.scoreRing.style.setProperty('--score', 0);
    elements.applicationAction.replaceChildren();
    elements.priorityActionPanel.replaceChildren();
    clearHighlights(elements.resumeDocument);
    clearHighlights(elements.jobList);
    for (const key of ['compositeList', 'requirementLedger', 'scoreBreakdown', 'confidencePanel', 'confidenceChain', 'skillDetailList', 'rewriteList']) {
      elements[key].replaceChildren();
    }
    elements.scoreFormula.textContent = '暂无岗位可评分。';
    elements.evidenceJd.textContent = '暂无岗位描述。';
    elements.evidenceResume.textContent = '暂无匹配证据。';
    elements.screeningSignal.textContent = '选择岗位后生成建议';
    renderSnippetPrompt(selectedJob);
    return;
  }
  if (!hasResumeEvidence(state.profile)) {
    elements.selectedJobTitle.textContent = `${selectedJob.title} · ${selectedJob.company}`;
    elements.selectedJobMeta.textContent = `${selectedJob.city} · ${selectedJob.salary}`;
    elements.scoreValue.textContent = '--';
    elements.scoreRing.style.setProperty('--score', 0);
    renderApplicationAction(selectedJob);
    renderPriorityActionPanel(selectedJob, { score: 0 }, {});
    clearHighlights(elements.resumeDocument);
    clearHighlights(elements.jobList);
    elements.compositeList.replaceChildren(
      Object.assign(document.createElement('p'), { textContent: '上传并成功解析简历后，会展示该岗位的复合能力匹配。' }),
    );
    elements.scoreFormula.textContent = '等待简历解析完成后生成评分。';
    elements.requirementLedger.replaceChildren();
    elements.scoreBreakdown.replaceChildren();
    elements.confidencePanel.replaceChildren(
      Object.assign(document.createElement('p'), { textContent: '暂无可计算的证据链。' }),
    );
    elements.confidenceChain.replaceChildren();
    elements.evidenceJd.textContent = selectedJob.description;
    elements.evidenceResume.textContent = '尚未上传可识别简历。';
    elements.skillDetailList.replaceChildren();
    elements.screeningSignal.textContent = '上传可识别简历后生成建议';
    elements.rewriteList.replaceChildren(
      Object.assign(document.createElement('p'), {
        className: 'history-empty',
        textContent: '当前没有足够的简历经历，暂不生成改写建议。',
      }),
    );
    renderSnippetPrompt(selectedJob);
    return;
  }

  const analysis = analyzeJobFit(state.profile, selectedJob);
  const advice = buildResumeAdvice(state.profile, selectedJob);

  elements.selectedJobTitle.textContent = `${selectedJob.title} · ${selectedJob.company}`;
  elements.selectedJobMeta.textContent = `${selectedJob.city} · ${selectedJob.salary}`;
  elements.scoreValue.textContent = analysis.score;
  elements.scoreRing.style.setProperty('--score', analysis.score);
  renderApplicationAction(selectedJob);
  renderPriorityActionPanel(selectedJob, analysis, advice);
  clearHighlights(elements.resumeDocument);
  clearHighlights(elements.jobList);
  elements.scoreRing.classList.remove('score-bump');
  void elements.scoreRing.offsetWidth;
  elements.scoreRing.classList.add('score-bump');
  renderCompositeCapabilities(state.profile, selectedJob);
  renderScoreBreakdown(state.profile, selectedJob);

  elements.screeningSignal.textContent = advice.screeningSignal;
  elements.rewriteList.replaceChildren(
    ...advice.rewrites.map((rewrite) => {
      const item = document.createElement('div');
      item.className = 'rewrite-item';

      const before = document.createElement('p');
      before.className = 'before';
      before.textContent = `原表达：${rewrite.before}`;
      const after = document.createElement('p');
      after.className = 'after';
      after.textContent = `优化后：${rewrite.after}`;
      item.append(before, after);
      return item;
    }),
  );
  renderSnippetPrompt(selectedJob);
}

async function refreshJobs() {
  const user = state.currentUser;
  const payload = await apiRequest('/api/jobs');
  if (state.currentUser !== user) return;
  if (!Array.isArray(payload?.jobs) || payload.jobs.some((job) =>
    typeof job?.id !== 'string' || !job.id.trim()
  ) || new Set(payload.jobs.map((job) => job.id)).size !== payload.jobs.length) {
    throw new Error('服务器未返回有效岗位列表，请稍后重试。');
  }
  const apiJobs = payload.jobs.map(enrichJob);
  state.jobs = state.customJob
    ? [state.customJob, ...apiJobs.filter((job) => job.id !== state.customJob.id)]
    : apiJobs;
  if (!state.jobs.some((job) => job.id === state.selectedJobId)) {
    state.selectedJobId = state.jobs[0]?.id ?? '';
  }
}

async function refreshStudentHistory() {
  const user = state.currentUser;
  if (user?.role !== 'student') return;
  const history = await apiRequest('/api/resumes');
  if (state.currentUser !== user) return;
  const validId = (id) => typeof id === 'string' && Boolean(id.trim());
  if (!Array.isArray(history?.resumes) || !Array.isArray(history?.matchRuns) ||
    history.resumes.some((resume) =>
      !validId(resume?.id) || !resume.profile || typeof resume.profile !== 'object' ||
      Array.isArray(resume.profile) || typeof (resume.rawText ?? resume.profile.rawResume ?? '') !== 'string'
    ) || history.matchRuns.some((run) =>
      !validId(run?.id) || !validId(run.resumeId) || !Array.isArray(run.scores) ||
      run.scores.some((score) => !validId(score?.jobId) || !Number.isFinite(score.score) || score.score < 0 || score.score > 100)
    )) {
    throw new Error('服务器未返回有效简历历史记录，请稍后重试。');
  }
  state.history = history;
  const latestResume = state.history.resumes?.[0];
  const latestProfile = latestResume?.profile;
  if (latestProfile?.name) {
    const rawText = latestResume.rawText ?? latestProfile.rawResume ?? '';
    state.profile = repairProfileFromRawText(latestProfile, rawText);
    state.resumeText = rawText;
    state.resumeFileName = latestResume.fileName ?? '';
    state.hasParsedResume = Boolean(state.resumeText.trim());
    state.parseStatus = hasResumeEvidence(state.profile)
      ? buildResumeParseStatus(latestResume, state.profile, { loadedFromHistory: true })
      : '最近一次解析质量不足，建议重新上传更清晰的 PDF，或配置 OCR 后再次解析。';
  } else if (!state.hasParsedResume) {
    state.profile = createEmptyProfile(state.currentUser?.name ?? '求职者');
    state.resumeText = '';
    state.resumeFileName = '';
  }
}

async function refreshStudentApplications() {
  const user = state.currentUser;
  if (user?.role !== 'student') return;
  const payload = await apiRequest('/api/applications');
  if (state.currentUser !== user) return;
  if (!Array.isArray(payload.applications) || payload.applications.some((application) =>
    typeof application?.id !== 'string' || !application.id.trim() ||
    typeof application.jobId !== 'string' || !application.jobId.trim() ||
    application.status !== 'submitted'
  )) {
    throw new Error('服务器未返回有效投递列表，请稍后重试。');
  }
  state.applications = payload.applications;
}

function mapUploadedCandidate(candidate) {
  const submittedJobIds = candidate.submittedJobIds ?? [];
  const rawText = candidate.rawText ?? candidate.profile?.rawResume ?? '';
  const baseProfile = candidate.profile?.name ? candidate.profile : createEmptyProfile(candidate.name);
  const profile = repairProfileFromRawText(baseProfile, rawText);
  const summary = buildResumeSummary(profile, []);
  const metaParts = formatSafeResumeMeta(summary.metaText, '已上传简历').split(' · ');
  const mappedCandidate = {
    id: candidate.id,
    name: selectCandidateDisplayName(profile, candidate.name),
    school: hasResumeEvidence(profile) ? metaParts.find((part) => /大学|学院|学校/.test(part)) ?? '已上传简历' : '未上传简历',
    major: metaParts.find((part) => !/男|女|大学|学院|学校|简历/.test(part)) ?? candidate.fileName ?? '候选人简历',
    submittedJobIds,
    profile,
    rawText,
    fileName: candidate.fileName ?? '',
    resumeDownloadUrl: candidate.resumeDownloadUrl ?? '',
    textSource: candidate.textSource ?? 'pdf-text',
    extractionWarning: candidate.extractionWarning ?? '',
  };
  return mappedCandidate;
}

function refreshHrCandidateMatches(candidates) {
  const summarized = candidates.map((candidate) => ({ ...candidate, matchSummary: buildCandidateMatchSummary(candidate, state.jobs) }));
  state.candidates = sortHrCandidatesForReview(summarized, state.jobs);
  state.selectedCandidateId = resolveHrCandidateSelection(state.candidates, state.selectedCandidateId);
}

async function refreshHrCandidates() {
  const user = state.currentUser;
  if (user?.role !== 'hr') return;
  const payload = await apiRequest('/api/hr/candidates');
  if (state.currentUser !== user) return;
  if (!Array.isArray(payload?.uploadedCandidates) || payload.uploadedCandidates.some((candidate) =>
    typeof candidate?.id !== 'string' || !candidate.id.trim()
  )) {
    throw new Error('服务器未返回有效候选人列表，请稍后重试。');
  }
  const uploaded = payload.uploadedCandidates.map(mapUploadedCandidate);
  refreshHrCandidateMatches(uploaded);
}

async function refreshAccountUsers() {
  const user = state.currentUser;
  if (user?.role !== 'admin') return;
  const payload = await apiRequest('/api/admin/users');
  if (state.currentUser !== user) return;
  if (!Array.isArray(payload?.users) || payload.users.some((account) =>
    typeof account?.id !== 'string' || !account.id.trim()
  )) {
    throw new Error('服务器未返回有效账号列表，请稍后重试。');
  }
  state.accountUsers = payload.users;
}

async function refreshRoleData() {
  const user = state.currentUser;
  const actions = refreshActionsForRole(user?.role);
  try {
    if (actions.includes('jobs') && state.currentUser === user) await refreshJobs();
    if (actions.includes('history') && state.currentUser === user) await refreshStudentHistory();
    if (actions.includes('applications') && state.currentUser === user) await refreshStudentApplications();
    if (actions.includes('candidates') && state.currentUser === user) await refreshHrCandidates();
    if (actions.includes('accounts') && state.currentUser === user) await refreshAccountUsers();
  } catch (error) {
    if (state.currentUser === user) throw error;
  }
}

function render() {
  renderProfile();
  if (state.mode === 'student') {
    renderJobs();
    renderAnalysis();
  }
  if (state.mode === 'admin') {
    renderAdminJobs();
    renderCandidates();
    renderAdminInsight();
  }
  if (state.mode === 'account-admin') {
    renderAccountUsers();
  }
}

async function enterApp(user) {
  setAuthenticatedUser(user);
  await refreshRoleData();
  if (state.currentUser !== user) return;
  render();
  elements.loginScreen.hidden = true;
  elements.appShell.hidden = false;
}

async function bootstrapSession() {
  try {
    const payload = await apiRequest('/api/session');
    await enterApp(payload.user);
  } catch {
    renderResumePlaceholder();
    showLogin();
  }
}

elements.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await withPendingForm(elements.loginForm, async () => {
    elements.loginError.textContent = '';
    try {
      const payload = await apiRequest('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          email: elements.loginEmail.value,
          password: elements.loginPassword.value,
        }),
      });
      await enterApp(payload.user);
    } catch (error) {
      showLogin(error.message);
    }
  });
});

elements.openRegisterModal.addEventListener('click', () => {
  elements.registerError.textContent = '';
  elements.registerForm.reset();
  if (typeof elements.registerDialog.showModal === 'function') {
    elements.registerDialog.showModal();
    return;
  }
  elements.registerDialog.setAttribute('open', '');
});

elements.closeRegisterModal.addEventListener('click', () => {
  elements.registerDialog.close();
});

elements.registerDialog.addEventListener('click', (event) => {
  if (event.target === elements.registerDialog) {
    elements.registerDialog.close();
  }
});

elements.registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await withPendingForm(elements.registerForm, async () => {
    elements.registerError.textContent = '';
    if (elements.registerPassword.value !== elements.registerConfirmPassword.value) {
      elements.registerError.textContent = '两次密码输入不一致。';
      return;
    }

    const email = elements.registerEmail.value.trim().toLowerCase();
    let payload;
    try {
      payload = await apiRequest('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          name: elements.registerName.value,
          email,
          password: elements.registerPassword.value,
          confirmPassword: elements.registerConfirmPassword.value,
        }),
      });
    } catch (error) {
      elements.registerError.textContent = error.message;
      return;
    }
    if (typeof payload?.user?.id !== 'string' || !payload.user.id.trim() || payload.user.role !== 'student' ||
        payload.user.email !== email) {
      elements.registerError.textContent = '服务器未确认注册结果，请先尝试登录核实，避免重复注册。';
      return;
    }
    elements.loginEmail.value = payload.user.email;
    elements.registerPassword.value = '';
    elements.registerConfirmPassword.value = '';
    elements.registerDialog.close();
    try {
      await enterApp(payload.user);
    } catch (error) {
      showLogin(`注册成功，但工作台未能加载，请登录重试：${error.message}`);
    }
  });
});

elements.logoutButton.addEventListener('click', async () => {
  if (elements.logoutButton.disabled) return;
  elements.logoutButton.disabled = true;
  elements.logoutButton.textContent = '正在退出…';
  elements.sessionStatus.textContent = '';
  try {
    await apiRequest('/api/logout', { method: 'POST', body: JSON.stringify({}) });
    showLogin();
  } catch (error) {
    elements.sessionStatus.textContent = `退出失败：${error.message} 请重试退出登录。`;
  } finally {
    elements.logoutButton.disabled = false;
    elements.logoutButton.textContent = '退出登录';
  }
});

elements.refreshJobsButton.addEventListener('click', async () => {
  const user = state.currentUser;
  if (user?.role !== 'student' || elements.refreshJobsButton.disabled) return;
  elements.refreshJobsButton.disabled = true;
  elements.refreshJobsButton.textContent = '正在刷新…';
  elements.jobRefreshStatus.textContent = '正在获取最新岗位列表…';
  try {
    await refreshJobs();
    if (state.currentUser !== user) return;
    renderJobs();
    renderAnalysis();
    elements.jobRefreshStatus.textContent = '岗位列表已更新。';
  } catch (error) {
    if (state.currentUser === user) {
      elements.jobRefreshStatus.textContent = `岗位刷新失败：${error.message}`;
    }
  } finally {
    if (state.currentUser === user) {
      elements.refreshJobsButton.disabled = false;
      elements.refreshJobsButton.textContent = '刷新岗位';
    }
  }
});

elements.customJdForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const title = elements.customJdJobTitle.value.trim();
  const city = elements.customJdCity.value.trim();
  const description = elements.customJdDescription.value.trim();
  if (title.length < 2) {
    state.customJdStatus = '请填写至少 2 个字符的岗位名称。';
    elements.customJdStatus.textContent = state.customJdStatus;
    return;
  }
  if (description.length < 40) {
    state.customJdStatus = 'JD 过短：请至少粘贴 40 个字符，并尽量包含职责、必备要求和优先条件。';
    elements.customJdStatus.textContent = state.customJdStatus;
    return;
  }

  const parsedJob = analyzeJobDescription({ title, city, description, company: '自定义 JD' });
  if ((parsedJob.hardSkillRequirements ?? []).length === 0) {
    state.customJdStatus = '没有识别到明确技能要求。请补充具体工具、技术或岗位能力后重试。';
    elements.customJdStatus.textContent = state.customJdStatus;
    return;
  }
  state.customJob = { ...parsedJob, id: `custom-${parsedJob.id}`, source: 'custom' };
  state.jobs = [state.customJob, ...state.jobs.filter((job) => job.source !== 'custom')];
  state.selectedJobId = state.customJob.id;
  state.customJdStatus = `已识别 ${(state.customJob.hardSkillRequirements ?? []).length} 项技能要求；必备与优先条件会分别展示。`;
  elements.customJdStatus.textContent = state.customJdStatus;
  renderJobs();
  renderAnalysis();
  elements.selectedJobTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

elements.hrCandidateSearch.addEventListener('input', () => {
  state.hrCandidateFilters.query = elements.hrCandidateSearch.value;
  renderCandidates();
  renderAdminInsight();
});

elements.hrCandidateStage.addEventListener('change', () => {
  state.hrCandidateFilters.stage = elements.hrCandidateStage.value;
  renderCandidates();
  renderAdminInsight();
});

elements.generateSnippet.addEventListener('click', () => {
  if (!state.hasParsedResume) {
    elements.tailoredSnippet.textContent = '请先上传并解析简历，再生成定制片段。';
    return;
  }
  const selectedJob = state.jobs.find((job) => job.id === state.selectedJobId) ?? state.jobs[0];
  if (!selectedJob) {
    renderSnippetPrompt(selectedJob);
    return;
  }
  const text = buildTailoredResumeSnippet(state.profile, selectedJob);
  state.generatedSnippet = { user: state.currentUser, profile: state.profile, job: selectedJob, text };
  elements.tailoredSnippet.textContent = text;
  elements.tailoredSnippet.classList.add('pulse');
  window.setTimeout(() => elements.tailoredSnippet.classList.remove('pulse'), 500);
});

elements.openAdminModal.addEventListener('click', () => {
  if (typeof elements.adminDialog.showModal === 'function') {
    elements.adminDialog.showModal();
    return;
  }
  elements.adminDialog.setAttribute('open', '');
});

elements.closeAdminModal.addEventListener('click', () => {
  elements.adminDialog.close();
});

elements.adminDialog.addEventListener('click', (event) => {
  if (event.target === elements.adminDialog) {
    elements.adminDialog.close();
  }
});

async function applyParsedResume(payload, user = state.currentUser) {
  if (state.currentUser !== user) return;
  const resume = payload?.resume;
  const run = payload?.run;
  const rawText = resume?.rawText ?? resume?.profile?.rawResume ?? '';
  if (
    typeof resume?.id !== 'string' || !resume.id.trim() ||
    !resume.profile || typeof resume.profile !== 'object' || Array.isArray(resume.profile) ||
    typeof rawText !== 'string' || !rawText.trim() ||
    typeof run?.id !== 'string' || !run.id.trim() ||
    !Array.isArray(run.scores) || run.scores.some((score) =>
      typeof score?.job?.id !== 'string' || !score.job.id.trim() ||
      !Number.isFinite(score.score) || score.score < 0 || score.score > 100
    )
  ) {
    throw new Error('服务器未确认简历解析和匹配结果，请刷新页面核实历史记录后再提交。');
  }
  const profile = repairProfileFromRawText(payload.resume.profile, rawText);
  const parseStatus = buildResumeParseStatus(resume, profile);
  const matchRun = {
    id: run.id,
    resumeId: resume.id,
    fileName: resume.fileName,
    createdAt: run.createdAt,
    scores: run.scores.map((score) => ({
      ...score,
      title: score.job?.title ?? score.title,
    })),
  };
  state.profile = profile;
  state.resumeText = rawText;
  state.resumeFileName = resume.fileName ?? '';
  state.hasParsedResume = true;
  state.parseStatus = parseStatus;
  state.history = {
    ...state.history,
    resumes: [resume, ...(state.history.resumes ?? []).filter((item) => item.id !== resume.id)],
    matchRuns: [matchRun, ...(state.history.matchRuns ?? []).filter((item) => item.id !== run.id)],
  };
  try {
    await refreshStudentHistory();
  } catch (error) {
    if (state.currentUser !== user) return;
    state.parseStatus += ' 历史记录刷新失败，请刷新页面核实；当前解析结果已保留。';
  }
  if (state.currentUser === user) render();
}

async function submitResumeText(body) {
  const user = state.currentUser;
  state.parseStatus = '正在解析简历...';
  renderProfile();
  const payload = await apiRequest('/api/resumes', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (state.currentUser === user) await applyParsedResume(payload, user);
}

function setResumePending(pending) {
  elements.resumeUploadForm.setAttribute('aria-busy', String(pending));
  elements.resumeSubmitButton.disabled = pending;
  elements.resumePickerButton.disabled = pending;
  elements.sampleResumeButton.disabled = pending;
}

elements.resumePickerButton.addEventListener('click', () => {
  elements.resumeFile.click();
});

elements.resumeFile.addEventListener('change', () => {
  const file = elements.resumeFile.files?.[0];
  elements.selectedFileName.textContent = file?.name ?? '未选择文件';
});

elements.sampleResumeButton.addEventListener('click', async () => {
  if (elements.sampleResumeButton.disabled) return;
  const user = state.currentUser;
  setResumePending(true);
  try {
    await submitResumeText({
      fileName: 'offermate-example-resume.txt',
      rawText: SAMPLE_RESUME_TEXT,
    });
  } catch (error) {
    if (state.currentUser === user) {
      state.parseStatus = error.message;
      renderProfile();
    }
  } finally {
    if (state.currentUser === user) setResumePending(false);
  }
});

elements.resumeUploadForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (elements.resumeSubmitButton.disabled) return;
  const file = elements.resumeFile.files?.[0];
  if (!file) {
    state.parseStatus = '请先选择一份文本型 PDF 简历，或点击“使用示例简历”体验完整流程。';
    renderProfile();
    return;
  }

  try {
    validateResumeUpload(file);
  } catch (error) {
    state.parseStatus = error.message;
    renderProfile();
    return;
  }

  const form = new FormData();
  form.append('resume', file);
  state.parseStatus = '正在上传并解析 PDF...';
  renderProfile();
  const user = state.currentUser;
  setResumePending(true);

  try {
    const payload = await apiRequest('/api/resumes', { method: 'POST', body: form });
    if (state.currentUser === user) await applyParsedResume(payload, user);
  } catch (error) {
    if (state.currentUser === user) {
      state.parseStatus = error.message;
      renderProfile();
    }
  } finally {
    if (state.currentUser === user) setResumePending(false);
  }
});

elements.adminForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = state.currentUser;
  await withPendingForm(elements.adminForm, async () => {
    try {
      const payload = await apiRequest('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          title: elements.adminTitle.value,
          city: elements.adminCity.value,
          description: elements.adminDescription.value,
        }),
      });
      if (state.currentUser !== user) return;
      if (typeof payload?.job?.id !== 'string' || !payload.job.id.trim()) {
        throw new Error('服务器未确认岗位创建，请刷新岗位列表核实后再提交。');
      }
      const newJob = enrichJob(payload.job);
      state.jobs = [newJob, ...state.jobs.filter((job) => job.id !== newJob.id)];
      refreshHrCandidateMatches(state.candidates);
      state.adminResult = `已添加「${newJob.title}」，抽取能力：${newJob.tags.join('、')}；薪资：${newJob.salary}。`;
      render();
      elements.adminDialog.close();
    } catch (error) {
      if (state.currentUser !== user) return;
      state.adminResult = error.message;
      renderAdminJobs();
    }
  });
});

elements.accountUserForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const currentUser = state.currentUser;
  await withPendingForm(elements.accountUserForm, async () => {
    try {
      const email = elements.accountEmail.value.trim().toLowerCase();
      const role = elements.accountRole.value;
      const payload = await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: elements.accountName.value,
          email,
          role,
          password: elements.accountPassword.value,
        }),
      });
      if (state.currentUser !== currentUser) return;
      if (typeof payload?.user?.id !== 'string' || !payload.user.id.trim() ||
          payload.user.email !== email || payload.user.role !== role) {
        throw new Error('服务器未确认所请求的账号，请刷新账号列表核实后再提交。');
      }
      state.accountResult = `已创建账号：${payload.user.email}（${getRoleLabel(payload.user.role)}）`;
      state.accountUsers = [payload.user, ...state.accountUsers.filter((user) => user.id !== payload.user.id)];
      elements.accountPassword.value = '';
      renderAccountUsers();
    } catch (error) {
      if (state.currentUser !== currentUser) return;
      state.accountResult = error.message;
      renderAccountUsers();
    }
  });
});

renderResumePlaceholder();
bootstrapSession();
