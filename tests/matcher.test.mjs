import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  COMPANY,
  SAMPLE_RESUME_TEXT,
  STUDENT_PROFILE,
  JOBS,
  CANDIDATES,
  analyzeJobFit,
  analyzeJobDescription,
  buildAdminCandidateInsight,
  buildCandidateFitHighlights,
  buildCandidateMatchSummary,
  buildCompositeCapabilityDetails,
  buildCrossRoleRecommendations,
  buildEvidenceTrace,
  buildEvidenceConfidenceSummary,
  buildHrCandidateQueueSummary,
  buildInterviewQuestions,
  buildMatchHeatmap,
  buildPotentialAnalysis,
  buildRequirementLedger,
  buildScoreExplanation,
  buildResumeAdvice,
  buildResumeSummary,
  buildSoftSkillMatchDetails,
  buildStudentWorkflowSummary,
  buildTeamComplement,
  buildTailoredResumeSnippet,
  getSkillMatchDetails,
  getScoreBreakdown,
  findJobById,
  filterHrCandidatesForReview,
  parseJobDescription,
  parseResumeText,
  resolveHrCandidateSelection,
  sortHrCandidatesForReview,
} from '../src/matcher.js';
import { buildJobDetailUrl } from '../src/job-navigation.js';
import { fetchJobDetails } from '../src/job-api.js';
import { refreshActionsForRole } from '../src/refresh-plan.js';

test('ranks a data analyst internship as the strongest fit', () => {
  const scoredJobs = JOBS.map((job) => analyzeJobFit(STUDENT_PROFILE, job))
    .sort((a, b) => b.score - a.score);

  assert.equal(scoredJobs[0].job.id, 'data-analyst-intern');
  assert.ok(scoredJobs[0].score >= 80);
  assert.equal(scoredJobs[0].level, '优先投递');
});

test('produces resume advice with missing keywords and rewrite suggestions', () => {
  const targetJob = JOBS.find((job) => job.id === 'product-ops-intern');
  const advice = buildResumeAdvice(STUDENT_PROFILE, targetJob);

  assert.ok(advice.coveredKeywords.includes('SQL'));
  assert.ok(advice.missingKeywords.includes('用户分层'));
  assert.ok(advice.rewrites.every((item) => STUDENT_PROFILE.experiences.some((source) => item.after.includes(source))));
  assert.ok(advice.nextActions.length >= 3);
});

test('resume advice does not fabricate data-analysis templates for HR resumes', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const profile = parseResumeText(`专业赛事
教育经历2023.9-至今哈尔滨华德学院人力资源管理本科主修人力资源管理、组织行为学、劳动法、招聘与选拔等核心课程，系统掌握了人力资源管理
通财务有限公司人事实习生半职责范围:协助人力资源部门完成日常人事管理工作，包括员工档案整理、考勤统计及入职离职手续办理；参与公司招聘流程，负责简历初步筛选及面试邀约协调；独立完成10份员工档案电子化归档工作`);
  const advice = buildResumeAdvice(profile, targetJob);
  const rewrittenText = advice.rewrites.map((item) => item.after).join(' ');

  assert.ok(rewrittenText.includes('人事') || rewrittenText.includes('招聘') || rewrittenText.includes('档案'));
  assert.ok(!rewrittenText.includes('SQL'));
  assert.ok(!rewrittenText.includes('Python'));
  assert.ok(!rewrittenText.includes('10万+'));
  assert.ok(!rewrittenText.includes('校园 App'));
});

test('resume advice and tailored snippets only reuse facts present in the resume', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const profile = parseResumeText(`张真
求职意向：数据分析实习
核心技能：SQL
项目经历
- 使用 SQL 分析 300 条订单，整理周度销售趋势并向课程小组汇报。`);
  const advice = buildResumeAdvice(profile, targetJob);
  const groundedClaims = [
    ...advice.rewrites.map((item) => item.after),
    buildTailoredResumeSnippet(profile, targetJob),
  ].join(' ');

  assert.match(groundedClaims, /SQL/);
  assert.match(groundedClaims, /300 条订单/);
  assert.doesNotMatch(groundedClaims, /10万|校园 App|80 份|Tableau|Python/);
  assert.ok(!advice.nextActions.some((item) => /补充 SQL/.test(item)));
});

test('recognizes adjacent product operations evidence without inflating the score from overlapping aliases', () => {
  const targetJob = JOBS.find((job) => job.id === 'product-ops-intern');
  const analysis = analyzeJobFit(STUDENT_PROFILE, targetJob);

  // 转化漏斗 mentions count once each. The actual project descriptions also
  // substantiate 问卷调研 (问卷) and 活动复盘 (复盘新人优惠券活动、活动数据复盘).
  assert.equal(analysis.score, 75);
  assert.equal(analysis.level, '可投递');
  assert.ok(analysis.matchedTags.includes('问卷调研'));
  assert.equal(STUDENT_PROFILE.skillEvidence['转化漏斗'].count, 2);
  assert.deepEqual(STUDENT_PROFILE.skillEvidence['问卷调研'].sources, ['技能区', '项目/经历']);
  assert.deepEqual(STUDENT_PROFILE.skillEvidence['活动复盘'].sources, ['项目/经历']);
  const review = getSkillMatchDetails(STUDENT_PROFILE, targetJob).find((item) => item.name === '活动复盘');
  assert.doesNotMatch(review.confidenceReason, /核心技能/);
});

test('parses the realistic sample resume into a student profile', () => {
  const profile = parseResumeText(SAMPLE_RESUME_TEXT);

  assert.equal(profile.name, '大卫德');
  assert.equal(profile.gender, '男');
  assert.ok(profile.headline.includes('慕尼黑工业大学'));
  assert.ok(profile.skills.includes('SQL'));
  assert.ok(profile.skills.includes('Tableau'));
  assert.ok(profile.languages.includes('英语 CET-6'));
  assert.ok(profile.softSkills.includes('跨部门沟通'));
  assert.ok(profile.cityPreferences.includes('上海'));
  assert.ok(profile.experiences.some((item) => item.includes('10万+ 用户行为数据')));
  assert.ok(profile.skillEvidence.SQL.count >= 2);
});

test('recognizes AI and frontend engineering aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林一
学校：上海交通大学 软件工程 本科
求职意向：AI 应用开发实习
技能：JS、React.js、TypeScript、Node、LLM、RAG、Prompt Engineering
项目经历：使用 React.js 和 TypeScript 搭建简历匹配前端，用 LangChain 接入大语言模型并完成 RAG 检索问答。`);
  const job = analyzeJobDescription({
    title: 'AI 应用开发实习生',
    city: '上海',
    description: '负责 AI 求职智能体前端和模型应用开发，要求 JavaScript、React、TypeScript、Node.js、LLM、RAG 和 LangChain 经验。',
  });

  assert.ok(profile.skills.includes('JavaScript'));
  assert.ok(profile.skills.includes('React'));
  assert.ok(profile.skills.includes('TypeScript'));
  assert.ok(profile.skills.includes('Node.js'));
  assert.ok(profile.skills.includes('大语言模型'));
  assert.ok(profile.skills.includes('RAG'));
  assert.ok(job.tags.includes('JavaScript'));
  assert.ok(job.tags.includes('React'));
  assert.ok(job.tags.includes('LangChain'));
});

test('recognizes modern frontend and AI platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：周宁
学校：同济大学 软件工程 本科
求职意向：AI 产品工程实习
技能：Next.js、Vue3、Tailwind CSS、OpenAI API、Vercel
项目经历：使用 Next.js 和 Tailwind CSS 搭建 AI 求职产品前端，通过 OpenAI API 接入简历解析与问答能力，并部署到 Vercel。`);
  const job = analyzeJobDescription({
    title: 'AI 产品工程实习生',
    city: '上海',
    description: '负责使用 Next.js、Vue、TailwindCSS 和 OpenAI API 开发 AI 求职产品前端，并完成 Vercel 部署。',
  });

  assert.ok(profile.skills.includes('Next.js'));
  assert.ok(profile.skills.includes('Vue'));
  assert.ok(profile.skills.includes('Tailwind CSS'));
  assert.ok(profile.skills.includes('OpenAI API'));
  assert.ok(profile.skills.includes('Vercel'));
  assert.ok(job.tags.includes('Next.js'));
  assert.ok(job.tags.includes('Vue'));
  assert.ok(job.tags.includes('Tailwind CSS'));
  assert.ok(job.tags.includes('OpenAI API'));
  assert.ok(job.tags.includes('Vercel'));
});

test('recognizes analytics platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：陈旻
学校：复旦大学 统计学 本科
求职意向：商业分析实习
技能：Looker Studio、Metabase、GA4、SQL
项目经历：使用 Google Analytics 4 分析渠道转化，并用 Looker Studio 和 Metabase 搭建周报看板。`);
  const job = analyzeJobDescription({
    title: '商业分析实习生',
    city: '上海',
    description: '负责使用 Google Analytics、Looker 和 Metabase 监控增长漏斗，输出周度分析看板。',
  });

  assert.ok(profile.skills.includes('Looker'));
  assert.ok(profile.skills.includes('Metabase'));
  assert.ok(profile.skills.includes('Google Analytics'));
  assert.ok(job.tags.includes('Looker'));
  assert.ok(job.tags.includes('Metabase'));
  assert.ok(job.tags.includes('Google Analytics'));
});

test('recognizes modern product analytics and BI workspace aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：韩哲
学校：复旦大学 信息系统 本科
求职意向：增长分析实习
技能：Am plitude、Mix Panel、Apache Superset、Re dash、SQL
项目经历：使用 Am plitude 和 Mix Panel 分析新用户转化，在 Apache Superset 与 Re dash 中维护增长看板。`);
  const job = analyzeJobDescription({
    title: '增长分析实习生',
    city: '上海',
    description: '负责使用 Amplitude、Mixpanel、Superset、Redash 和 SQL 分析转化漏斗，并维护增长数据看板。',
  });

  assert.ok(profile.skills.includes('Amplitude'));
  assert.ok(profile.skills.includes('Mixpanel'));
  assert.ok(profile.skills.includes('Superset'));
  assert.ok(profile.skills.includes('Redash'));
  assert.ok(job.tags.includes('Amplitude'));
  assert.ok(job.tags.includes('Mixpanel'));
  assert.ok(job.tags.includes('Superset'));
  assert.ok(job.tags.includes('Redash'));
});

test('recognizes OCR-spaced frontend and experiment aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：陈果
学校：华东师范大学 软件工程 本科
求职意向：增长产品工程实习
技能：Java Script、Type Script、Node js、Next js、Open AI API、A B测试
项目经历：使用 Java Script 和 Next js 搭建增长实验平台，通过 Open AI API 生成活动文案，并用 A B测试验证转化效果。`);
  const job = analyzeJobDescription({
    title: '增长产品工程实习生',
    city: '上海',
    description: '负责 Java Script / Type Script 前端开发，使用 Node js、Next js 和 Open AI API 支撑实验平台，并持续推进 A B测试。',
  });

  assert.ok(profile.skills.includes('JavaScript'));
  assert.ok(profile.skills.includes('TypeScript'));
  assert.ok(profile.skills.includes('Node.js'));
  assert.ok(profile.skills.includes('Next.js'));
  assert.ok(profile.skills.includes('OpenAI API'));
  assert.ok(profile.skills.includes('A/B测试'));
  assert.ok(job.tags.includes('JavaScript'));
  assert.ok(job.tags.includes('TypeScript'));
  assert.ok(job.tags.includes('Node.js'));
  assert.ok(job.tags.includes('Next.js'));
  assert.ok(job.tags.includes('OpenAI API'));
  assert.ok(job.tags.includes('A/B测试'));
});

test('recognizes OCR-spaced workplace and creative-tool aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：许岚
学校：上海大学 广告学 本科
求职意向：内容运营实习
技能：Micro Soft Office、MS Teams、Share Point、Hu bSpot、Photo shop、Pre miere、Illu strator
项目经历：使用 Micro Soft Office 整理活动方案，通过 MS Teams 和 Share Point 协作推进校园活动，在 Hu bSpot 维护线索，并用 Photo shop、Pre miere、Illu strator 输出宣传素材。`);
  const job = analyzeJobDescription({
    title: '品牌内容运营实习生',
    city: '上海',
    description: '需要熟悉 Microsoft Office、Teams、SharePoint、HubSpot，以及 Photoshop、Premiere Pro、Illustrator 等内容制作工具。',
  });

  assert.ok(profile.skills.includes('Office'));
  assert.ok(profile.skills.includes('Microsoft Teams'));
  assert.ok(profile.skills.includes('SharePoint'));
  assert.ok(profile.skills.includes('HubSpot'));
  assert.ok(profile.skills.includes('PS'));
  assert.ok(profile.skills.includes('PR'));
  assert.ok(profile.skills.includes('Illustrator'));
  assert.ok(job.tags.includes('Office'));
  assert.ok(job.tags.includes('Microsoft Teams'));
  assert.ok(job.tags.includes('SharePoint'));
  assert.ok(job.tags.includes('HubSpot'));
  assert.ok(job.tags.includes('PS'));
  assert.ok(job.tags.includes('PR'));
  assert.ok(job.tags.includes('Illustrator'));
});

test('recognizes scheduling-workspace aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：沈乔
学校：华东政法大学 行政管理 本科
求职意向：行政运营实习
技能：Google Meet、Calendly、Zoom Scheduler、Lark Calendar
项目经历：使用 Google Meet 与 Zoom Scheduler 协调面试，通过 Calendly 和 Lark Calendar 维护会议排期。`);
  const job = analyzeJobDescription({
    title: '行政运营实习生',
    city: '上海',
    description: '需要熟悉 Google Meet、Calendly、Zoom Scheduler、Lark Calendar 等会议与日程协同工具，支持面试排期和跨团队会议组织。',
  });

  assert.ok(profile.skills.includes('Office'));
  assert.ok(job.tags.includes('Office'));
  assert.ok(!profile.skills.includes('深度学习'));
  assert.ok(!profile.skills.includes('Slack'));
});

test('recognizes OCR-spaced analytics and ML aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：高晨
学校：同济大学 数据科学 本科
求职意向：数据智能实习
技能：PowerBI、Git Hub、Machine Learning、Deep Learning、Py Torch
项目经历：使用 PowerBI 搭建经营看板，在 Git Hub 维护实验代码，并基于 Machine Learning / Deep Learning 完成用户流失预测。`);
  const job = analyzeJobDescription({
    title: '数据智能实习生',
    city: '上海',
    description: '负责 Power BI 数据看板、GitHub 协作开发，并应用 Machine Learning、Deep Learning 与 PyTorch 完成建模分析。',
  });

  assert.ok(profile.skills.includes('Power BI'));
  assert.ok(profile.skills.includes('GitHub'));
  assert.ok(profile.skills.includes('机器学习'));
  assert.ok(profile.skills.includes('深度学习'));
  assert.ok(profile.skills.includes('PyTorch'));
  assert.ok(job.tags.includes('Power BI'));
  assert.ok(job.tags.includes('GitHub'));
  assert.ok(job.tags.includes('机器学习'));
  assert.ok(job.tags.includes('深度学习'));
  assert.ok(job.tags.includes('PyTorch'));
});

test('recognizes common data-stack aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：宋越
学校：复旦大学 数据科学 本科
求职意向：数据建模实习
技能：MySQL、Postgres、Pandas、NumPy、scikit-learn、TensorFlow
项目经历：使用 Pandas 和 NumPy 清洗经营数据，通过 scikit-learn 训练分类模型，并用 TensorFlow 完成深度学习实验。`);
  const job = analyzeJobDescription({
    title: '数据建模实习生',
    city: '上海',
    description: '要求熟悉 MySQL / PostgreSQL 查询，能使用 Pandas、NumPy、scikit-learn 和 TensorFlow 完成数据建模分析。',
  });

  assert.ok(profile.skills.includes('SQL'));
  assert.ok(profile.skills.includes('Python'));
  assert.ok(profile.skills.includes('机器学习'));
  assert.ok(profile.skills.includes('深度学习'));
  assert.ok(job.tags.includes('SQL'));
  assert.ok(job.tags.includes('Python'));
  assert.ok(job.tags.includes('机器学习'));
  assert.ok(job.tags.includes('深度学习'));
});

test('recognizes Excel feature aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：徐言
学校：上海财经大学 信息管理 本科
求职意向：经营分析实习
技能：Power Query、XLOOKUP、数据透视表
项目经历：使用 Power Query 清洗销售台账，通过 XLOOKUP 对齐渠道口径，并用数据透视表输出周报。`);
  const job = analyzeJobDescription({
    title: '经营分析实习生',
    city: '上海',
    description: '要求熟悉 Power Query、XLOOKUP 和数据透视表，能独立整理经营数据并产出周报。',
  });

  assert.ok(profile.skills.includes('Excel'));
  assert.ok(job.tags.includes('Excel'));
});

test('recognizes spaced and spelled-out AI platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：唐宁
学校：浙江大学 计算机科学 本科
求职意向：AI 平台工程实习
技能：Lang Chain、Retrieval Augmented Generation、PromptOps
项目经历：基于 Lang Chain 编排问答流程，结合 Retrieval Augmented Generation 构建校招知识库助手。`);
  const job = analyzeJobDescription({
    title: 'AI 平台工程实习生',
    city: '上海',
    description: '负责使用 Lang Chain、Retrieval Augmented Generation 和 PromptOps 搭建招聘知识库问答链路。',
  });

  assert.ok(profile.skills.includes('LangChain'));
  assert.ok(profile.skills.includes('RAG'));
  assert.ok(profile.skills.includes('Prompt Engineering'));
  assert.ok(job.tags.includes('LangChain'));
  assert.ok(job.tags.includes('RAG'));
  assert.ok(job.tags.includes('Prompt Engineering'));
});

test('recognizes common product collaboration tools in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林岚
学校：华东师范大学 信息管理 本科
求职意向：产品运营实习
技能：Figma、Notion、Jira
项目经历：使用 Figma 绘制活动流程稿，在 Notion 维护实验周报，并通过 Jira 跟进需求流转。`);
  const job = analyzeJobDescription({
    title: '产品运营实习生',
    city: '上海',
    description: '需要熟悉 Figma、Notion 和 Jira，能支持活动方案协同、需求跟进与周报沉淀。',
  });

  assert.ok(profile.skills.includes('Figma'));
  assert.ok(profile.skills.includes('Notion'));
  assert.ok(profile.skills.includes('Jira'));
  assert.ok(job.tags.includes('Figma'));
  assert.ok(job.tags.includes('Notion'));
  assert.ok(job.tags.includes('Jira'));
});

test('recognizes OCR-spaced and Chinese collaboration tool aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：周澄
学校：暨南大学 市场营销 本科
求职意向：产品运营实习
技能：Fi gma、No tion、Ji ra、Con fluence、飞书
项目经历：使用 No tion 维护需求池，通过 Ji ra 跟进版本节奏，并在飞书同步项目进展。`);
  const job = analyzeJobDescription({
    title: '产品运营实习生',
    city: '上海',
    description: '负责使用 Figma、Notion、Jira Software、Confluence 和 Slack 支持需求协同、文档沉淀与跨团队沟通。',
  });

  assert.ok(profile.skills.includes('Figma'));
  assert.ok(profile.skills.includes('Notion'));
  assert.ok(profile.skills.includes('Jira'));
  assert.ok(profile.skills.includes('Confluence'));
  assert.ok(profile.skills.includes('Lark'));
  assert.ok(!profile.skills.includes('Slack'));
  assert.ok(job.tags.includes('Figma'));
  assert.ok(job.tags.includes('Notion'));
  assert.ok(job.tags.includes('Jira'));
  assert.ok(job.tags.includes('Confluence'));
  assert.ok(job.tags.includes('Slack'));
});

test('recognizes modern collaboration workspace tools in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：沈遥
学校：同济大学 信息管理 本科
求职意向：产品运营实习
技能：Slack、Confluence、Asana、Trello
项目经历：使用 Slack 协调活动排期，在 Confluence 维护流程文档，通过 Asana 和 Trello 跟进需求与复盘任务。`);
  const job = analyzeJobDescription({
    title: '产品运营实习生',
    city: '上海',
    description: '需要熟悉 Slack、Confluence、Asana、Trello，能够支持跨团队沟通、文档沉淀与任务推进。',
  });

  assert.ok(profile.skills.includes('Slack'));
  assert.ok(profile.skills.includes('Confluence'));
  assert.ok(profile.skills.includes('Asana'));
  assert.ok(profile.skills.includes('Trello'));
  assert.ok(job.tags.includes('Slack'));
  assert.ok(job.tags.includes('Confluence'));
  assert.ok(job.tags.includes('Asana'));
  assert.ok(job.tags.includes('Trello'));
});

test('recognizes Linear and Apollo.io aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：赵临
学校：华东师范大学 信息管理 本科
求职意向：增长运营实习
技能：Linear、Apollo.io、HubSpot
项目经历：使用 Linear 跟进增长实验排期，在 Apollo.io 和 HubSpot 维护外联线索并同步触达进度。`);
  const job = analyzeJobDescription({
    title: '增长运营实习生',
    city: '上海',
    description: '需要熟悉 Linear、Apollo 或 Apollo.io、HubSpot，支持增长实验协同、外联线索管理与流程推进。',
  });

  assert.ok(profile.skills.includes('Linear'));
  assert.ok(profile.skills.includes('Apollo.io'));
  assert.ok(profile.skills.includes('HubSpot'));
  assert.ok(job.tags.includes('Linear'));
  assert.ok(job.tags.includes('Apollo.io'));
  assert.ok(job.tags.includes('HubSpot'));
});

test('recognizes Framer and Webflow aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：许舟
学校：同济大学 数字媒体 本科
求职意向：增长设计实习
技能：Fra mer、Web flow、Figma
项目经历：使用 Fra mer 制作活动原型，通过 Web flow 搭建招募落地页，并在 Figma 中维护页面样式稿。`);
  const job = analyzeJobDescription({
    title: '增长设计实习生',
    city: '上海',
    description: '需要熟悉 Framer、Webflow 和 Figma，支持活动页面原型设计、落地页搭建与样式协同。',
  });

  assert.ok(profile.skills.includes('Framer'));
  assert.ok(profile.skills.includes('Webflow'));
  assert.ok(profile.skills.includes('Figma'));
  assert.ok(job.tags.includes('Framer'));
  assert.ok(job.tags.includes('Webflow'));
  assert.ok(job.tags.includes('Figma'));
});

test('recognizes Wix, HeyGen, and Zotero aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：顾言
学校：华东理工大学 市场营销 本科
求职意向：内容增长实习
技能：Wix、HeyGen、Zotero、Canva
项目经历：使用 Wix 搭建活动落地页，通过 HeyGen 生成英文宣传视频，并在 Zotero 中整理海外竞品与用户研究资料。`);
  const job = analyzeJobDescription({
    title: '内容增长实习生',
    city: '上海',
    description: '需要熟悉 Wix、HeyGen、Zotero 和 Canva，支持活动页面搭建、AI 视频素材生成以及研究资料整理。',
  });

  assert.ok(profile.skills.includes('Wix'));
  assert.ok(profile.skills.includes('HeyGen'));
  assert.ok(profile.skills.includes('Zotero'));
  assert.ok(job.tags.includes('Wix'));
  assert.ok(job.tags.includes('HeyGen'));
  assert.ok(job.tags.includes('Zotero'));
});

test('recognizes ops CRM and automation tools in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：顾闻
学校：上海大学 信息管理 本科
求职意向：增长运营实习
技能：Mi ro、Air table、Hub Spot、SFDC、Za pier、Integromat
项目经历：使用 Air table 维护活动台账，在 Hub Spot 和 SFDC 跟进线索状态，并通过 Za pier 与 Integromat 自动同步报名数据。`);
  const job = analyzeJobDescription({
    title: '增长运营实习生',
    city: '上海',
    description: '需要熟悉 Miro、Airtable、HubSpot、Sales Force、Zapier 和 Make，支持活动协作、线索流转与自动化数据同步。',
  });

  assert.ok(profile.skills.includes('Miro'));
  assert.ok(profile.skills.includes('Airtable'));
  assert.ok(profile.skills.includes('HubSpot'));
  assert.ok(profile.skills.includes('Salesforce'));
  assert.ok(profile.skills.includes('Zapier'));
  assert.ok(profile.skills.includes('Make'));
  assert.ok(job.tags.includes('Miro'));
  assert.ok(job.tags.includes('Airtable'));
  assert.ok(job.tags.includes('HubSpot'));
  assert.ok(job.tags.includes('Salesforce'));
  assert.ok(job.tags.includes('Zapier'));
  assert.ok(job.tags.includes('Make'));
});

test('recognizes Semrush aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：陈一鸣
学校：慕尼黑工业大学 市场与数据分析 本科
求职意向：增长运营实习
技能：Sem rush、Google Analytics、Notion
项目经历：使用 Sem rush 和 Google Analytics 跟踪 SEO 表现，整理关键词机会并输出周报。`);
  const job = analyzeJobDescription({
    title: '增长运营实习生',
    city: '上海',
    description: '需要熟悉 Semrush / SEMrush、Google Analytics、Notion，支持 SEO 关键词研究、增长周报和内容复盘。',
  });

  assert.ok(profile.skills.includes('Semrush'));
  assert.ok(profile.skills.includes('Google Analytics'));
  assert.ok(profile.skills.includes('Notion'));
  assert.ok(job.tags.includes('Semrush'));
  assert.ok(job.tags.includes('Google Analytics'));
  assert.ok(job.tags.includes('Notion'));
});

test('recognizes newer AI workflow and automation aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：何舟
学校：同济大学 信息管理 本科
求职意向：AI 运营工具实习
技能：N 8 N、Di fy、Co ze、Open AI API
项目经历：使用 N 8 N 串联表单流转，通过 Di fy 和 Co ze 搭建校招问答助手，并接入 Open AI API 处理简历解析。`);
  const job = analyzeJobDescription({
    title: 'AI 运营工具实习生',
    city: '上海',
    description: '需要熟悉 n8n、Dify、扣子 Coze 和 OpenAI API，支持校招助手配置、线索自动化流转与提示词调试。',
  });

  assert.ok(profile.skills.includes('n8n'));
  assert.ok(profile.skills.includes('Dify'));
  assert.ok(profile.skills.includes('Coze'));
  assert.ok(profile.skills.includes('OpenAI API'));
  assert.ok(job.tags.includes('n8n'));
  assert.ok(job.tags.includes('Dify'));
  assert.ok(job.tags.includes('Coze'));
  assert.ok(job.tags.includes('OpenAI API'));
});

test('recognizes modern product infrastructure aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：周策
学校：同济大学 软件工程 本科
求职意向：产品工程实习
技能：Post Hog、Sen try、Supa base、Stri pe、Neon Postgres
项目经历：使用 Post Hog 监控转化事件，通过 Sen try 跟踪前端报错，基于 Supa base 和 Neon Postgres 搭建数据层，并接入 Stri pe 支付。`);
  const job = analyzeJobDescription({
    title: '产品工程实习生',
    city: '上海',
    description: '负责使用 PostHog 监控增长漏斗，接入 Sentry 观察线上错误，基于 Supabase / Neon Postgres 搭建后端数据能力，并完成 Stripe 支付链路集成。',
  });

  assert.ok(profile.skills.includes('PostHog'));
  assert.ok(profile.skills.includes('Sentry'));
  assert.ok(profile.skills.includes('Supabase'));
  assert.ok(profile.skills.includes('Stripe'));
  assert.ok(profile.skills.includes('Neon'));
  assert.ok(job.tags.includes('PostHog'));
  assert.ok(job.tags.includes('Sentry'));
  assert.ok(job.tags.includes('Supabase'));
  assert.ok(job.tags.includes('Stripe'));
  assert.ok(job.tags.includes('Neon'));
});

test('recognizes CRM lifecycle tooling aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：程澈
学校：华东师范大学 市场营销 本科
求职意向：CRM 运营实习
技能：Mailchimp、Klaviyo、Braze
项目经历：使用 Mailchimp 发送活动触达邮件，通过 Klaviyo 维护用户分层自动化，并在 Braze 跟踪消息触达效果。`);
  const job = analyzeJobDescription({
    title: 'CRM 运营实习生',
    city: '上海',
    description: '需要熟悉 Mailchimp、Klaviyo、Braze，支持用户生命周期触达、自动化分层和 CRM 消息运营。',
  });

  assert.ok(profile.skills.includes('Mailchimp'));
  assert.ok(profile.skills.includes('Klaviyo'));
  assert.ok(profile.skills.includes('Braze'));
  assert.ok(job.tags.includes('Mailchimp'));
  assert.ok(job.tags.includes('Klaviyo'));
  assert.ok(job.tags.includes('Braze'));
});

test('recognizes AI builder and prototyping tool aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：徐淼
学校：同济大学 软件工程 本科
求职意向：AI 产品原型实习
技能：Lovable、Base44、Replit、Remotion
项目经历：使用 Lovable 和 Base44 快速搭建 AI 表单原型，通过 Replit 协作调试前端逻辑，并用 Remotion 生成产品演示视频。`);
  const job = analyzeJobDescription({
    title: 'AI 产品原型实习生',
    city: '上海',
    description: '需要熟悉 Lovable、Base44、Replit、Remotion，支持 AI 产品原型搭建、在线协作开发和演示视频生成。',
  });

  assert.ok(profile.skills.includes('Lovable'));
  assert.ok(profile.skills.includes('Base44'));
  assert.ok(profile.skills.includes('Replit'));
  assert.ok(profile.skills.includes('Remotion'));
  assert.ok(job.tags.includes('Lovable'));
  assert.ok(job.tags.includes('Base44'));
  assert.ok(job.tags.includes('Replit'));
  assert.ok(job.tags.includes('Remotion'));
});

test('recognizes Microsoft collaboration workspace aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林依
学校：华中科技大学 信息管理与信息系统 本科
求职意向：项目协作运营实习
技能：MS Teams、Share Point、Excel、文档写作
项目经历：使用 Microsoft Teams 组织跨部门周会，并通过 SharePoint 维护协作资料库和流程文档。`);
  const job = analyzeJobDescription({
    title: '项目协作运营实习生',
    city: '上海',
    description: '负责使用 Teams 和 Microsoft SharePoint 维护跨团队协作流程，整理 Excel 台账与文档。',
  });

  assert.ok(profile.skills.includes('Microsoft Teams'));
  assert.ok(profile.skills.includes('SharePoint'));
  assert.ok(job.tags.includes('Microsoft Teams'));
  assert.ok(job.tags.includes('SharePoint'));
});

test('recognizes Zoom collaboration aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林桥
学校：同济大学 软件工程 本科
技能：Zoom Workplace、Office
项目经历：使用 Zoom Meetings 组织远程面试和跨部门会议。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Zo om 和 Office，支持线上面试安排与会议协调。');

  assert.ok(profile.skills.includes('Zoom'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Zoom'));
});

test('recognizes ClickUp and Monday.com aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：郑可
学校：浙江大学 管理科学 本科
求职意向：项目运营实习
技能：Click Up、Mon day、Excel
项目经历：使用 Click-up 跟进需求排期，并在 Monday.com 维护团队任务看板。`);
  const job = analyzeJobDescription({
    title: '项目运营实习生',
    city: '上海',
    description: '需要熟悉 ClickUp 和 monday com，能维护任务看板、协调跨团队排期并更新 Excel 台账。',
  });

  assert.ok(profile.skills.includes('ClickUp'));
  assert.ok(profile.skills.includes('Monday.com'));
  assert.ok(job.tags.includes('ClickUp'));
  assert.ok(job.tags.includes('Monday.com'));
});

test('recognizes OCR-spaced Monday.com aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：赵宁
学校：同济大学 信息管理 本科
求职意向：项目运营实习
技能：Mon day.com、Excel
项目经历：使用 Mon day.com 维护活动排期看板，并同步 Excel 台账。`);
  const job = analyzeJobDescription({
    title: '项目运营实习生',
    city: '上海',
    description: '需要熟悉 Mon day.com，能维护协作看板、推进活动排期并同步 Excel 台账。',
  });

  assert.ok(profile.skills.includes('Monday.com'));
  assert.ok(job.tags.includes('Monday.com'));
});

test('recognizes Cloudflare platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林青
学校：复旦大学 软件工程 本科
求职意向：增长工程实习
技能：Cloud flare、Cloud flare Workers、Turn stile
项目经历：使用 Cloudflare Workers 和 Turnstile 搭建投递表单入口，并通过 Cloud flare Pages 发布活动页面。`);
  const parsed = parseJobDescription('需要熟悉 Cloudflare、Cloudflare Workers、Cloudflare Pages 和 Turnstile，支持边缘接口开发、页面部署与表单防刷。');
  const job = analyzeJobDescription({
    title: '增长工程实习生',
    city: '上海',
    description: '需要熟悉 Cloudflare、Cloudflare Workers、Cloudflare Pages 和 Turnstile，支持边缘接口开发、页面部署与表单防刷。',
  });

  assert.ok(profile.skills.includes('Cloudflare'));
  assert.ok(profile.skills.includes('Cloudflare Workers'));
  assert.ok(profile.skills.includes('Turnstile'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Cloudflare'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Cloudflare Workers'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Cloudflare Pages'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Turnstile'));
  assert.ok(job.tags.includes('Cloudflare'));
  assert.ok(job.tags.includes('Cloudflare Workers'));
  assert.ok(job.tags.includes('Cloudflare Pages'));
  assert.ok(job.tags.includes('Turnstile'));
});

test('recognizes OCR-spaced workspace coordination aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：沈越
学校：上海大学 信息管理 本科
求职意向：项目协调实习
技能：Sla ck、Asa na、Trel lo、No tion
项目经历：使用 Sla ck 协调跨组排期，在 Asa na 和 Trel lo 跟进任务拆解，并通过 No tion 维护会议纪要。`);
  const job = analyzeJobDescription({
    title: '项目协调实习生',
    city: '上海',
    description: '需要熟悉 Slack、Asana、Trello、Notion，能支持跨团队沟通、任务推进和文档沉淀。',
  });

  assert.ok(profile.skills.includes('Slack'));
  assert.ok(profile.skills.includes('Asana'));
  assert.ok(profile.skills.includes('Trello'));
  assert.ok(profile.skills.includes('Notion'));
  assert.ok(job.tags.includes('Slack'));
  assert.ok(job.tags.includes('Asana'));
  assert.ok(job.tags.includes('Trello'));
  assert.ok(job.tags.includes('Notion'));
});

test('recognizes Box, Dropbox, and Netlify aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林帆
学校：华东师范大学 数字媒体技术 本科
求职意向：内容运营实习
技能：Box、Drop box、Netlify、Excel
项目经历：使用 Box 和 Dropbox 同步活动素材，并通过 Netlify 发布招募落地页。`);
  const job = analyzeJobDescription({
    title: '内容运营实习生',
    city: '上海',
    description: '需要熟悉 Dropbox、Box 和 netlify，能管理活动素材归档并发布简单落地页。',
  });

  assert.ok(profile.skills.includes('Box'));
  assert.ok(profile.skills.includes('Dropbox'));
  assert.ok(profile.skills.includes('Netlify'));
  assert.ok(job.tags.includes('Box'));
  assert.ok(job.tags.includes('Dropbox'));
  assert.ok(job.tags.includes('Netlify'));
});

test('parses media resume text into compact profile tags instead of one long paragraph', () => {
  const profile = parseResumeText(`Werf基本资料实习经历电话：15779859005邮箱：2411049771@qq.com邓聖喆求职意向：影视媒体类方向姓后：邓聖喆籍贯：江西九江出生年月：2005-12-21学历：专科性别：男政治面貌：群众院校：江西生物科技职业学院专业：动漫媒体制作技术湖口县融媒体|实习记者2025年7月——9月|九江2020-2022主导多部短片/微电影创作：负责从创意策划、脚本撰写、分镜设计到现场拍摄后期剪辑调色的全过程。点赞传媒有限公司|短视频内容编导助理2025年4月——6月|南昌工作职责：独立负责短视频制作，全面参与公司抖音账号内容更新，脚本撰写，现场拍摄及后期剪辑调色。掌握技能影视制作：具备从策划、脚本、拍摄到剪辑调色的全流程能力和经验。摄影与后期：可独立完成人像，产品、纪实类拍摄及修图。设计软件：熟练使用 PR、PS、AE、达芬奇、剪映等设计后期软件。团队与执行：具有良好的团队协作意识和项目推进能力。`);

  assert.equal(profile.name, '邓聖喆');
  assert.equal(profile.gender, '男');
  assert.equal(profile.target, '影视媒体类方向');
  assert.ok(profile.headline.includes('江西生物科技职业学院'));
  assert.ok(profile.headline.includes('动漫媒体制作技术'));
  assert.ok(profile.skills.includes('PR'));
  assert.ok(profile.skills.includes('剪映'));
  assert.ok(profile.skills.includes('影视制作'));
  assert.ok(profile.softSkills.includes('项目推进'));
  assert.ok(profile.experiences.some((item) => item.includes('短视频内容编导助理')));
});

test('parses administration resume text into education, target, and office tags', () => {
  const profile = parseResumeText(`个人简历
姓 名: 景萍
毕业院校: 西华大学
专 业: 学前教育
景萍 求职意向：行政（综合管理）
性别：女
2022.09-2025.06 西华大学 学前教育（本科）
2023.10-至今 航空工业成都飞机工业（集团）有限责任公司 行政人员
协助公司管理制度的编写修订及执行落实；分厂人员工资日常考勤整理上报。人事工作的监督及主导人员招聘配置、培训、及薪资、福利管理；办公室日常管理。
技能证书｜Skills
计算机二级，文档写作能力，熟练掌握 OFFICE 办公软件。
自我评价｜About me
性格开朗，具有良好的服务意识和组织、沟通协调能力。`);

  assert.equal(profile.name, '景萍');
  assert.equal(profile.gender, '女');
  assert.equal(profile.target, '行政（综合管理）');
  assert.ok(profile.headline.includes('西华大学'));
  assert.ok(profile.headline.includes('学前教育'));
  assert.ok(profile.skills.includes('Office'));
  assert.ok(profile.skills.includes('文档写作'));
  assert.ok(profile.softSkills.includes('沟通协调'));
  assert.ok(profile.experiences.some((item) => item.includes('行政人员')));
});

test('recognizes common office-suite aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林清
学校：华南师范大学
求职意向：HR 实习
技能：熟练使用 Word、PowerPoint、WPS，负责招聘台账和文档整理。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 Microsoft Word、PowerPoint、WPS，支持招聘流程与文档整理。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes OCR-spaced office-suite aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：谢宁
学校：华东政法大学
求职意向：行政支持实习
技能：熟练使用 W ord、Power Point、W P S，负责会议材料整理和招聘文档维护。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 W ord、Power Point、W P S，支持会议纪要、台账维护和文档整理。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes shorthand Microsoft 365 office-suite aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：罗颖
学校：西南财经大学
求职意向：行政运营实习
技能：熟练使用 M365、MS365，支持文档整理与台账维护。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 M365 / MS365，配合会议纪要、招聘台账和行政支持。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes full Microsoft 365 aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：孙璇
学校：华东师范大学
求职意向：行政支持实习
技能：熟练使用 Microsoft 365、office365 维护会议纪要和招聘台账。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 Microsoft 365 / office365，支持文档整理、会议纪要和台账更新。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Outlook and Exchange scheduling aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：顾言
学校：上海大学
求职意向：行政支持实习
技能：熟练使用 Outlook Calendar、Exchange 和邮件排期，负责会议排期与邮箱管理。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Microsoft Outlook、Outlook Calendar、Exchange，支持会议排期、邮箱管理和行政协同。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Google Calendar scheduling aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：周杭
学校：华东政法大学
求职意向：行政支持实习
技能：熟练使用 Google Calendar、calendar scheduling 和邮件日程协调，负责会议室预订与面试排期。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Google Calendar、calendar scheduling、meeting scheduling，支持面试安排和行政协同。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Calendly scheduling aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：贺宁
学校：上海大学
求职意向：招聘运营实习
技能：熟练使用 Calendly、Cal endly 和 interview scheduling，支持面试邀约与候选人时间协调。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Calendly、interview scheduling 与候选人面试排期，能够维护招聘日程并同步面试官安排。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Google Workspace office-suite aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：苏禾
学校：华东师范大学
求职意向：行政实习
技能：Google Workspace、Google Docs、Google Sheets、谷歌幻灯片
项目经历：使用 Google Docs 和 Google Sheets 协助整理校园招聘材料。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Google Workspace、Google Docs、Google Sheets 与 Google Slides，支持招聘文档协同与日常行政表格维护。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Google Forms and Google Chat as office workflow aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Lina
Experience: Coordinated campus event signups through Google Forms and kept hiring updates aligned in Google Chat.`);
  const parsed = parseJobDescription('Need familiarity with Google Forms and Google Chat to support team coordination, form collection, and interview follow-ups.');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Google Drive and OneDrive admin document aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：曹芸
学校：华东师范大学
求职意向：行政实习
技能：Google Drive shared folders、Google Docs、Microsoft OneDrive
项目经历：使用 Google Drive 和 One Drive 协助维护招聘材料与共享文档。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Google Drive、Google Docs 和 Microsoft OneDrive，支持共享资料归档、协作文档维护与行政台账同步。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes e-signature and PDF workflow aliases in admin resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：丁岚
学校：上海大学
求职意向：行政运营实习
技能：Docu Sign、Adobe Acrobat、合同归档
项目经历：使用 Docu Sign 跟进签署流程，并通过 Acrobat Sign 与 Adobe Acrobat 整理 offer 文件和入职材料。`);
  const parsed = parseJobDescription('岗位要求：熟悉 DocuSign、Acrobat Sign 或 Adobe Acrobat，支持合同签署流转、PDF 整理与行政文档归档。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Dropbox Sign and HelloSign as office e-signature workflows', () => {
  const profile = parseResumeText(`个人简历
姓名：周敏
学校：上海大学
求职意向：行政运营实习
技能：Dropbox Sign、HelloSign、合同签署流转
项目经历：使用 Dropbox Sign 跟进签署状态，并通过 HelloSign 协助归档 offer 文件。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Dropbox Sign 或 HelloSign，支持合同签署流转、offer 文件归档与入职材料整理。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(!profile.skills.includes('Dropbox'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
  assert.ok(!parsed.hardSkillRequirements.some((item) => item.name === 'Dropbox'));
});

test('recognizes OCR-spaced Google Workspace aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：顾遥
学校：华东师范大学
求职意向：行政实习
技能：Google Work space、Google Doc s、Google Sheet s、Google Slide s
项目经历：使用 Google Doc s 和 Google Sheet s 协助维护招聘材料。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Google Work space、Google Doc s、Google Sheet s 与 Google Slide s，支持招聘文档协同与表格更新。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Chinese online document-suite aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：祝楠
学校：华东理工大学
求职意向：招聘运营实习
技能：熟练使用 腾讯文档、石墨文档、金山文档 维护面试排期和招聘台账。`);
  const parsed = parseJobDescription('岗位要求：熟悉腾讯文档、石墨文档或金山文档，支持招聘流程协同、文档整理和台账更新。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes Feishu and Lark document-suite aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：韩策
学校：上海师范大学
求职意向：招聘运营实习
技能：熟练使用 飞书文档、飞书表格 和 Lark Docs 维护招聘台账与面试排期。`);
  const parsed = parseJobDescription('岗位要求：熟悉飞书文档、Lark Sheets 或 Lark Docs，支持招聘协同与数据更新。');

  assert.ok(profile.skills.includes('Office'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Office'));
});

test('recognizes applicant tracking system aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：宋禾
学校：上海大学
求职意向：招聘运营实习
技能：Green house、Le ver、Moka
项目经历：使用 Green house 和 Le ver 跟进入库候选人，并在 Moka 维护面试流程。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Greenhouse、Lever 或 Moka，支持候选人推进、面试排期和招聘流程协同。');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes enterprise recruiting platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：余清
学校：华东理工大学
求职意向：HRIS 流程实习
技能：Work day、i CIMS、Success Factors
项目经历：使用 Work day 跟踪候选人流程，在 i CIMS 维护简历状态，并通过 Success Factors 同步面试进度。`);
  const parsed = parseJobDescription('岗位要求：熟悉 Workday、iCIMS 或 SAP SuccessFactors，支持候选人流程管理、面试推进与人才系统维护。');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes Taleo and SmartRecruiters platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Nora
Experience: Managed candidate pipeline updates in Taleo and Smart Recruiters while coordinating interview status changes.`);
  const parsed = parseJobDescription('Need familiarity with Taleo or SmartRecruiters to maintain candidate pipelines, status tracking, and interview workflow updates.');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes Ashby, Jobvite, and Pinpoint platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Iris
Experience: Used Ashby and Jobvite to track candidate progress, and updated interview stages in Pin point.`);
  const parsed = parseJobDescription('Need familiarity with Ashby, Jobvite, or Pinpoint to maintain candidate pipelines, recruiter coordination, and ATS status updates.');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes Workable, Recruitee, and Breezy HR platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Mina
Experience: Maintained candidate stages in Workable, Recruitee, and Breezy HR while coordinating interview scheduling.`);
  const parsed = parseJobDescription('Need experience with Workable, Recruitee, or BreezyHR to manage inbound candidates, recruiter coordination, and hiring pipeline updates.');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes JazzHR, Teamtailor, and Avature platform aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Lora
Experience: Used Jazz HR and Team Tailor to manage candidate stages, and updated recruiter workflows in Avature.`);
  const parsed = parseJobDescription('Need familiarity with JazzHR, Teamtailor, or Avature to maintain hiring pipelines, recruiter coordination, and ATS updates.');

  assert.ok(profile.skills.includes('招聘'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '招聘'));
});

test('recognizes BambooHR and HiBob as HR operations aliases in resumes and JDs', () => {
  const profile = parseResumeText(`Name: Lina
Experience: Maintained onboarding records in BambooHR and synced people data in HiBob while supporting HR operations.`);
  const parsed = parseJobDescription('Need familiarity with BambooHR or HiBob to support onboarding workflows, people data maintenance, and HR operations coordination.');

  assert.ok(profile.skills.includes('人事'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '人事'));
});

test('recognizes common media-suite aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：周映
学校：中国传媒大学
求职意向：视频内容实习
技能：Premiere Pro、AfterEffects、Adobe Photoshop
项目经历：使用 Premiere Pro 剪辑校园宣传片，用 AfterEffects 制作字幕包装，并用 Adobe Photoshop 设计封面。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 Premiere Pro、AfterEffects、Photoshop，支持短视频剪辑与包装设计。');

  assert.ok(profile.skills.includes('PR'));
  assert.ok(profile.skills.includes('AE'));
  assert.ok(profile.skills.includes('PS'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'PR'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'AE'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'PS'));
});

test('recognizes broader Adobe and video-editing aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：陆青
学校：中国传媒大学 动画 本科
求职意向：视觉设计实习
技能：Adobe Illustrator、InDesign、Lightroom、FCP
项目经历：使用 Adobe Illustrator 设计活动主视觉，用 InDesign 排版宣传册，通过 Lightroom 修图，并用 Final Cut Pro 剪辑采访视频。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 illustrator、Adobe InDesign、Adobe Lightroom、Final Cut，支持品牌物料设计、修图和视频剪辑。');

  assert.ok(profile.skills.includes('Illustrator'));
  assert.ok(profile.skills.includes('InDesign'));
  assert.ok(profile.skills.includes('Lightroom'));
  assert.ok(profile.skills.includes('Final Cut Pro'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Illustrator'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'InDesign'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Lightroom'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Final Cut Pro'));
});

test('recognizes Canva and CapCut aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：林可
学校：浙江传媒学院
求职意向：内容设计实习
技能：Canva、CapCut、PS
项目经历：使用 Canva 设计活动海报，用 CapCut 剪辑校园短视频，并配合 Photoshop 完成封面物料。`);
  const parsed = parseJobDescription('岗位要求：熟练使用 canva、Cap Cut、Photoshop，支持社媒封面设计与短视频剪辑。');

  assert.ok(profile.skills.includes('Canva'));
  assert.ok(profile.skills.includes('剪映'));
  assert.ok(profile.skills.includes('PS'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Canva'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === '剪映'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'PS'));
});

test('recognizes common Excel aliases in resumes and JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：陈澄
学校：上海大学
求职意向：商业分析实习
技能：熟练使用 ms excel、micro soft excel 制作周报。`);
  const parsed = parseJobDescription('岗位要求：精通 excel，能独立搭建经营分析报表。');

  assert.ok(profile.skills.includes('Excel'));
  assert.ok(parsed.hardSkillRequirements.some((item) => item.name === 'Excel'));
});

test('prefers the highest recent education when PDF text contains several schools', () => {
  const profile = parseResumeText(`个人简历
姓名:景萍
毕业院校:四川文轩职业学院
专业:学前教育联系方式:18398206696
求职意向：行政
学校：四川文轩职业学院微信：2185009187生日：2000年11月
2020.09-2023.06四川文轩职业学院学前教育（专科）2021.09-2024.06西华大学学前教育（本科）
2023.10-至今航空工业成都飞机工业（集团）有限责任公司行政人员协助公司管理制度的编写修订及执行落实；分厂人员工资日常考勤整理上报。`);

  assert.ok(profile.headline.includes('西华大学'));
  assert.ok(profile.headline.includes('学前教育'));
  assert.ok(profile.headline.includes('本科'));
  assert.ok(!profile.headline.includes('联系方式'));
});

test('does not infer section titles as names and parses one-digit education dates', () => {
  const profile = parseResumeText(`专业赛事
教育经历2023.9-至今哈尔滨华德学院人力资源管理本科主修人力资源管理、组织行为学、劳动法、招聘与选拔等核心课程，系统掌握了人力资源管理
通财务有限公司人事实习生半职责范围:协助人力资源部门完成日常人事管理工作，包括员工档案整理、考勤统计及入职离职手续办理；参与公司招聘流程，负责简历初步筛选及面试邀约协调；独立完成10份员工档案电子化归档工作`);

  assert.equal(profile.name, '求职者');
  assert.ok(profile.headline.includes('哈尔滨华德学院'));
  assert.ok(profile.headline.includes('人力资源管理'));
  assert.ok(profile.headline.includes('本科'));
  assert.equal(profile.target, '求职意向待补充');
  assert.ok(profile.skills.includes('人事'));
  assert.ok(profile.skills.includes('招聘'));
  assert.ok(profile.experiences.some((item) => item.includes('人事实习生')));
  assert.ok(!profile.experiences.some((item) => item.includes('组织行为学')));
});

test('parses electrical engineering resume identity without falling back to account name', () => {
  const profile = parseResumeText(`个人简历
蒋纯
男 · 电气工程及其自动化
教育经历
哈尔滨华德学院 电气工程及其自动化 本科
求职意向待补充
经历证据
负责生产设备的日常巡检与维护，重点检查低压配电箱、变压器、电机运行状态，记录异常并协助师傅完成排查。
技能证书
电工基础、PLC 基础、Office`);
  const summary = buildResumeSummary(profile, []);

  assert.equal(profile.name, '蒋纯');
  assert.ok(profile.headline.includes('哈尔滨华德学院'));
  assert.ok(profile.headline.includes('电气工程及其自动化'));
  assert.equal(profile.target, '求职意向待补充');
  assert.equal(summary.name, '蒋纯');
  assert.match(summary.metaText, /男/);
  assert.match(summary.metaText, /电气工程及其自动化/);
});

test('keeps parsed experience evidence concise for compact resume cards', () => {
  const profile = parseResumeText(`个人简历
姓名:邓聖喆
求职意向：影视媒体类方向
性别：男
院校：江西生物科技职业学院
专业：动漫媒体制作技术湖口县融媒体|实习记者2025年7月——9月|九江2020-2022主导多部短片/微电影创作：负责从创意策划、脚本撰写、分镜设计到现场拍摄后期剪辑调色的全过程，成功与数名同学协作，按时交付成片。点赞传媒有限公司|短视频内容编导助理2025年4月——6月|南昌工作职责：独立负责短视频制作，全面参与公司抖音账号内容更新，脚本撰写，现场拍摄及后期剪辑调色。
掌握技能 设计软件：熟练使用 PR、PS、AE、达芬奇、剪映等设计后期软件。团队与执行：具有良好的团队协作意识和项目推进能力。`);

  assert.ok(profile.experiences.length >= 2);
  assert.ok(profile.experiences.every((item) => item.length <= 120));
  assert.ok(profile.experiences.every((item) => !item.includes('联系方式')));
  assert.ok(profile.experiences.every((item) => !item.includes('动漫媒体制作技术湖口县')));
  assert.ok(profile.experiences.some((item) => item.includes('短视频内容编导助理')));
});

test('filters self-introduction boilerplate out of parsed experience evidence', () => {
  const profile = parseResumeText(`个人简历
姓名:景萍
求职意向：行政
2023.10-至今航空工业成都飞机工业（集团）有限责任公司行政人员协助公司管理制度的编写修订及执行落实；分厂人员工资日常考勤整理上报。人事工作的监督及主导人员招聘配置、培训、及薪资、福利管理；办公室日常管理。
自荐信尊敬的领导：您好!根据自我的学习和实习经历，我有信心有本事做好这份工作，同时我也相信自我在以后的工作生活中能够切实的发扬团队精神。`);

  assert.ok(profile.experiences.some((item) => item.includes('行政人员')));
  assert.ok(profile.experiences.every((item) => !item.startsWith('至今')));
  assert.ok(profile.experiences.every((item) => !item.includes('我有信心')));
  assert.ok(profile.experiences.every((item) => !item.includes('自荐信')));
});

test('resume summary shows experience-like evidence instead of certificate fragments', () => {
  const summary = buildResumeSummary({
    name: '景萍',
    headline: '西华大学 学前教育 本科',
    target: '行政',
    skills: ['Office', '文档写作'],
    languages: [],
    softSkills: ['沟通协调'],
    experiences: [
      '航空工业成都飞机工业（集团）有限责任公司行政人员协助公司管理制度的编写修订及执行落实',
      '协助公司管理制度的编写修订及执行落实；分厂人员工资日常考勤整理上报',
      '培训 SYB 全国计算机等级证书，极具创意的广告策划',
    ],
  });

  assert.equal(summary.experiences.length, 1);
  assert.ok(summary.experiences[0].includes('行政人员'));
  assert.ok(summary.experiences.every((item) => item.length <= 96));
  assert.ok(!summary.experiences.some((item) => item.includes('SYB')));
});

test('builds a resume summary with short meta, submitted jobs, and tag groups', () => {
  const profile = parseResumeText(`个人简历
姓名：大卫德
个人信息：男
学校：慕尼黑工业大学 统计学 本科 2026届
求职意向：数据分析 / 产品运营
技能：SQL、Python、Tableau
语言与软技能
英语 CET-6，跨部门沟通、结构化表达`);
  const summary = buildResumeSummary(profile, ['数据分析实习生', '产品运营实习生']);

  assert.equal(summary.name, '大卫德');
  assert.equal(summary.metaText, '男 · 慕尼黑工业大学 · 统计学');
  assert.equal(summary.submittedText, '已提交：数据分析实习生、产品运营实习生');
  assert.deepEqual(summary.tagGroups[0], { label: '求职意向', tags: ['数据分析', '产品运营'] });
  assert.ok(summary.tagGroups.some((group) => group.label === '核心技能' && group.tags.includes('SQL')));
  assert.ok(!summary.metaText.includes('电话'));
  assert.ok(!summary.metaText.includes('邮箱'));
});

test('resume summary does not show a placeholder target as a real tag', () => {
  const summary = buildResumeSummary({
    name: '求职者',
    headline: '哈尔滨华德学院 人力资源管理 本科',
    target: '求职意向待补充',
    skills: ['人事', '招聘'],
    languages: [],
    softSkills: [],
    experiences: [],
  });

  assert.equal(summary.submittedText, '求职意向待补充');
  assert.ok(!summary.tagGroups.some((group) => group.label === '求职意向'));
});

test('keeps all seeded jobs inside the same company', () => {
  assert.equal(COMPANY.name, '大卫德科技');
  assert.ok(JOBS.length >= 4);
  assert.deepEqual(new Set(JOBS.map((job) => job.company)), new Set([COMPANY.name]));
});

test('uses the final demo branding in static pages', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const jobHtml = await readFile(new URL('../job.html', import.meta.url), 'utf8');

  assert.ok(indexHtml.includes('@大卫德哈哈哈'));
  assert.ok(indexHtml.includes('./assets/avatar-davide.jpeg'));
  assert.ok(indexHtml.includes('id="open-admin-modal"'));
  assert.ok(indexHtml.includes('id="admin-job-dialog"'));
  assert.ok(indexHtml.includes('id="login-form"'));
  assert.ok(indexHtml.includes('id="logout-button"'));
  assert.ok(indexHtml.includes('id="auth-role-label"'));
  assert.ok(!indexHtml.includes('求职者视角'));
  assert.ok(!indexHtml.includes('HR 视角'));
  assert.ok(!indexHtml.includes('学生视角'));
  assert.ok(!indexHtml.includes('管理员视角'));
  assert.match(indexHtml, />\s*demo\s*</);
  assert.ok(!indexHtml.includes('许家齐'));
  assert.ok(!indexHtml.includes('同公司多岗位 Demo'));
  assert.ok(jobHtml.includes('大卫德科技岗位招聘详情'));
  assert.ok(jobHtml.includes('大卫德科技校园招聘'));
  assert.ok(!jobHtml.includes('星河科技'));
});

test('defines a mobile-first dashboard reading flow', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.match(css, /@media \(max-width: 760px\)[\s\S]*body\.dashboard-page[\s\S]*overflow: auto/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.dashboard-page \.app-shell[\s\S]*height: auto/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.dashboard-page \.workspace[\s\S]*display: flex/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.student-workspace \.job-panel[\s\S]*order: 1/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.student-workspace \.profile-panel[\s\S]*order: 2/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.student-workspace \.insight-panel[\s\S]*order: 3/);
});

test('supports HR candidate resume and match review in static markup', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const adminSummaryIndex = indexHtml.indexOf('class="score-card admin-summary-card"');
  const submittedJobsIndex = indexHtml.indexOf('id="submitted-job-list"');
  const resumeIndex = indexHtml.indexOf('id="admin-resume-document"');

  assert.ok(indexHtml.includes('id="admin-resume-document"'));
  assert.ok(indexHtml.includes('id="admin-match-title"'));
  assert.ok(indexHtml.includes('id="admin-match-formula"'));
  assert.ok(indexHtml.includes('id="admin-match-breakdown"'));
  assert.ok(indexHtml.includes('id="potential-summary"'));
  assert.ok(indexHtml.includes('id="match-dashboard-list"'));
  assert.ok(indexHtml.includes('id="composite-list"'));
  assert.ok(indexHtml.includes('class="score-explainer"'));
  assert.ok(indexHtml.includes('id="confidence-panel"'));
  assert.ok(indexHtml.includes('id="confidence-chain"'));
  assert.ok(indexHtml.includes('id="evidence-jd"'));
  assert.ok(indexHtml.includes('id="team-complement-list"'));
  assert.ok(indexHtml.includes('id="interview-question-list"'));
  assert.ok(indexHtml.includes('候选人简历'));
  assert.ok(indexHtml.includes('匹配结果与评分'));
  assert.ok(indexHtml.includes('动态能力标签'));
  assert.ok(indexHtml.includes('面试提问建议'));
  assert.ok(appJs.includes('name: selectCandidateDisplayName(profile, candidate.name)'));
  assert.ok(!appJs.includes('seededCandidates'));
  assert.ok(submittedJobsIndex > adminSummaryIndex);
  assert.ok(resumeIndex > submittedJobsIndex);
});

test('starts resume parsing from an upload-first empty state', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.ok(indexHtml.includes('id="parse-status" role="status" aria-live="polite" aria-atomic="true"'));
  assert.ok(indexHtml.includes('id="resume-picker-button"'));
  assert.ok(indexHtml.includes('id="sample-resume-button"'));
  assert.ok(indexHtml.includes('id="selected-file-name"'));
  assert.ok(indexHtml.includes('class="resume-empty-state"'));
  assert.ok(indexHtml.includes('上传 PDF 简历'));
  assert.ok(indexHtml.includes('简历摘要'));
  assert.ok(!indexHtml.includes('简历原文'));
  assert.ok(!indexHtml.includes('<p class="eyebrow">示例简历</p>'));
  assert.ok(!appJs.includes('renderResumeDocument();\nbootstrapSession();'));
  assert.ok(appJs.includes('renderResumePlaceholder'));
  assert.ok(appJs.includes('renderResumeExtractionFallback'));
  assert.ok(appJs.includes('submitResumeText'));
  assert.ok(appJs.includes('repairProfileFromRawText(latestProfile, rawText)'));
  assert.ok(appJs.includes('repairProfileFromRawText(payload.resume.profile, rawText)'));
  assert.ok(appJs.includes('{ showExperiences: false }'));
  assert.ok(!appJs.includes("heading.textContent = '解析文本';"));
  assert.match(css, /\.resume-upload-card\s*\{/);
  assert.match(css, /\.native-file-input\s*\{/);
  assert.match(css, /\.resume-empty-state\s*\{/);
});

test('renders HR candidate raw resume text and account admin workspace', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(indexHtml.includes('id="account-admin-workspace"'));
  assert.ok(indexHtml.includes('id="account-user-list"'));
  assert.ok(!indexHtml.includes('data-demo-email'));
  assert.ok(appJs.includes("state.mode = user.role === 'admin' ? 'account-admin'"));
  assert.ok(appJs.includes('candidate.rawText'));
  assert.ok(appJs.includes('renderAdminResume(candidate)'));
  assert.ok(appJs.includes('renderResumeDocumentFromText(candidate.rawText'));
  assert.ok(appJs.includes('refreshAccountUsers'));
});

test('keeps empty HR candidates empty and exposes resume download action', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.ok(appJs.includes("submitted.textContent = submittedJobs.length ? `已提交：${submittedJobs.join('、')}` : '尚未提交岗位';"));
  assert.ok(appJs.includes('elements.adminCandidateStatus.textContent = candidate.matchSummary'));
  assert.ok(appJs.includes('parseResumeText(rawText)'));
  assert.ok(appJs.includes('formatSafeResumeMeta'));
  assert.ok(!appJs.includes("meta.textContent = `${candidate.profile.gender ?? '未填写'} · ${candidate.school} · ${candidate.major}`;"));
  assert.ok(!appJs.includes("submittedJobIds: submittedJobIds.length ? submittedJobIds : ['data-analyst-intern']"));
  assert.ok(appJs.includes('candidate.resumeDownloadUrl'));
  assert.ok(appJs.includes('下载原简历'));
  assert.ok(appJs.includes('暂无候选人提交简历。'));
  assert.ok(html.includes('id="candidate-count" aria-live="polite"'));
  assert.ok(html.includes('id="admin-candidate-status" class="admin-status-pill" role="status" aria-live="polite"'));
  assert.match(css, /\.admin-resume-download\s*\{/);
});

test('surfaces a quick fit summary in HR candidate cards and status copy', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const matcherJs = await readFile(new URL('../src/matcher.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

  assert.ok(appJs.includes('buildAdminCandidateInsight'));
  assert.ok(appJs.includes('buildCandidateMatchSummary'));
  assert.ok(appJs.includes('candidate.matchSummary'));
  assert.ok(appJs.includes('buildCandidateFitHighlights'));
  assert.ok(appJs.includes('buildHrCandidateQueueSummary'));
  assert.ok(appJs.includes('resolveHrCandidateSelection'));
  assert.ok(appJs.includes('candidate-fit-tags'));
  assert.ok(appJs.includes('candidate-match-summary'));
  assert.ok(appJs.includes("name.id = `candidate-name-${candidate.id}`;"));
  assert.ok(appJs.includes("submitted.id = `candidate-submitted-${candidate.id}`;"));
  assert.ok(appJs.includes("button.setAttribute('aria-labelledby', name.id)"));
  assert.ok(appJs.includes("button.setAttribute('aria-describedby', [submitted.id, matchSummary.id, resumeSignals.id, fitHighlights.id].join(' '))"));
  assert.ok(appJs.includes("matchSummary.id = `candidate-match-summary-${candidate.id}`;"));
  assert.ok(appJs.includes("fitHighlights.id = `candidate-fit-highlights-${candidate.id}`;"));
  assert.ok(matcherJs.includes('最佳已投'));
  assert.ok(matcherJs.includes('推荐转看'));
  assert.ok(appJs.includes('elements.adminCandidateStatus.textContent = candidate.matchSummary'));
  assert.ok(appJs.includes("button.setAttribute('aria-pressed', String(candidate.id === state.selectedCandidateId))"));
  assert.ok(appJs.includes("button.setAttribute('aria-expanded', String(candidate.id === state.selectedCandidateId))"));
  assert.ok(appJs.includes("button.setAttribute('aria-controls', 'admin-candidate-panel')"));
  assert.ok(html.includes('id="admin-candidate-panel"'));
  assert.ok(html.includes('aria-labelledby="admin-candidate-name"'));
  assert.ok(html.includes('id="admin-candidate-highlights"'));
  assert.match(css, /\.candidate-match-summary\s*\{/);
  assert.match(css, /\.candidate-fit-tags\s*\{/);
  assert.match(css, /\.fit-chip\.gap\s*\{/);
});

test('removes duplicate workflow and low-value advice cards from student view', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');

  assert.ok(!indexHtml.includes('workflow-card'));
  assert.ok(!indexHtml.includes('workflow-best-fit'));
  assert.ok(!indexHtml.includes('workflow-steps'));
  assert.ok(!indexHtml.includes('匹配流程'));
  assert.ok(!indexHtml.includes('下一步动作'));
  assert.ok(!indexHtml.includes('求职建议报告'));
  assert.ok(!indexHtml.includes('final-report'));
});

test('separates student progress guidance from the job selector', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const workflowIndex = indexHtml.indexOf('id="workflow-checklist"');
  const dashboardIndex = indexHtml.indexOf('id="match-dashboard-list"');
  const priorityIndex = indexHtml.indexOf('id="priority-action-panel"');
  const explainerIndex = indexHtml.indexOf('class="score-explainer"');

  assert.ok(workflowIndex > -1);
  assert.ok(dashboardIndex > workflowIndex);
  assert.ok(priorityIndex > -1);
  assert.ok(explainerIndex > priorityIndex);
  assert.ok(!indexHtml.includes('<h2>快速切换</h2>'));
  assert.ok(appJs.includes('renderWorkflowChecklist()'));
  assert.ok(appJs.includes('renderPriorityActionPanel(selectedJob, analysis, advice)'));
  assert.match(css, /\.workflow-checklist\s*\{/);
  assert.match(css, /\.priority-action-panel\s*\{/);
});

test('connects student job applications to the score workspace and HR queue', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.ok(indexHtml.includes('id="application-action"'));
  assert.ok(indexHtml.indexOf('id="application-action"') > indexHtml.indexOf('id="score-ring"'));
  assert.ok(appJs.includes("apiRequest('/api/applications'"));
  assert.ok(appJs.includes("method: 'DELETE'"));
  assert.ok(appJs.includes('refreshStudentApplications'));
  assert.ok(appJs.includes('getApplicationForJob(analysis.job.id)'));
  assert.ok(appJs.includes("level.classList.add('applied')"));
  assert.ok(appJs.includes("title.textContent = '已投递给 HR'"));
  assert.ok(appJs.includes("button.textContent = isPending ?"));
  assert.match(css, /\.application-action\s*\{/);
  assert.match(css, /\.job-level\.applied\s*\{/);
});

test('keeps the student profile ordered like a resume summary', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const skillIndex = indexHtml.indexOf('<h3>核心技能</h3>');
  const potentialIndex = indexHtml.indexOf('<h3>动态能力标签</h3>');
  const preferenceIndex = indexHtml.indexOf('<h3>求职偏好</h3>');
  const languageIndex = indexHtml.indexOf('<h3>语言能力</h3>');
  const softSkillIndex = indexHtml.indexOf('<h3>软技能</h3>');

  assert.ok(skillIndex > -1);
  assert.ok(potentialIndex > skillIndex);
  assert.ok(preferenceIndex > potentialIndex);
  assert.ok(languageIndex > preferenceIndex);
  assert.ok(softSkillIndex > languageIndex);
  assert.ok(!indexHtml.includes('技能标签'));
  assert.ok(!indexHtml.includes('id="match-heatmap"'));
  assert.ok(!indexHtml.includes('id="reason-list"'));
  assert.ok(!indexHtml.includes('id="gap-list"'));
});

test('places score explanation directly under the main score summary', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const scoreSummaryIndex = indexHtml.indexOf('class="score-summary-row"');
  const scoreRingIndex = indexHtml.indexOf('id="score-ring"');
  const explainerIndex = indexHtml.indexOf('class="score-explainer"');
  const skillDetailIndex = indexHtml.indexOf('id="skill-detail-list"');

  assert.ok(scoreSummaryIndex > -1);
  assert.ok(scoreRingIndex > scoreSummaryIndex);
  assert.ok(explainerIndex > scoreRingIndex);
  assert.ok(skillDetailIndex > explainerIndex);
});

test('tightens repeated tag blocks and job detail spacing', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.match(css, /\.resume-section\s*\{[\s\S]*gap: 6px/);
  assert.ok(!appJs.includes('resume-skill-row'));
  assert.match(css, /\.profile-meta-grid\s*\+\s*\.profile-block\s*\{[\s\S]*margin-top: 18px/);
  assert.match(css, /a\.admin-job-item\s*\{[\s\S]*display: grid[\s\S]*gap: 10px/);
  assert.match(css, /\.job-detail-main\s*>\s*\.section-heading\.compact\s*\{[\s\S]*margin-bottom: 0/);
  assert.match(css, /\.score-explainer\s*\{/);
  assert.match(css, /\.evidence-link-panel\s*\{/);
  assert.match(css, /\.match-dashboard\s*\{/);
  assert.match(css, /\.job-signal-strip\s*\{/);
  assert.match(css, /\.dashboard-score-ring\s*\{[\s\S]*conic-gradient/);
  assert.match(css, /\.confidence-chain-item\.high \.confidence-dot\s*\{/);
  assert.match(css, /@keyframes workspaceFade/);
  assert.match(css, /@keyframes scoreBump/);
  assert.match(css, /@keyframes hlPulse/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.skill-detail-fields \.confidence-field\s*\{[\s\S]*display: flex/);
  assert.match(css, /\.team-gap\.matched\s*\{/);
  assert.match(css, /\.interview-question-item\s*\{/);
  assert.ok(!css.includes('.heatmap-cell {'));
});

test('keeps primary controls visible across pointer and keyboard states', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.match(css, /\.primary-button:hover:not\(:disabled\)/);
  assert.match(css, /\.secondary-button:hover:not\(:disabled\)/);
  assert.match(css, /\.primary-button:focus-visible,[\s\S]*outline-offset: 2px/);
  assert.match(css, /\.primary-button:active:not\(:disabled\)/);
  assert.match(css, /input::placeholder,[\s\S]*opacity: 1/);
});

test('grounds every seeded job in a complete job description', () => {
  assert.ok(JOBS.every((job) => job.description.length > 80));
  assert.ok(JOBS.every((job) => job.tags.length >= 4));
  assert.ok(JOBS.every((job) => job.salary));
  assert.ok(JOBS.every((job) => job.softSkills.length >= 2));
  assert.ok(JOBS.every((job) => job.languageRequirements.length >= 1));
  assert.ok(JOBS.every((job) => job.description.includes(job.tags[0])));
});

test('builds stable company job detail links for every seeded job', () => {
  const links = JOBS.map((job) => buildJobDetailUrl(job.id));

  assert.ok(links.every((link) => link.startsWith('./job.html?id=')));
  assert.ok(links.some((link) => link.includes('data-analyst-intern')));
  assert.equal(new Set(links).size, JOBS.length);
});

test('separates job card selection from company detail navigation', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(appJs.includes("const card = document.createElement('article');"));
  assert.ok(appJs.includes('function selectStudentJob(jobId)'));
  assert.ok(appJs.includes('state.selectedJobId = jobId;'));
  assert.ok(appJs.includes('renderMatchDashboard();'));
  assert.ok(appJs.includes('detailLink.href = buildJobDetailUrl(analysis.job.id);'));
  assert.ok(appJs.includes("detailLink.addEventListener('click', (event) => {"));
  assert.ok(appJs.includes('event.stopPropagation();'));
  assert.ok(!appJs.includes("const link = document.createElement('a');\n  link.className = analysis.job.id === state.selectedJobId ? 'job-card active' : 'job-card';"));
});

test('wires evidence highlighting and confidence-chain interactions', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(appJs.includes('document.createTreeWalker'));
  assert.ok(appJs.includes('hl-target'));
  assert.ok(appJs.includes('scrollIntoView'));
  assert.ok(appJs.includes('highlightEvidenceFocus(focus)'));
  assert.ok(appJs.includes('confidence-chain-item'));
  assert.ok(appJs.includes('node.title = item.confidenceReason;'));
  assert.ok(appJs.includes("elements.scoreRing.classList.add('score-bump')"));
});

test('finds a job by id with parsed JD fields preserved', () => {
  const job = findJobById('data-analyst-intern', JOBS);

  assert.equal(job.title, '数据分析实习生');
  assert.equal(job.salary, '220-280元/天');
  assert.ok(job.hardSkillRequirements.some((item) => item.name === 'SQL' && item.requiredLevel === '高级'));
  assert.ok(job.softSkills.includes('跨部门沟通'));
});

test('matches remote and online city aliases as remote-friendly preferences', () => {
  const profile = parseResumeText(`个人简历
姓名：程远
学校：浙江大学 计算机科学 本科
求职意向：AI 应用开发实习
城市偏好：线上 / 可远程
技能：Python、RAG`);
  const remoteJob = analyzeJobDescription({
    title: 'AI 应用开发实习生',
    city: '全国远程',
    description: '远程协作，使用 Python 和 RAG 开发求职匹配智能体。',
  });
  const breakdown = getScoreBreakdown(profile, remoteJob);
  const city = breakdown.find((item) => item.label === '地点匹配');

  assert.ok(profile.cityPreferences.includes('远程'));
  assert.equal(city.points, 10);
  assert.match(city.detail, /远程/);
});

test('matches hybrid city labels for either onsite or remote-friendly candidates', () => {
  const onsiteProfile = parseResumeText(`个人简历
姓名：林桥
学校：同济大学 软件工程 本科
城市偏好：上海
技能：JavaScript、React`);
  const remoteProfile = parseResumeText(`个人简历
姓名：周岚
学校：华东师范大学 数据科学 本科
城市偏好：可远程
技能：SQL、Python`);
  const hybridJob = analyzeJobDescription({
    title: 'AI 产品工程实习生',
    city: '',
    description: '工作地点：上海，可远程协作。负责 React 前端开发与 Python 数据处理。',
  });

  const onsiteCity = getScoreBreakdown(onsiteProfile, hybridJob).find((item) => item.label === '地点匹配');
  const remoteCity = getScoreBreakdown(remoteProfile, hybridJob).find((item) => item.label === '地点匹配');

  assert.equal(hybridJob.city, '上海/远程');
  assert.equal(onsiteCity.points, 10);
  assert.equal(remoteCity.points, 10);
  assert.match(onsiteCity.detail, /上海\/远程/);
});

test('treats WFH-style wording as a remote preference in resumes and admin JDs', () => {
  const profile = parseResumeText(`个人简历
姓名：许岚
学校：华东师范大学 数据科学 本科
城市偏好：WFH / 居家办公
技能：Python、SQL`);
  const remoteJob = analyzeJobDescription({
    title: '数据策略实习生',
    city: '',
    description: 'Base：work from home。负责 SQL 数据分析与 Python 报表自动化。',
  });
  const city = getScoreBreakdown(profile, remoteJob).find((item) => item.label === '地点匹配');

  assert.ok(profile.cityPreferences.includes('远程'));
  assert.equal(remoteJob.city, '远程');
  assert.equal(city.points, 10);
});

test('parses JD text into compensation, hard skills, soft skills, and language requirements', () => {
  const parsed = parseJobDescription(JOBS[0].description);
  const sql = parsed.hardSkillRequirements.find((item) => item.name === 'SQL');

  assert.equal(parsed.salary, '220-280元/天');
  assert.equal(sql.requiredLevel, '高级');
  assert.ok(parsed.redLines.some((item) => item.name === 'SQL'));
  assert.ok(parsed.compositeCapabilities.some((item) => item.name === '数据驱动增长'));
  assert.ok(parsed.implicitRequirements.includes('数据驱动增长'));
  assert.ok(parsed.softSkills.includes('跨部门沟通'));
  assert.ok(parsed.languageRequirements.includes('英语 CET-6'));
});

test('parses monthly salary ranges with bonus-month suffixes from admin JDs', () => {
  const parsed = parseJobDescription('薪资：15 - 20 K/月 · 14薪；负责 SQL 看板与用户分析。');
  const job = analyzeJobDescription({
    title: '商业分析实习生',
    city: '上海',
    description: '薪酬: 15 - 20 K/月 · 14薪；要求 SQL、Excel，支持业务复盘。',
  });

  assert.equal(parsed.salary, '15-20K/月·14薪');
  assert.equal(job.salary, '15-20K/月·14薪');
});

test('parses bonus-month salary suffixes written with multiplication symbols', () => {
  const parsed = parseJobDescription('薪资：15 - 20 K/月 * 14薪；负责 SQL 看板与用户分析。');
  const job = analyzeJobDescription({
    title: '商业分析实习生',
    city: '上海',
    description: '薪酬: 18 - 22 K/月 × 13薪；要求 SQL、Excel，支持经营分析与周报复盘。',
  });

  assert.equal(parsed.salary, '15-20K/月·14薪');
  assert.equal(job.salary, '18-22K/月·13薪');
});

test('parses annual salary ranges from admin JDs', () => {
  const parsed = parseJobDescription('薪酬：20 - 30 万/年，负责商业分析报表与管理层复盘。');
  const job = analyzeJobDescription({
    title: '商业分析实习生',
    city: '上海',
    description: '薪资：20 - 30 万/年，要求 SQL、Excel，支持经营分析与周报复盘。',
  });

  assert.equal(parsed.salary, '20-30万/年');
  assert.equal(job.salary, '20-30万/年');
});

test('parses salary ranges written with Chinese or typographic separators', () => {
  const chineseRange = parseJobDescription('薪资：15K至20K/月，负责 SQL 数据分析。');
  const typographicRange = parseJobDescription('薪酬：18K–22K/月，要求 Excel 和商业分析。');

  assert.equal(chineseRange.salary, '15K-20K/月');
  assert.equal(typographicRange.salary, '18K-22K/月');
});

test('parses comprehensive monthly salary formats from admin JDs', () => {
  const parsed = parseJobDescription('综合薪资：1.5 - 2 万/月，负责招聘数据整理与流程跟进。');
  const job = analyzeJobDescription({
    title: 'HR 运营实习生',
    city: '上海',
    description: '薪资待遇: 8000 - 12000 元/月，要求 Office、文档写作和招聘协作。',
  });

  assert.equal(parsed.salary, '1.5-2万/月');
  assert.equal(job.salary, '8000-12000元/月');
});

test('parses K-style salary ranges when each bound repeats the unit or currency symbol', () => {
  const parsed = parseJobDescription('薪资：¥15K - ¥20K/月，负责经营分析和周报复盘。');
  const job = analyzeJobDescription({
    title: '商业分析实习生',
    city: '上海',
    description: '薪酬：￥18K-￥22K/月 · 13薪，要求 SQL、Excel，支持业务复盘。',
  });

  assert.equal(parsed.salary, '15K-20K/月');
  assert.equal(job.salary, '18K-22K/月·13薪');
});

test('parses bonus-month suffixes when they are written after commas or plain spaces', () => {
  const commaSeparated = parseJobDescription('薪酬：15K-20K/月，另有14薪，支持经营分析与周报复盘。');
  const spaceSeparated = analyzeJobDescription({
    title: '经营分析实习生',
    city: '上海',
    description: '综合薪资：18K-22K/月 13薪，要求 SQL、Excel，支持业务复盘。',
  });

  assert.equal(commaSeparated.salary, '15K-20K/月·14薪');
  assert.equal(spaceSeparated.salary, '18K-22K/月·13薪');
});

test('infers admin-added job city from JD text when the city field is empty', () => {
  const job = analyzeJobDescription({
    title: 'AI 产品实习生',
    city: '',
    description: '工作地点：深圳。负责 AI 求职智能体需求分析，使用 SQL 复盘用户转化。',
  });
  const remoteJob = analyzeJobDescription({
    title: '远程增长运营实习生',
    city: '',
    description: '地点：可远程。负责用户增长活动复盘，使用 SQL 分析转化漏斗。',
  });

  assert.equal(job.city, '深圳');
  assert.equal(remoteJob.city, '远程');
});

test('builds potential, composite capability, and heatmap outputs', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const potential = buildPotentialAnalysis(STUDENT_PROFILE);
  const composites = buildCompositeCapabilityDetails(STUDENT_PROFILE, targetJob);
  const heatmap = buildMatchHeatmap(STUDENT_PROFILE, targetJob);

  assert.ok(potential.score >= 70);
  assert.ok(potential.signals.length >= 3);
  assert.ok(composites.some((item) => item.name === '数据驱动增长' && item.matched));
  assert.equal(heatmap.length, 6);
  assert.ok(heatmap.every((item) => item.intensity >= 0 && item.intensity <= 100));
  assert.ok(heatmap.every((item) => !item.level.includes('待补')));
});

test('runs evidence confidence shadow checks and evidence trace linking', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const shallowProfile = {
    name: '标签型候选人',
    skills: ['SQL'],
    experiences: [],
    cityPreferences: ['上海'],
    languages: [],
    softSkills: [],
    interests: [],
  };
  const summary = buildEvidenceConfidenceSummary(shallowProfile, targetJob);
  const sql = summary.details.find((item) => item.name === 'SQL');
  const trace = buildEvidenceTrace(STUDENT_PROFILE, targetJob, 'SQL');

  assert.ok(summary.adjustedItems.some((item) => item.name === 'SQL'));
  assert.ok(sql.score < sql.baseScore);
  assert.ok(sql.confidenceReason.includes('评分已适度下调'));
  assert.ok(!summary.summary.includes('影子校验'));
  assert.ok(trace.jdText.includes('SQL'));
  assert.ok(trace.resumeText.includes('SQL'));
});

test('builds HR team complement, cross-role recommendations, and interview questions', () => {
  const candidate = CANDIDATES.find((item) => item.id === 'davide');
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const complement = buildTeamComplement(candidate);
  const recommendations = buildCrossRoleRecommendations(candidate, JOBS);
  const questions = buildInterviewQuestions(candidate, targetJob);

  assert.ok(complement.score > 0);
  assert.ok(complement.matchedGaps.length >= 1);
  assert.ok(recommendations.length >= 1);
  assert.ok(recommendations[0].reason.includes('跨界依据'));
  assert.ok(questions.length >= 1);
  assert.ok(questions[0].question.includes('请'));
});

test('analyzes an admin-added job description into required capabilities', () => {
  const job = analyzeJobDescription({
    title: '增长运营实习生',
    city: '上海',
    description:
      '负责用户增长活动复盘，使用 SQL 分析转化漏斗，完成用户分层和 A/B测试，沉淀数据看板。',
  });

  assert.equal(job.company, COMPANY.name);
  assert.ok(job.tags.includes('SQL'));
  assert.ok(job.tags.includes('用户分层'));
  assert.ok(job.tags.includes('A/B测试'));
  assert.ok(job.responsibilities.includes('用户增长'));
});

test('breaks the match score into explainable dimensions', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const analysis = analyzeJobFit(STUDENT_PROFILE, targetJob);
  const breakdown = getScoreBreakdown(STUDENT_PROFILE, targetJob);
  const total = breakdown.reduce((sum, item) => sum + item.points, 0);
  const softSkill = breakdown.find((item) => item.label === '软技能匹配');
  const language = breakdown.find((item) => item.label === '语言要求');

  assert.equal(total, analysis.score);
  assert.deepEqual(
    breakdown.map((item) => item.label),
    ['硬技能匹配', '软技能匹配', '语言要求', '经历证据', '地点匹配', '兴趣方向'],
  );
  assert.ok(softSkill.points > 0);
  assert.equal(language.points, 5);
  assert.equal(language.max, 5);
  assert.ok(breakdown.every((item) => item.points <= item.max));
});

test('explains individual skill scoring with JD requirement and resume evidence', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const details = getSkillMatchDetails(STUDENT_PROFILE, targetJob);
  const explanation = buildScoreExplanation(STUDENT_PROFILE, targetJob);
  const sql = details.find((item) => item.name === 'SQL');
  const python = details.find((item) => item.name === 'Python');
  const tableau = details.find((item) => item.name === 'Tableau');

  assert.equal(sql.jdRequirement, '高级');
  assert.equal(sql.resumeLevel, '中级');
  assert.equal(sql.score, 8);
  assert.equal(python.resumeLevel, '高级');
  assert.equal(python.score, 10);
  assert.ok(tableau.resumeEvidence.includes('定位到'));
  assert.ok(tableau.sourceText.includes('技能区'));
  assert.ok(tableau.sourceText.includes('项目/经历'));
  assert.ok(explanation.formula.includes('硬技能匹配'));
  assert.ok(explanation.formula.includes('软技能匹配'));
  assert.ok(!explanation.formula.includes('/50'));
  assert.ok(!explanation.formula.includes('/10'));
  assert.equal(explanation.skillDetails.length, targetJob.tags.length);
});

test('uses gentler match language without weak-evidence wording', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const analysis = analyzeJobFit(STUDENT_PROFILE, targetJob);
  const explanation = buildScoreExplanation(STUDENT_PROFILE, targetJob);
  const combinedText = [
    ...analysis.reasons,
    ...explanation.breakdown.map((item) => item.detail),
  ].join(' ');

  assert.ok(!combinedText.includes('证据较弱'));
  assert.ok(!combinedText.includes('证据不足'));
  assert.ok(!combinedText.includes('分项证据 50/50'));
  assert.ok(!combinedText.includes('满足 英语 CET-6'));
  assert.ok(!combinedText.includes('CET-6'));
});

test('keeps language requirements out of compact job summary metadata', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(appJs.includes('elements.selectedJobMeta.textContent = `${selectedJob.city} · ${selectedJob.salary}`;'));
  assert.ok(!appJs.includes('selectedJobMeta.textContent = `${selectedJob.city} · ${selectedJob.salary} ·'));
});

test('explains soft skill matches with resume and activity evidence', () => {
  const targetJob = JOBS.find((job) => job.id === 'product-ops-intern');
  const details = buildSoftSkillMatchDetails(STUDENT_PROFILE, targetJob);
  const communication = details.find((item) => item.name === '跨部门沟通');
  const projectPush = details.find((item) => item.name === '项目推进');

  assert.equal(communication.matched, true);
  assert.ok(communication.resumeEvidence.includes('软技能区'));
  assert.equal(projectPush.matched, true);
  assert.ok(projectPush.resumeEvidence.includes('组织 4 场数据分析工作坊'));
  assert.ok(projectPush.resumeEvidence.includes('活动经历加分'));
});

test('summarizes the student-facing AI workflow from parsed resume and JD data', () => {
  const summary = buildStudentWorkflowSummary(STUDENT_PROFILE, JOBS);

  assert.equal(summary.steps.length, 3);
  assert.ok(summary.steps[0].value.includes(`${STUDENT_PROFILE.skills.length}`));
  assert.ok(summary.steps[1].value.includes(`${JOBS.length}`));
  assert.ok(summary.steps[2].value.includes('硬技能'));
  assert.ok(summary.bestFit.includes('数据分析实习生'));
});

test('keeps the company job detail page free of candidate scoring content', async () => {
  const html = await readFile(new URL('../job.html', import.meta.url), 'utf8');
  const productSystemWord = ['系', '统'].join('');

  assert.ok(!html.includes('简历分析'));
  assert.ok(!html.includes('简历画像'));
  assert.ok(!html.includes('匹配分'));
  assert.ok(!html.includes('detail-score-ring'));
  assert.ok(!html.includes('detail-student-name'));
  assert.ok(!html.includes('AI 求职智能匹配智能体'));
  assert.ok(!html.includes(productSystemWord));
  assert.ok(!html.includes('JD 分析'));
  assert.ok(!html.includes('detail-jd-analysis'));
});

test('builds tailored resume snippets for different target roles', () => {
  const dataJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const productJob = JOBS.find((job) => job.id === 'product-ops-intern');
  const dataSnippet = buildTailoredResumeSnippet(STUDENT_PROFILE, dataJob);
  const productSnippet = buildTailoredResumeSnippet(STUDENT_PROFILE, productJob);

  assert.ok(dataSnippet.includes('转化漏斗'));
  assert.ok(dataSnippet.includes('Tableau'));
  assert.ok(productSnippet.includes('活动复盘'));
  assert.notEqual(dataSnippet, productSnippet);
});

test('caps the score when a required qualification has no resume evidence', () => {
  const profile = parseResumeText(`李准
求职意向：数据分析实习
城市偏好：上海
技能：SQL、Python、Excel
软技能：跨部门沟通、结构化表达、业务敏感度
经历：使用 SQL 和 Python 分析业务数据并向运营团队汇报。`);
  const job = analyzeJobDescription({
    title: '数据分析实习生',
    city: '上海',
    description: '必须熟练使用 SQL、Python 和 Tableau；具备 Excel 经验优先。要求跨部门沟通和结构化表达。',
  });
  const analysis = analyzeJobFit(profile, job);
  const explanation = buildScoreExplanation(profile, job);
  const ledger = buildRequirementLedger(profile, job);

  assert.ok(ledger.some((item) => item.name === 'Tableau' && item.priority === 'required' && item.status === 'not_evidenced'));
  assert.ok(ledger.some((item) => item.name === 'Excel' && item.priority === 'preferred'));
  assert.ok(analysis.score <= 74);
  assert.equal(analysis.score, explanation.total);
  assert.ok(explanation.scoreCap?.reason.includes('Tableau'));
});

test('keeps nearby required and preferred JD phrases separate', () => {
  const job = analyzeJobDescription({
    title: '数据产品实习生',
    city: '上海',
    description: '必须熟练使用 SQL 和 Excel，优先掌握 Tableau。',
  });
  const priorities = Object.fromEntries(job.hardSkillRequirements.map((item) => [item.name, item.priority]));
  assert.equal(priorities.SQL, 'required');
  assert.equal(priorities.Excel, 'required');
  assert.equal(priorities.Tableau, 'preferred');
});

test('scores project evidence lower when skills only appear in a skills list', () => {
  const targetJob = JOBS.find((job) => job.id === 'data-analyst-intern');
  const listOnly = parseResumeText('王同学\n核心技能：SQL、Python、Tableau、转化漏斗、A/B测试\n城市偏好：上海');
  const withExperience = parseResumeText('王同学\n核心技能：SQL、Python、Tableau、转化漏斗、A/B测试\n城市偏好：上海\n项目经历：使用 SQL、Python 和 Tableau 完成转化漏斗与 A/B测试分析。');
  const listOnlyEvidence = getScoreBreakdown(listOnly, targetJob).find((item) => item.label === '经历证据');
  const withExperienceEvidence = getScoreBreakdown(withExperience, targetJob).find((item) => item.label === '经历证据');

  assert.ok(listOnlyEvidence.points < withExperienceEvidence.points);
});

test('builds recruiter-facing candidate routing insights', () => {
  const candidate = CANDIDATES.find((item) => item.id === 'davide');
  const insight = buildAdminCandidateInsight(candidate, JOBS);
  const combinedText = [
    insight.screeningRecommendation,
    insight.routingRecommendation,
    ...insight.submittedJobs.map((item) => item.title),
    ...insight.suggestedJobs.map((item) => item.title),
  ].join(' ');

  assert.ok(insight.submittedJobs.length >= 2);
  assert.ok(insight.suggestedJobs.length >= 1);
  assert.ok(insight.screeningRecommendation.includes('初筛'));
  assert.ok(combinedText.includes('数据分析实习生'));
  assert.ok(!combinedText.includes('优先投递'));
  assert.ok(!combinedText.includes('简历优化'));
});

test('builds recruiter-facing screening guidance for upload-only high-potential resumes', () => {
  const candidate = {
    ...CANDIDATES.find((item) => item.id === 'davide'),
    id: 'upload-only-high-potential-guidance',
    submittedJobIds: [],
  };
  const insight = buildAdminCandidateInsight(candidate, JOBS);

  assert.equal(insight.submittedJobs.length, 0);
  assert.ok(insight.suggestedJobs.length > 0);
  assert.match(insight.screeningRecommendation, /建议联系候选人补投递/);
  assert.match(insight.screeningRecommendation, /数据分析实习生/);
});

test('sorts HR candidates by strongest submitted fit for review order', () => {
  const ordered = sortHrCandidatesForReview(CANDIDATES, JOBS);

  // Interest in 商业分析 no longer doubles as a second hard-skill mention.
  const submittedScores = ordered.map((item) => buildAdminCandidateInsight(item, JOBS).submittedJobs[0].score);
  assert.deepEqual(submittedScores, [81, 81, 65]);
  assert.deepEqual(
    ordered.map((item) => item.id),
    ['davide', 'li-ruohan', 'wang-ziang'],
  );
});

test('keeps submitted candidates ahead of upload-only resumes in HR review order', () => {
  const uploadOnly = {
    ...CANDIDATES.find((item) => item.id === 'davide'),
    id: 'upload-only-top-match',
    name: '高匹配待投递',
    submittedJobIds: [],
  };
  const submitted = {
    ...CANDIDATES.find((item) => item.id === 'wang-ziang'),
    id: 'submitted-lower-match',
    name: '已投递候选人',
    submittedJobIds: ['hr-generalist-intern'],
  };

  const ordered = sortHrCandidatesForReview([uploadOnly, submitted], JOBS);

  assert.deepEqual(
    ordered.map((item) => item.id),
    ['submitted-lower-match', 'upload-only-top-match'],
  );
});

test('preserves the selected HR candidate when refreshed data still contains them', () => {
  const ordered = sortHrCandidatesForReview(CANDIDATES, JOBS);

  assert.equal(resolveHrCandidateSelection(ordered, 'davide'), 'davide');
  assert.equal(resolveHrCandidateSelection(ordered, 'missing-id'), ordered[0].id);
  assert.equal(resolveHrCandidateSelection([], 'davide'), '');
});

test('summarizes the HR review queue by submitted and upload-only candidates', () => {
  assert.equal(buildHrCandidateQueueSummary([]), '0 人');
  assert.equal(buildHrCandidateQueueSummary(CANDIDATES), '3 人 · 已投递 3 · 高匹配 2');

  const mixed = [
    ...CANDIDATES,
    {
      ...CANDIDATES[0],
      id: 'upload-only',
      submittedJobIds: [],
    },
  ];
  assert.equal(buildHrCandidateQueueSummary(mixed), '4 人 · 已投递 3 · 高匹配 2 · 待分流 1 · 高潜待分流 1');
  assert.equal(
    buildHrCandidateQueueSummary(
      mixed.map((candidate) => ({
        ...candidate,
        submittedJobIds: [],
      })),
    ),
    '4 人 · 待分流 4 · 高潜 3',
  );

  const unrelatedJobs = JOBS.map((job) => ({
    ...job,
    description: '负责档案整理、会务支持和访客接待，不要求 SQL、Python、Tableau 或数据分析经历。',
    tags: ['档案整理', '会务支持'],
    preferredSkills: [],
  }));
  assert.equal(buildHrCandidateQueueSummary(CANDIDATES, unrelatedJobs), '3 人 · 已投递 3');
});

test('filters the HR review queue by search text and review stage', () => {
  const nativePdfCandidate = {
    ...CANDIDATES[0],
    id: 'candidate-native-pdf-filter-test',
    name: '原生文本候选人',
    email: 'native-pdf@example.com',
    fileName: 'native.pdf',
    textSource: 'pdf-text',
    submittedJobIds: [],
    extractionWarning: '',
  };
  const openAiOcrCandidate = {
    ...CANDIDATES[0],
    id: 'candidate-openai-ocr-filter-test',
    name: '全量 OCR 候选人',
    email: 'openai-ocr@example.com',
    fileName: 'ocr.pdf',
    textSource: 'openai-ocr',
    submittedJobIds: [],
    extractionWarning: '',
  };
  const uploadOnlyCandidate = {
    ...CANDIDATES[0],
    id: 'candidate-upload-only-filter-test',
    name: '林搜索',
    email: 'lin-search@example.com',
    fileName: 'lin-search.pdf',
    textSource: 'pdf-text-fallback',
    submittedJobIds: [],
    extractionWarning: 'OCR 输出中仍有错字，需要人工复核。',
    profile: {
      ...CANDIDATES[0].profile,
      skills: [...CANDIDATES[0].profile.skills, 'Rust'],
    },
  };
  const candidates = [...CANDIDATES, nativePdfCandidate, openAiOcrCandidate, uploadOnlyCandidate];

  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'Rust' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.ok(
    filterHrCandidatesForReview(candidates, JOBS, { query: '数据分析实习生' }).some(
      (candidate) => candidate.submittedJobIds.includes('data-analyst-intern'),
    ),
  );
  assert.ok(
    filterHrCandidatesForReview(candidates, JOBS, { query: '浙江大学' }).some(
      (candidate) => candidate.id === 'li-ruohan',
    ),
  );
  assert.ok(
    filterHrCandidatesForReview(candidates, JOBS, { query: '大卫德科技' }).some(
      (candidate) => candidate.submittedJobIds.includes('data-analyst-intern'),
    ),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '竞品市场研究案例' }).map((candidate) => candidate.id),
    ['li-ruohan'],
  );
  assert.ok(filterHrCandidatesForReview(candidates, JOBS, { query: '最佳已投' }).length > 0);
  assert.ok(filterHrCandidatesForReview(candidates, JOBS, { query: '待补' }).length > 0);
  assert.ok(filterHrCandidatesForReview(candidates, JOBS, { query: '进入初筛' }).length > 0);
  assert.ok(filterHrCandidatesForReview(candidates, JOBS, { query: '建议转推荐至' }).length > 0);
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR 回退' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'PDF 文本提取保底' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  const nativePdfQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: '原生 PDF 文本' }).map((candidate) => candidate.id);
  assert.ok(nativePdfQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfEnglishQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: 'Native PDF Text' }).map((candidate) => candidate.id);
  assert.ok(nativePdfEnglishQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfEnglishQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfEnglishQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfAliasQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: 'native-pdf' }).map((candidate) => candidate.id);
  assert.ok(nativePdfAliasQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfAliasQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfAliasQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfExtractionQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: 'PDF Text Extraction' }).map((candidate) => candidate.id);
  assert.ok(nativePdfExtractionQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfExtractionQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfExtractionQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfEnglishAliasQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: 'Native PDF Extraction' }).map((candidate) => candidate.id);
  assert.ok(nativePdfEnglishAliasQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfEnglishAliasQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfEnglishAliasQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfChineseAliasQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: '原生 PDF 提取' }).map((candidate) => candidate.id);
  assert.ok(nativePdfChineseAliasQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfChineseAliasQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfChineseAliasQueryIds.includes(uploadOnlyCandidate.id));
  const nativePdfResumeAliasQueryIds = filterHrCandidatesForReview(candidates, JOBS, { query: 'Native PDF Resume' }).map((candidate) => candidate.id);
  assert.ok(nativePdfResumeAliasQueryIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfResumeAliasQueryIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfResumeAliasQueryIds.includes(uploadOnlyCandidate.id));
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'lin-search@example.com' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'lin-search.pdf' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OpenAI OCR 提取' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OpenAI OCR Extraction' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OpenAI OCR Text' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'AI OCR 提取' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR Extraction' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'PDF Text Fallback' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR fallback' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR 保底' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'PDF 保底提取' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'ocr-fallback' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'manual review' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'needs review' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '人工复核' }).map((candidate) => candidate.id),
    ['wang-ziang', uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '人工审核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '待人工复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR 复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'OCR Warning' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'review required' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '需复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.ok(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'submitted' }).every(
      (candidate) => candidate.submittedJobIds.length > 0,
    ),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'unsubmitted' }).map((candidate) => candidate.id),
    [nativePdfCandidate.id, openAiOcrCandidate.id, uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '已提交' }).map((candidate) => candidate.id),
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'submitted' }).map((candidate) => candidate.id),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '未投递' }).map((candidate) => candidate.id),
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'unsubmitted' }).map((candidate) => candidate.id),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'high-potential-unsubmitted' }).map((candidate) => candidate.id),
    [nativePdfCandidate.id, openAiOcrCandidate.id, uploadOnlyCandidate.id],
  );
  for (const stage of ['高潜待投递', ' 高潜待投递 ', '高潜未申请', '高潜待申请', 'high potential not applied', ' HIGH_POTENTIAL_NOT_APPLIED ']) {
    assert.deepEqual(
      filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id),
      [nativePdfCandidate.id, openAiOcrCandidate.id, uploadOnlyCandidate.id],
    );
  }
  assert.ok(filterHrCandidatesForReview(candidates, JOBS, { stage: 'strong' }).length > 0);
  const nativePdfStageIds = filterHrCandidatesForReview(candidates, JOBS, { stage: 'native-pdf' }).map((candidate) => candidate.id);
  assert.ok(nativePdfStageIds.includes(nativePdfCandidate.id));
  assert.ok(!nativePdfStageIds.includes(openAiOcrCandidate.id));
  assert.ok(!nativePdfStageIds.includes(uploadOnlyCandidate.id));
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'openai-ocr' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'ocr-fallback' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: ' 待分流 ' }).map((candidate) => candidate.id),
    [nativePdfCandidate.id, openAiOcrCandidate.id, uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'high_potential' }).map((candidate) => candidate.id),
    [nativePdfCandidate.id, openAiOcrCandidate.id, uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '高潜未投递' }).map((candidate) => candidate.id),
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'high-potential-unsubmitted' }).map((candidate) => candidate.id),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '高匹配' }).map((candidate) => candidate.id),
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'strong' }).map((candidate) => candidate.id),
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'pdf_text' }).map((candidate) => candidate.id),
    nativePdfStageIds,
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'Native PDF Text' }).map((candidate) => candidate.id),
    nativePdfStageIds,
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '原生 PDF 提取' }).map((candidate) => candidate.id),
    nativePdfStageIds,
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'Native PDF Resume' }).map((candidate) => candidate.id),
    nativePdfStageIds,
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'OpenAI OCR 提取' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'AI OCR 提取' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'OpenAI OCR Extraction' }).map((candidate) => candidate.id),
    [openAiOcrCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'PDF 文本提取保底' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'OCR 保底' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'PDF 保底提取' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'PDF Text Fallback' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'OCR warning' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'manual-review' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'needs review' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '人工复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: 'OCR 复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { stage: '需复核' }).map((candidate) => candidate.id),
    [uploadOnlyCandidate.id],
  );
});

test('searches HR candidates across lower-ranked suggested roles beyond the top two recommendations', () => {
  const jobs = [
    analyzeJobDescription({
      title: '数据分析实习生',
      company: '甲公司',
      city: '上海',
      description: '薪资：15K-20K/月。要求 SQL、Python。',
    }),
    analyzeJobDescription({
      title: '产品运营实习生',
      company: '乙公司',
      city: '上海',
      description: '薪资：15K-20K/月。要求 SQL、问卷调研。',
    }),
    analyzeJobDescription({
      title: '商业分析实习生',
      company: '丙公司',
      city: '杭州',
      description: '薪资：15K-20K/月。要求 SQL、Excel。',
    }),
  ];
  const candidate = {
    id: 'candidate-third-suggestion-search',
    name: '王同学',
    email: 'wang@example.com',
    fileName: 'wang.pdf',
    submittedJobIds: [],
    profile: parseResumeText(`王同学
求职意向：数据分析 / 产品运营 / 商业分析实习
教育背景：慕尼黑工业大学 统计学
核心技能：SQL、Python、Excel、Tableau、市场研究、问卷调研、转化漏斗、A/B测试、用户访谈、商业分析
项目经历：使用 SQL、Python 和 Tableau 完成转化漏斗分析，做过问卷调研、市场研究和用户访谈。`),
  };

  assert.deepEqual(
    filterHrCandidatesForReview([candidate], jobs, { query: '商业分析实习生' }).map((item) => item.id),
    [candidate.id],
  );
  assert.deepEqual(
    filterHrCandidatesForReview([candidate], jobs, { query: '丙公司' }).map((item) => item.id),
    [candidate.id],
  );
});

test('adds accessible HR candidate search and stage filters to the workspace', async () => {
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.ok(indexHtml.includes('id="hr-candidate-search"'));
  assert.ok(indexHtml.includes('id="hr-candidate-stage"'));
  assert.ok(indexHtml.includes('只看高匹配'));
  assert.ok(indexHtml.includes('只看高潜待分流'));
  assert.ok(indexHtml.includes('只看原生 PDF 文本'));
  assert.ok(indexHtml.includes('只看 OpenAI OCR'));
  assert.ok(indexHtml.includes('只看 OCR 回退'));
  assert.ok(appJs.includes('filterHrCandidatesForReview(state.candidates'));
  assert.ok(appJs.includes('没有符合当前筛选条件的候选人。'));
  assert.ok(appJs.includes('elements.adminCandidatePanel.hidden = !candidate'));
  assert.match(css, /\.candidate-filter-bar\s*\{/);
});

test('shows resume extraction signals in HR candidate cards', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.ok(appJs.includes('candidate.textSource ?? \'pdf-text\''));
  assert.ok(appJs.includes('candidate.extractionWarning ?? \'\''));
  assert.ok(appJs.includes('candidate-resume-signals'));
  assert.ok(appJs.includes("getResumeExtractionLabel(candidate.textSource ?? 'pdf-text')"));
  assert.ok(appJs.includes('OCR 回退'));
  assert.ok(appJs.includes("chip.title = candidate.extractionWarning"));
  assert.ok(appJs.includes("chip.setAttribute('aria-label', `OCR 回退：${candidate.extractionWarning}`)"));
  assert.ok(appJs.includes('prependResumeExtractionNote'));
  assert.match(css, /\.resume-signal-note\s*\{/);
  assert.match(css, /\.fit-chip\.warning\s*\{/);
  assert.match(css, /\.candidate-resume-signals\s*\{/);
});

test('builds an HR candidate summary with score and strongest evidence', () => {
  const candidate = CANDIDATES.find((item) => item.id === 'davide');
  const summary = buildCandidateMatchSummary(candidate, JOBS);

  assert.equal(summary, '最佳已投：数据分析实习生 81分 · 强项：SQL');
});

test('builds compact HR fit highlights from matched tags and top gaps', () => {
  const candidate = CANDIDATES.find((item) => item.id === 'davide');
  const highlights = buildCandidateFitHighlights(candidate, JOBS);

  assert.ok(highlights.length >= 2);
  assert.ok(highlights.length <= 3);
  assert.ok(highlights.some((item) => item.type === 'match'));
  assert.ok(highlights.every((item) => item.label));
  assert.ok(highlights.some((item) => item.label.includes('待补')));
});

test('defines a guarded Cloudflare visit log backend', async () => {
  const middleware = await readFile(new URL('../functions/_middleware.js', import.meta.url), 'utf8');
  const adminPage = await readFile(new URL('../functions/admin/visits.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const wrangler = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');

  assert.ok(wrangler.includes('binding = "VISITS_DB"'));
  assert.ok(wrangler.includes('database_name = "offermate_visits"'));
  assert.ok(schema.includes('CREATE TABLE IF NOT EXISTS visit_logs'));
  assert.ok(schema.includes('visited_at TEXT NOT NULL'));
  assert.ok(schema.includes('ip TEXT NOT NULL'));
  assert.ok(schema.includes('visitor_cipher TEXT'));
  assert.ok(middleware.includes("request.headers.get('cf-connecting-ip')"));
  assert.ok(middleware.includes('encryptText'));
  assert.ok(middleware.includes("ip = '[encrypted]'"));
  assert.ok(middleware.includes('visitor_cipher'));
  assert.ok(middleware.includes('query_present'));
  assert.ok(middleware.includes('ensureVisitLogSchema'));
  assert.ok(middleware.includes('CREATE TABLE IF NOT EXISTS visit_logs'));
  assert.ok(middleware.includes("url.pathname.startsWith('/admin/')"));
  assert.ok(middleware.includes('PRIVATE_FILE_PATTERN'));
  assert.ok(middleware.includes("'/wrangler.toml'"));
  assert.ok(middleware.includes('src\\/backend'));
  assert.ok(adminPage.includes('VISIT_ADMIN_TOKEN'));
  assert.ok(adminPage.includes('decryptText'));
  assert.ok(adminPage.includes('decryptVisitorRow'));
  assert.ok(adminPage.includes('WWW-Authenticate'));
  assert.ok(adminPage.includes('OfferMate 访问记录'));
  assert.ok(!middleware.includes('localStorage'));
  assert.ok(!middleware.includes('clipboard'));
  assert.ok(!middleware.includes('canvas'));
  assert.ok(!middleware.includes('fingerprint'));
});

test('labels admin-added jobs with the HR source instead of a stale admin source', () => {
  const job = analyzeJobDescription({
    title: '增长运营实习生',
    city: '上海',
    description: '薪资：180-230元/天。使用 SQL 分析转化漏斗，完成用户分层和 A/B 测试。',
  });

  assert.equal(job.source, 'hr');
});

test('admin login refresh path includes job loading', () => {
  assert.deepEqual(refreshActionsForRole('admin'), ['jobs', 'accounts']);
  assert.deepEqual(refreshActionsForRole('hr'), ['jobs', 'candidates']);
  assert.deepEqual(refreshActionsForRole('student'), ['jobs', 'history', 'applications']);
  assert.deepEqual(refreshActionsForRole(null), []);
  assert.deepEqual(refreshActionsForRole('unknown'), []);
});

test('job detail fetch distinguishes success, not-found, and error states', async () => {
  const success = await fetchJobDetails(
    async () => new Response(JSON.stringify({ job: { id: 'j1', title: '数据分析实习生' } }), { status: 200 }),
    'j1',
  );
  assert.equal(success.status, 'success');
  assert.equal(success.job.title, '数据分析实习生');

  const notFound = await fetchJobDetails(
    async () => new Response('{}', { status: 404 }),
    'missing',
  );
  assert.equal(notFound.status, 'not-found');

  for (const malformedPayload of [{}, { job: null }]) {
    const invalidResponse = await fetchJobDetails(
      async () => Response.json(malformedPayload),
      'j1',
    );
    assert.equal(invalidResponse.status, 'error', 'only an HTTP 404 means a requested job is gone');
  }

  const serverError = await fetchJobDetails(
    async () => new Response('oops', { status: 500 }),
    'j1',
  );
  assert.equal(serverError.status, 'error');

  const networkError = await fetchJobDetails(
    async () => { throw new Error('network down'); },
    'j1',
  );
  assert.equal(networkError.status, 'error');

  const emptyId = await fetchJobDetails(
    async () => new Response('{}', { status: 200 }),
    '',
  );
  assert.equal(emptyId.status, 'not-found');
});

test('job detail requests time out during both fetching and body reading', async () => {
  for (const stage of ['fetch', 'json']) {
    const stall = (signal) => new Promise((_resolve, reject) => {
      assert.ok(signal, 'job detail fetch must receive an AbortSignal');
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    let signalPassed;
    const result = await fetchJobDetails(async (_path, { signal }) => {
      signalPassed = signal;
      if (stage === 'fetch') return stall(signal);
      return { ok: true, json: () => stall(signal) };
    }, 'j1', undefined, { timeoutMs: 5 });
    assert.equal(signalPassed?.aborted, true, stage);
    assert.deepEqual(result, { status: 'error' }, stage);
  }
});

test('job detail page never falls back to another job on failure', async () => {
  const jobDetailJs = await readFile(new URL('../src/job-detail.js', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(jobDetailJs.includes("import { fetchJobDetails } from './job-api.js';"));
  assert.ok(jobDetailJs.includes("result.status === 'not-found'"));
  assert.ok(jobDetailJs.includes("result.status === 'error'"));
  assert.ok(jobDetailJs.includes("job.source === 'hr'"));
  assert.ok(!jobDetailJs.includes('?? JOBS[0]'));
  assert.ok(!jobDetailJs.includes('localStorage'));
  assert.ok(!jobDetailJs.includes('offermate-admin-jobs'));
  assert.ok(!jobDetailJs.includes("source === 'admin'"));
  assert.ok(!appJs.includes('saveAdminJobs'));
  assert.ok(!appJs.includes('loadAdminJobs'));
  assert.ok(!appJs.includes("source === 'admin'"));
});


test('accepts displayed manual-review labels as HR stage filters', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'warning', textSource: 'openai-ocr', extractionWarning: 'Check OCR text' },
  ];
  for (const stage of ['人工审核', '待人工复核', 'manual screening', 'review required']) {
    assert.deepEqual(
      filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id),
      ['fallback', 'warning'],
      stage,
    );
  }
});

test('distinguishes Lark experience from Slack requirements', () => {
  for (const name of ['飞书', 'Lark']) {
    const profile = parseResumeText(`技能：${name}`);
    assert.ok(profile.skills.includes('Lark'));
    assert.ok(!profile.skills.includes('Slack'));
    const job = analyzeJobDescription({ title: "运营实习生", city: "上海", description: `岗位要求：熟练使用${name}` });
    assert.ok(job.tags.includes('Lark'));
    assert.ok(!job.tags.includes('Slack'));
  }
  assert.ok(parseResumeText('技能：Slack').skills.includes('Slack'));
});

test('recognizes Postman API testing skills in resumes and job descriptions', () => {
  for (const name of ['Postman', 'postman', 'Post man']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 进行 API 接口测试`).skills.includes('Postman'));
    const job = analyzeJobDescription({ title: '测试工程师', city: '上海', description: `使用 ${name} 维护 API 接口测试` });
    assert.ok(job.tags.includes('Postman'));
  }
  assert.ok(!parseResumeText('技能：Postmanship').skills.includes('Postman'));
});


test('recognizes GitHub Actions automation experience in resumes and jobs', () => {
  for (const name of ['GitHub Actions', 'github actions', 'Git Hub Actions']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建持续集成流水线`).skills.includes('GitHub Actions'));
    const job = analyzeJobDescription({ title: '开发工程师', city: '上海', description: `要求使用 ${name} 构建持续集成流水线` });
    assert.ok(job.tags.includes('GitHub Actions'));
  }
  assert.ok(!parseResumeText('技能：GitHub 仓库管理').skills.includes('GitHub Actions'));
  assert.ok(!parseResumeText('技能：GitHub ActionsExtra').skills.includes('GitHub Actions'));
});


test('accepts applied and unapplied HR stage filter labels', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [JOBS[0].id] },
    { ...CANDIDATES[0], id: 'unapplied', submittedJobIds: [] },
  ];
  for (const stage of ['applied', ' Applied ']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['applied']);
  }
  for (const stage of ['unapplied', 'not applied', 'not_applied']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['unapplied']);
  }
});


test('recognizes Playwright testing skills in resumes and jobs', () => {
  for (const name of ['Playwright', 'playwright', 'Play wright']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 编写端到端测试`).skills.includes('Playwright'));
    const job = analyzeJobDescription({ title: '测试工程师', city: '上海', description: `要求使用 ${name} 编写端到端测试` });
    assert.ok(job.tags.includes('Playwright'));
  }
  assert.ok(!parseResumeText('技能：PlaywrightExtra').skills.includes('Playwright'));
});

test('recognizes Selenium testing skills without matching longer words', () => {
  for (const name of ['Selenium', 'selenium', 'Sele nium']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 编写自动化测试`).skills.includes('Selenium'));
    const job = analyzeJobDescription({ title: '测试工程师', city: '上海', description: `要求使用 ${name} 编写自动化测试` });
    assert.ok(job.tags.includes('Selenium'));
  }
  assert.ok(!parseResumeText('技能：SeleniumExtra').skills.includes('Selenium'));
  assert.ok(!analyzeJobDescription({ title: '测试工程师', city: '上海', description: '使用 SeleniumExtra 编写测试' }).tags.includes('Selenium'));
});

test('accepts not submitted HR filters without including submitted candidates', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'submitted', submittedJobIds: [JOBS[0].id] },
    { ...CANDIDATES[0], id: 'pending', submittedJobIds: [] },
  ];
  for (const stage of ['not submitted', ' NOT_SUBMITTED ', 'not-submitted']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['pending']);
  }
});

 test('recognizes Docker container skills in resumes and jobs', () => {
  for (const name of ['Docker', 'docker', 'Dock er']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 部署容器`).skills.includes('Docker'));
    assert.ok(analyzeJobDescription({ title: '开发工程师', city: '上海', description: `要求使用 ${name} 部署容器` }).tags.includes('Docker'));
  }
  assert.ok(!parseResumeText('技能：DockerExtra').skills.includes('Docker'));
  assert.ok(!analyzeJobDescription({ title: '开发工程师', city: '上海', description: '使用 DockerExtra' }).tags.includes('Docker'));
});

test('accepts Chinese application status labels in HR filters', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [JOBS[0].id] },
    { ...CANDIDATES[0], id: 'pending', submittedJobIds: [] },
  ];
  for (const [stage, expected] of [['已申请', 'applied'], ['未申请', 'pending']]) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), [expected]);
  }
});

 test('recognizes Kubernetes deployment skills in resumes and jobs', () => {
  for (const name of ['Kubernetes', 'kubernetes', 'K8s', 'Kuber netes']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 管理容器集群`).skills.includes('Kubernetes'));
    assert.ok(analyzeJobDescription({ title: '开发工程师', city: '上海', description: `要求使用 ${name} 管理容器集群` }).tags.includes('Kubernetes'));
  }
  for (const name of ['KubernetesExtra', 'K8sExtra']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Kubernetes'));
    assert.ok(!analyzeJobDescription({ title: '开发工程师', city: '上海', description: name }).tags.includes('Kubernetes'));
  }
});

test('accepts recruiter queue labels for pending assignment', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'submitted', submittedJobIds: [JOBS[0].id] },
    { ...CANDIDATES[0], id: 'pending', submittedJobIds: [] },
  ];
  for (const stage of ['待投递', '待申请']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['pending']);
  }
});

 test('recognizes Terraform infrastructure skills in resumes and jobs', () => {
  for (const name of ['Terraform', 'terraform', 'Terra form']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 管理基础设施`).skills.includes('Terraform'));
    assert.ok(analyzeJobDescription({ title: '开发工程师', city: '上海', description: `要求使用 ${name} 管理基础设施` }).tags.includes('Terraform'));
  }
  for (const name of ['TerraformExtra', 'MyTerraform']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Terraform'));
    assert.ok(!analyzeJobDescription({ title: '开发工程师', city: '上海', description: name }).tags.includes('Terraform'));
  }
});

test('accepts pending review labels without including clean extractions', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'clean', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'warning', textSource: 'openai-ocr', extractionWarning: 'Verify extracted text' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: '' },
  ];
  for (const stage of ['待复核', '待审核', 'pending review', ' PENDING_REVIEW ']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['warning', 'fallback']);
  }
});


test('recognizes Jenkins automation skills with word boundaries', () => {
  for (const name of ['Jenkins', 'jenkins', 'Jen kins']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建持续集成流水线`).skills.includes('Jenkins'));
    assert.ok(analyzeJobDescription({ title: '开发工程师', city: '上海', description: `要求使用 ${name} 构建持续集成流水线` }).tags.includes('Jenkins'));
  }
  for (const name of ['JenkinsExtra', 'MyJenkins']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Jenkins'));
    assert.ok(!analyzeJobDescription({ title: '开发工程师', city: '上海', description: name }).tags.includes('Jenkins'));
  }
});


test('recognizes Redis cache skills without matching longer words', () => {
  for (const name of ['Redis', 'redis', 'Re dis']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 管理缓存`).skills.includes('Redis'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 管理缓存` }).tags.includes('Redis'));
  }
  for (const name of ['RedisExtra', 'MyRedis']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Redis'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('Redis'));
  }
});

test('recognizes GraphQL API skills without matching longer words', () => {
  for (const name of ['GraphQL', 'graphql', 'Graph QL']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发接口`).skills.includes('GraphQL'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 开发接口` }).tags.includes('GraphQL'));
  }
  for (const name of ['GraphQLExtra', 'MyGraphQL']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('GraphQL'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('GraphQL'));
  }
});

test('accepts strong candidate filter labels without broadening results', () => {
  const expected = filterHrCandidatesForReview(CANDIDATES, JOBS, { stage: 'strong' }).map((candidate) => candidate.id);
  assert.ok(expected.length > 0 && expected.length < CANDIDATES.length);
  for (const stage of ['强匹配', '高匹配候选人', 'high match', ' HIGH_MATCH ']) {
    assert.deepEqual(filterHrCandidatesForReview(CANDIDATES, JOBS, { stage }).map((candidate) => candidate.id), expected);
  }
});


test('recognizes MongoDB database skills with word boundaries', () => {
  for (const name of ['MongoDB', 'mongodb', 'Mongo DB']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 存储文档数据`).skills.includes('MongoDB'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 存储文档数据` }).tags.includes('MongoDB'));
  }
  for (const name of ['MongoDBExtra', 'MyMongoDB']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('MongoDB'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('MongoDB'));
  }
});


test('accepts displayed PDF extraction labels in HR stage filters', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: '' },
  ];
  for (const stage of ['PDF 文本提取', 'pdf_text_extraction', 'PDF文本提取']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['native']);
  }
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage: 'PDF 文本提取保底' }).map((candidate) => candidate.id), ['fallback']);
});

test('recognizes FastAPI skills in resumes and jobs with word boundaries', () => {
  for (const name of ['FastAPI', 'fastapi', 'Fast API']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发接口`).skills.includes('FastAPI'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 开发接口` }).tags.includes('FastAPI'));
  }
  for (const name of ['FastAPIExtra', 'MyFastAPI']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('FastAPI'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('FastAPI'));
  }
});


test('recognizes Django skills in resumes and jobs with word boundaries', () => {
  for (const name of ['Django', 'django', 'Djan go']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发后端`).skills.includes('Django'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 开发后端` }).tags.includes('Django'));
  }
  for (const name of ['DjangoExtra', 'MyDjango']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Django'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('Django'));
  }
});


test('accepts Chinese OCR extraction filters without including native PDF candidates', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['OCR 提取', 'OCR提取', 'OCR 识别', 'OCR识别', ' OCR_提取 ']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['ocr']);
  }
});


test('recognizes SQLite skills in resumes and jobs with word boundaries', () => {
  for (const name of ['SQLite', 'sqlite', 'SQL ite']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 存储本地数据`).skills.includes('SQLite'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 存储本地数据` }).tags.includes('SQLite'));
  }
  for (const name of ['SQLiteExtra', 'MySQLite']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('SQLite'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('SQLite'));
  }
});


test('recognizes PostgreSQL and Postgres skills with word boundaries', () => {
  for (const name of ['PostgreSQL', 'postgresql', 'Postgres', 'Postgre SQL']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 存储数据`).skills.includes('PostgreSQL'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 存储数据` }).tags.includes('PostgreSQL'));
  }
  for (const name of ['PostgreSQLExtra', 'MyPostgres']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('PostgreSQL'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('PostgreSQL'));
  }
});


test('accepts compact Chinese OCR review labels without broadening results', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['OCR回退', 'OCR复核', 'OCR保底', ' ocr回退 ', 'OCR 回退', 'OCR_复核']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['fallback']);
  }
});


test('recognizes Elasticsearch skills with OCR spacing and word boundaries', () => {
  for (const name of ['Elasticsearch', 'elasticsearch', 'Elastic search']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 建立搜索服务`).skills.includes('Elasticsearch'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 建立搜索服务` }).tags.includes('Elasticsearch'));
  }
  for (const name of ['ElasticsearchExtra', 'MyElasticsearch']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Elasticsearch'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('Elasticsearch'));
  }
});


test('accepts compact native PDF labels without returning OCR candidates', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['原生PDF提取', '原生PDF文本提取', '原生PDF文本', ' 原生pdf提取 ', '原生 PDF 提取', '原生_PDF_文本提取']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['native']);
  }
});


test('recognizes Kafka messaging skills with spacing and word boundaries', () => {
  for (const name of ['Kafka', 'Apache Kafka', 'kafka', 'Kaf ka']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 处理消息`).skills.includes('Kafka'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 处理消息` }).tags.includes('Kafka'));
  }
  for (const name of ['KafkaExtra', 'MyKafka']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Kafka'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('Kafka'));
  }
});


test('accepts compact PDF fallback labels without broadening review results', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['PDF保底提取', 'PDF文本提取保底', ' pdf保底提取 ', 'PDF 保底提取', 'PDF_文本提取保底']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['fallback']);
  }
});


test('recognizes RabbitMQ skills with spacing and word boundaries', () => {
  for (const name of ['RabbitMQ', 'rabbitmq', 'Rabbit MQ']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 处理消息`).skills.includes('RabbitMQ'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 处理消息` }).tags.includes('RabbitMQ'));
  }
  for (const name of ['RabbitMQExtra', 'MyRabbitMQ']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('RabbitMQ'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('RabbitMQ'));
  }
});

test('accepts compact AI OCR extraction labels without broadening results', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['OpenAIOCR提取', 'OpenAI OCR提取', 'AIOCR提取', 'AI OCR提取', ' OpenAIOCR提取 ', 'OpenAI OCR 提取', 'AI_OCR_提取']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['ocr']);
  }
});

test('recognizes Rust skills with spacing and word boundaries', () => {
  for (const name of ['Rust', 'rust', 'Ru st']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 处理消息`).skills.includes('Rust'));
    assert.ok(analyzeJobDescription({ title: '后端工程师', city: '上海', description: `要求使用 ${name} 处理消息` }).tags.includes('Rust'));
  }
  for (const name of ['RustExtra', 'MyRust']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Rust'));
    assert.ok(!analyzeJobDescription({ title: '后端工程师', city: '上海', description: name }).tags.includes('Rust'));
  }
});

test('accepts alternate PDF text fallback labels without broadening review results', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'native', textSource: 'pdf-text', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'ocr', textSource: 'openai-ocr', extractionWarning: '' },
    { ...CANDIDATES[0], id: 'fallback', textSource: 'pdf-text-fallback', extractionWarning: 'Needs review' },
  ];
  for (const stage of ['PDF 文本保底提取', 'PDF文本保底提取', 'pdf_文本保底提取']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['fallback']);
  }
});

test('recognizes Kotlin skills with spacing and word boundaries', () => {
  for (const name of ['Kotlin', 'kotlin', 'Kot lin']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发安卓应用`).skills.includes('Kotlin'));
    assert.ok(analyzeJobDescription({ title: '安卓工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Kotlin'));
  }
  for (const name of ['KotlinExtra', 'MyKotlin']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Kotlin'));
    assert.ok(!analyzeJobDescription({ title: '安卓工程师', city: '上海', description: name }).tags.includes('Kotlin'));
  }
});

test('finds candidates by structured parser warnings without matching clean profiles', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'warning', profile: { ...CANDIDATES[0].profile, parserWarning: 'Structured parser quota exhausted' } },
    { ...CANDIDATES[0], id: 'clean', profile: { ...CANDIDATES[0].profile, parserWarning: '' } },
  ];
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: '  PARSER QUOTA  ' }).map((candidate) => candidate.id),
    ['warning'],
  );
});

test('recognizes Swift skills with spacing and word boundaries', () => {
  for (const name of ['Swift', 'swift', 'Swi ft']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发 iOS 应用`).skills.includes('Swift'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 开发 iOS 应用` }).tags.includes('Swift'));
  }
  for (const name of ['SwiftExtra', 'MySwift']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Swift'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('Swift'));
  }
});

test('normalizes whitespace in HR search queries and candidate text', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'match', profile: { ...CANDIDATES[0].profile, headline: 'Quantum\n  Analytics specialist' } },
    { ...CANDIDATES[0], id: 'other', profile: { ...CANDIDATES[0].profile, headline: 'Unrelated specialist' } },
  ];
  for (const query of ['quantum analytics', ' QUANTUM\t ANALYTICS ', 'Quantum\nAnalytics']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query }).map((candidate) => candidate.id), ['match']);
  }
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: '  \t\n ' }).map((candidate) => candidate.id), ['match', 'other']);
});

test('recognizes Dart skills with spacing and word boundaries', () => {
  for (const name of ['Dart', 'dart', 'Da rt']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发 移动端 应用`).skills.includes('Dart'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 开发 移动端 应用` }).tags.includes('Dart'));
  }
  for (const name of ['DartExtra', 'MyDart']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Dart'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('Dart'));
  }
});

test('finds candidates by extracted raw text when structured resume text is absent', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'match', rawText: 'Built Quasar\n observability pipelines', profile: { ...CANDIDATES[0].profile, rawResume: '' } },
    { ...CANDIDATES[0], id: 'other', rawText: 'Unrelated project', profile: { ...CANDIDATES[0].profile, rawResume: '' } },
  ];
  assert.deepEqual(
    filterHrCandidatesForReview(candidates, JOBS, { query: 'QUASAR observability' }).map((candidate) => candidate.id),
    ['match'],
  );
});

test('recognizes Flutter skills with spacing and word boundaries', () => {
  for (const name of ['Flutter', 'flutter', 'Flut ter']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发 移动端 应用`).skills.includes('Flutter'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 开发 移动端 应用` }).tags.includes('Flutter'));
  }
  for (const name of ['FlutterExtra', 'MyFlutter']) {
    assert.ok(!parseResumeText(`技能：${name}`).skills.includes('Flutter'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('Flutter'));
  }
});

test('normalizes fullwidth characters in HR queries and candidate text', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'ascii', profile: { ...CANDIDATES[0].profile, headline: 'Quasar specialist' } },
    { ...CANDIDATES[0], id: 'fullwidth', profile: { ...CANDIDATES[0].profile, headline: 'Ｑｕａｓａｒ specialist' } },
    { ...CANDIDATES[0], id: 'other', profile: { ...CANDIDATES[0].profile, headline: 'Unrelated specialist' } },
  ];
  for (const query of ['quasar', 'ＱＵＡＳＡＲ']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query }).map((candidate) => candidate.id), ['ascii', 'fullwidth']);
  }
});

test('recognizes Angular skills with spacing and word boundaries', () => {
  for (const name of ['Angular', 'angular', 'Angu lar']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Angular'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Angular'));
  }
  for (const name of ['AngularExtra', 'MyAngular']) {
    assert.ok(!parseResumeText(name).skills.includes('Angular'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Angular'));
  }
});

test('ignores invisible copy artifacts in HR queries and candidate text', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'match', profile: { ...CANDIDATES[0].profile, headline: 'Qua\u200bsar observability' } },
    { ...CANDIDATES[0], id: 'other', profile: { ...CANDIDATES[0].profile, headline: 'Unrelated specialist' } },
  ];
  for (const query of ['Quasar', 'Qua\u200bsar', 'Qua\u00adsar', 'Qua\u2060sar', 'Qua\ufeffsar']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query }).map((candidate) => candidate.id), ['match']);
  }
});

test('recognizes Svelte skills with spacing and word boundaries', () => {
  for (const name of ['Svelte', 'svelte', 'Svel te']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Svelte'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Svelte'));
  }
  for (const name of ['SvelteExtra', 'MySvelte']) {
    assert.ok(!parseResumeText(name).skills.includes('Svelte'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Svelte'));
  }
});

test('finds candidates by structured resume name when account name differs', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'match', name: 'Account alias', profile: { ...CANDIDATES[0].profile, name: 'Quasar Applicant', rawResume: '' } },
    { ...CANDIDATES[0], id: 'other', name: 'Other alias', profile: { ...CANDIDATES[0].profile, name: 'Other Applicant', rawResume: '' } },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'QUASAR applicant' }).map((candidate) => candidate.id), ['match']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'Account alias' }).map((candidate) => candidate.id), ['match']);
});

test('recognizes Nuxt skills with spacing and word boundaries', () => {
  for (const name of ['Nuxt', 'nuxt', 'Nu xt']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Nuxt'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Nuxt'));
  }
  for (const name of ['NuxtExtra', 'MyNuxt']) {
    assert.ok(!parseResumeText(name).skills.includes('Nuxt'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Nuxt'));
  }
});

test('finds candidates by structured skill proficiency evidence', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'match', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: { SQL: { count: 2, level: '熟练', sources: ['技能区'] } } } },
    { ...CANDIDATES[0], id: 'other', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: { SQL: { count: 1, level: '了解', sources: [] } } } },
    { ...CANDIDATES[0], id: 'missing', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: null } },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'sql 熟练' }).map((candidate) => candidate.id), ['match']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'SQL 了解' }).map((candidate) => candidate.id), ['other']);
});

test('recognizes Astro skills with spacing and word boundaries', () => {
  for (const name of ['Astro', 'astro', 'As tro']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Astro'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Astro'));
  }
  for (const name of ['AstroExtra', 'MyAstro']) {
    assert.ok(!parseResumeText(name).skills.includes('Astro'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Astro'));
  }
});

test('finds candidates by structured skill evidence sources', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'project', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: { SQL: { level: '熟练', sources: ['项目/经历'] } } } },
    { ...CANDIDATES[0], id: 'skills', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: { SQL: { level: '熟练', sources: ['技能区'] } } } },
    { ...CANDIDATES[0], id: 'missing', profile: { ...CANDIDATES[0].profile, rawResume: '', skillEvidence: { SQL: { level: '熟练' } } } },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: '项目/经历' }).map((candidate) => candidate.id), ['project']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: '技能区' }).map((candidate) => candidate.id), ['skills']);
});

test('recognizes Prisma skills with spacing and word boundaries', () => {
  for (const name of ['Prisma', 'prisma', 'Pris ma']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Prisma'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Prisma'));
  }
  for (const name of ['PrismaExtra', 'MyPrisma']) {
    assert.ok(!parseResumeText(name).skills.includes('Prisma'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Prisma'));
  }
});

test('finds HR candidates by record identifier', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'applicant-quasar-2048' },
    { ...CANDIDATES[0], id: 'applicant-nebula-4096' },
    { ...CANDIDATES[0], id: undefined },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'APPLICANT-QUASAR-2048' }).map((candidate) => candidate.id), ['applicant-quasar-2048']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query: 'applicant-missing-8192' }), []);
});

test('recognizes Zod skills with spacing and word boundaries', () => {
  for (const name of ['Zod', 'zod', 'Zo d']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Zod'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Zod'));
  }
  for (const name of ['ZodExtra', 'MyZod']) {
    assert.ok(!parseResumeText(name).skills.includes('Zod'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Zod'));
  }
});

test('finds HR candidates by submitted job identifier without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], id: 'requisition-quasar-2048' }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'REQUISITION-QUASAR-2048' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'requisition-absent-4096' }), []);
});

test('recognizes Vitest skills with spacing and word boundaries', () => {
  for (const name of ['Vitest', 'vitest', 'Vi test']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Vitest'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Vitest'));
  }
  for (const name of ['VitestExtra', 'MyVitest']) {
    assert.ok(!parseResumeText(name).skills.includes('Vitest'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Vitest'));
  }
});

test('finds extraction warnings through all manual review search labels', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'warning', textSource: 'openai-ocr', extractionWarning: 'quality uncertain' },
    { ...CANDIDATES[0], id: 'clean', textSource: 'openai-ocr', extractionWarning: '' },
  ];
  for (const query of ['人工审核', '人工复核', '待人工复核', 'manual screening', 'OCR 复核']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { query }).map((candidate) => candidate.id), ['warning']);
  }
});

test('recognizes Jest skills with spacing and word boundaries', () => {
  for (const name of ['Jest', 'jest', 'Je st']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Jest'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Jest'));
  }
  for (const name of ['JestExtra', 'MyJest']) {
    assert.ok(!parseResumeText(name).skills.includes('Jest'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Jest'));
  }
});

test('finds HR candidates by submitted job city without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], city: 'Quasar City' }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'QUASAR CITY' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], city: undefined }], { query: 'QUASAR CITY' }), []);
});

test('recognizes Cypress skills with spacing and word boundaries', () => {
  for (const name of ['Cypress', 'cypress', 'Cy press']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Cypress'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Cypress'));
  }
  for (const name of ['CypressExtra', 'MyCypress']) {
    assert.ok(!parseResumeText(name).skills.includes('Cypress'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Cypress'));
  }
});

test('finds HR candidates by submitted job tags without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], tags: ['OtherPlatform4096', 'QuasarPlatform2048'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'QUASARPLATFORM2048' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], tags: undefined }], { query: 'QUASARPLATFORM2048' }), []);
});

test('recognizes Mocha skills with spacing and word boundaries', () => {
  for (const name of ['Mocha', 'mocha', 'Mo cha']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Mocha'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Mocha'));
  }
  for (const name of ['MochaExtra', 'MyMocha']) {
    assert.ok(!parseResumeText(name).skills.includes('Mocha'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Mocha'));
  }
});

test('finds HR candidates by submitted job salary without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], salary: '37K-49K/月' }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: '37K-49K/月' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], salary: undefined }], { query: '37K-49K/月' }), []);
});

test('recognizes Puppeteer skills with spacing and word boundaries', () => {
  for (const name of ['Puppeteer', 'puppeteer', 'Puppe teer']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Puppeteer'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Puppeteer'));
  }
  for (const name of ['PuppeteerExtra', 'MyPuppeteer']) {
    assert.ok(!parseResumeText(name).skills.includes('Puppeteer'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Puppeteer'));
  }
});

test('finds HR candidates by submitted job description without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], description: 'vacancy-quasar-2048' }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'VACANCY-QUASAR-2048' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], description: undefined }], { query: 'VACANCY-QUASAR-2048' }), []);
});

test('recognizes Storybook skills with spacing and word boundaries', () => {
  for (const name of ['Storybook', 'storybook', 'Story book']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Storybook'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Storybook'));
  }
  for (const name of ['StorybookExtra', 'MyStorybook']) {
    assert.ok(!parseResumeText(name).skills.includes('Storybook'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Storybook'));
  }
});

test('finds HR candidates by submitted job responsibilities without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], responsibilities: ['routine-task-4096', 'vacancy-quasar-2048'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query: 'VACANCY-QUASAR-2048' }).map((candidate) => candidate.id), ['applied']);
  assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], responsibilities: undefined }], { query: 'VACANCY-QUASAR-2048' }), []);
});

test('recognizes Redux skills with spacing and word boundaries', () => {
  for (const name of ['Redux', 'redux', 'Re dux']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 开发前端应用`).skills.includes('Redux'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 开发应用` }).tags.includes('Redux'));
  }
  for (const name of ['ReduxExtra', 'MyRedux']) {
    assert.ok(!parseResumeText(name).skills.includes('Redux'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Redux'));
  }
});

test('recognizes Vite skills with spacing and word boundaries', () => {
  for (const name of ['Vite', 'vite', 'Vi te']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Vite'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Vite'));
  }
  for (const name of ['ViteExtra', 'MyVite', 'invite']) {
    assert.ok(!parseResumeText(name).skills.includes('Vite'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Vite'));
  }
});

test('finds HR candidates by submitted job nice-to-have criteria without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], niceToHave: ['bonus-quasar-2048', 'bonus-orbit-4096'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  for (const query of ['BONUS-QUASAR-2048', 'BONUS-ORBIT-4096']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query }).map((candidate) => candidate.id), ['applied']);
    assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], niceToHave: undefined }], { query }), []);
  }
});

test('recognizes Webpack skills with spacing and word boundaries', () => {
  for (const name of ['Webpack', 'webpack', 'Web pack']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Webpack'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Webpack'));
  }
  for (const name of ['WebpackExtra', 'MyWebpack']) {
    assert.ok(!parseResumeText(name).skills.includes('Webpack'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Webpack'));
  }
});

test('finds HR candidates by submitted job language requirements without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], languageRequirements: ['language-quasar-2048', 'language-orbit-4096'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  for (const query of ['LANGUAGE-QUASAR-2048', 'LANGUAGE-ORBIT-4096']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query }).map((candidate) => candidate.id), ['applied']);
    assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], languageRequirements: undefined }], { query }), []);
  }
});

test('recognizes ESLint skills with spacing and word boundaries', () => {
  for (const name of ['ESLint', 'eslint', 'ES Lint']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('ESLint'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('ESLint'));
  }
  for (const name of ['ESLintExtra', 'MyESLint']) {
    assert.ok(!parseResumeText(name).skills.includes('ESLint'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('ESLint'));
  }
});

test('finds HR candidates by submitted job soft skill requirements without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], softSkills: ['soft-quasar-2048', 'soft-orbit-4096'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  for (const query of ['SOFT-QUASAR-2048', 'SOFT-ORBIT-4096']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query }).map((candidate) => candidate.id), ['applied']);
    assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], softSkills: undefined }], { query }), []);
  }
});

test('recognizes Prettier skills with spacing and word boundaries', () => {
  for (const name of ['Prettier', 'prettier', 'Pret tier']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Prettier'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Prettier'));
  }
  for (const name of ['PrettierExtra', 'MyPrettier']) {
    assert.ok(!parseResumeText(name).skills.includes('Prettier'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Prettier'));
  }
});

test('finds HR candidates by submitted job implicit requirements without matching suggestions', () => {
  const jobs = [{ ...JOBS[0], implicitRequirements: ['implicit-quasar-2048', 'implicit-orbit-4096'] }];
  const candidates = [
    { ...CANDIDATES[0], id: 'applied', submittedJobIds: [jobs[0].id] },
    { ...CANDIDATES[0], id: 'suggested', submittedJobIds: [] },
  ];
  for (const query of ['IMPLICIT-QUASAR-2048', 'IMPLICIT-ORBIT-4096']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, jobs, { query }).map((candidate) => candidate.id), ['applied']);
    assert.deepEqual(filterHrCandidatesForReview(candidates, [{ ...jobs[0], implicitRequirements: undefined }], { query }), []);
  }
});

test('recognizes Rollup skills with spacing and word boundaries', () => {
  for (const name of ['Rollup', 'rollup', 'Roll up']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Rollup'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Rollup'));
  }
  for (const name of ['RollupExtra', 'MyRollup']) {
    assert.ok(!parseResumeText(name).skills.includes('Rollup'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Rollup'));
  }
});

test('recognizes Stylelint skills with spacing and word boundaries', () => {
  for (const name of ['Stylelint', 'stylelint', 'Style lint']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Stylelint'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Stylelint'));
  }
  for (const name of ['StylelintExtra', 'MyStylelint']) {
    assert.ok(!parseResumeText(name).skills.includes('Stylelint'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Stylelint'));
  }
});

test('recognizes Parcel skills with spacing and word boundaries', () => {
  for (const name of ['Parcel', 'parcel', 'Par cel']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Parcel'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Parcel'));
  }
  for (const name of ['ParcelExtra', 'MyParcel']) {
    assert.ok(!parseResumeText(name).skills.includes('Parcel'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Parcel'));
  }
});

test('recognizes esbuild skills with spacing and word boundaries', () => {
  for (const name of ['esbuild', 'ESBUILD', 'es build']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('esbuild'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('esbuild'));
  }
  for (const name of ['esbuildExtra', 'Myesbuild']) {
    assert.ok(!parseResumeText(name).skills.includes('esbuild'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('esbuild'));
  }
});

test('recognizes Biome skills with spacing and word boundaries', () => {
  for (const name of ['Biome', 'BIOME', 'Bio me']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Biome'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Biome'));
  }
  for (const name of ['BiomeExtra', 'MyBiome']) {
    assert.ok(!parseResumeText(name).skills.includes('Biome'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Biome'));
  }
});

test('recognizes pnpm skills with spacing and word boundaries', () => {
  for (const name of ['pnpm', 'PNPM', 'pn pm']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('pnpm'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('pnpm'));
  }
  for (const name of ['pnpmExtra', 'Mypnpm']) {
    assert.ok(!parseResumeText(name).skills.includes('pnpm'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('pnpm'));
  }
});

test('recognizes Turborepo skills with spacing and word boundaries', () => {
  for (const name of ['Turborepo', 'turborepo', 'Turbo repo']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Turborepo'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Turborepo'));
  }
  for (const name of ['TurborepoExtra', 'MyTurborepo']) {
    assert.ok(!parseResumeText(name).skills.includes('Turborepo'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Turborepo'));
  }
});

test('recognizes Rspack skills with spacing and word boundaries', () => {
  for (const name of ['Rspack', 'rspack', 'Rs pack']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Rspack'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Rspack'));
  }
  for (const name of ['RspackExtra', 'MyRspack']) {
    assert.ok(!parseResumeText(name).skills.includes('Rspack'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Rspack'));
  }
});

test('recognizes Babel skills with spacing and word boundaries', () => {
  for (const name of ['Babel', 'babel', 'Ba bel']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建前端应用`).skills.includes('Babel'));
    assert.ok(analyzeJobDescription({ title: '前端工程师', city: '上海', description: `要求使用 ${name} 构建应用` }).tags.includes('Babel'));
  }
  for (const name of ['BabelExtra', 'MyBabel']) {
    assert.ok(!parseResumeText(name).skills.includes('Babel'));
    assert.ok(!analyzeJobDescription({ title: '前端工程师', city: '上海', description: name }).tags.includes('Babel'));
  }
});

test('recognizes XGBoost skills with spacing and word boundaries', () => {
  for (const name of ['XGBoost', 'xgboost', 'XG Boost']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 训练预测模型`).skills.includes('XGBoost'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 训练预测模型` }).tags.includes('XGBoost'));
  }
  for (const name of ['XGBoostExtra', 'MyXGBoost']) {
    assert.ok(!parseResumeText(name).skills.includes('XGBoost'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('XGBoost'));
  }
});

test('recognizes LightGBM skills with spacing and word boundaries', () => {
  for (const name of ['LightGBM', 'lightgbm', 'Light GBM']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 训练预测模型`).skills.includes('LightGBM'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 训练预测模型` }).tags.includes('LightGBM'));
  }
  for (const name of ['LightGBMExtra', 'MyLightGBM']) {
    assert.ok(!parseResumeText(name).skills.includes('LightGBM'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('LightGBM'));
  }
});

test('recognizes CatBoost skills with spacing and word boundaries', () => {
  for (const name of ['CatBoost', 'catboost', 'Cat Boost']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 训练预测模型`).skills.includes('CatBoost'));
    assert.ok(analyzeJobDescription({ title: '算法工程师', city: '上海', description: `要求使用 ${name} 训练预测模型` }).tags.includes('CatBoost'));
  }
  for (const name of ['CatBoostExtra', 'MyCatBoost']) {
    assert.ok(!parseResumeText(name).skills.includes('CatBoost'));
    assert.ok(!analyzeJobDescription({ title: '算法工程师', city: '上海', description: name }).tags.includes('CatBoost'));
  }
});

test('recognizes MLflow skills with spacing and word boundaries', () => {
  for (const name of ['MLflow', 'mlflow', 'ML flow']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建数据平台`).skills.includes('MLflow'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', city: '上海', description: `要求使用 ${name} 构建数据平台` }).tags.includes('MLflow'));
  }
  for (const name of ['MLflowExtra', 'MyMLflow']) {
    assert.ok(!parseResumeText(name).skills.includes('MLflow'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', city: '上海', description: name }).tags.includes('MLflow'));
  }
});

test('recognizes Airflow skills with spacing and word boundaries', () => {
  for (const name of ['Airflow', 'airflow', 'Air flow']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建数据平台`).skills.includes('Airflow'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', city: '上海', description: `要求使用 ${name} 构建数据平台` }).tags.includes('Airflow'));
  }
  for (const name of ['AirflowExtra', 'MyAirflow']) {
    assert.ok(!parseResumeText(name).skills.includes('Airflow'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', city: '上海', description: name }).tags.includes('Airflow'));
  }
});

test('recognizes dbt skills with spacing and word boundaries', () => {
  for (const name of ['dbt', 'DBT', 'db t']) {
    assert.ok(parseResumeText(`技能：使用 ${name} 构建数据平台`).skills.includes('dbt'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', city: '上海', description: `要求使用 ${name} 构建数据平台` }).tags.includes('dbt'));
  }
  for (const name of ['dbtExtra', 'Mydbt']) {
    assert.ok(!parseResumeText(name).skills.includes('dbt'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', city: '上海', description: name }).tags.includes('dbt'));
  }
});

test('recognizes SciPy on resumes and job descriptions', () => {
  for (const name of ['SciPy', 'Sci Py']) {
    assert.ok(parseResumeText(`使用 ${name} 完成科学计算`).skills.includes('SciPy'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 完成科学计算` }).tags.includes('SciPy'));
  }
  for (const name of ['MySciPy', 'SciPyExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('SciPy'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('SciPy'));
  }
});

test('recognizes Matplotlib on resumes and job descriptions', () => {
  for (const name of ['Matplotlib', 'Matplot lib']) {
    assert.ok(parseResumeText(`使用 ${name} 绘制分析图表`).skills.includes('Matplotlib'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 绘制分析图表` }).tags.includes('Matplotlib'));
  }
  for (const name of ['MyMatplotlib', 'MatplotlibExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Matplotlib'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Matplotlib'));
  }
});

test('recognizes Polars on resumes and job descriptions', () => {
  for (const name of ['Polars', 'Po lars']) {
    assert.ok(parseResumeText(`使用 ${name} 处理列式数据`).skills.includes('Polars'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 处理列式数据` }).tags.includes('Polars'));
  }
  for (const name of ['MyPolars', 'PolarsExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Polars'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Polars'));
  }
});

test('masks initial account passwords', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="account-password" type="password" autocomplete="new-password" minlength="6" required'));
});

test('announces resume file selection', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="selected-file-name" role="status"'));
});

test('announces account management results', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="account-result" role="status"'));
});

test('recognizes Seaborn on resumes and job descriptions', () => {
  for (const name of ['Seaborn', 'Sea born']) {
    assert.ok(parseResumeText(`使用 ${name} 绘制统计图表`).skills.includes('Seaborn'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 绘制统计图表` }).tags.includes('Seaborn'));
  }
  for (const name of ['MySeaborn', 'SeabornExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Seaborn'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Seaborn'));
  }
});

test('recognizes DuckDB on resumes and job descriptions', () => {
  for (const name of ['DuckDB', 'Duck DB']) {
    assert.ok(parseResumeText(`使用 ${name} 查询分析数据`).skills.includes('DuckDB'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 查询分析数据` }).tags.includes('DuckDB'));
  }
  for (const name of ['MyDuckDB', 'DuckDBExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('DuckDB'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('DuckDB'));
  }
});

test('recognizes Plotly on resumes and job descriptions', () => {
  for (const name of ['Plotly', 'Plot ly']) {
    assert.ok(parseResumeText(`使用 ${name} 制作交互式图表`).skills.includes('Plotly'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 制作交互式图表` }).tags.includes('Plotly'));
  }
  for (const name of ['MyPlotly', 'PlotlyExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Plotly'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Plotly'));
  }
});

test('recognizes ClickHouse on resumes and job descriptions', () => {
  for (const name of ['ClickHouse', 'Click House']) {
    assert.ok(parseResumeText(`使用 ${name} 查询分析数据`).skills.includes('ClickHouse'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 查询分析数据` }).tags.includes('ClickHouse'));
  }
  for (const name of ['MyClickHouse', 'ClickHouseExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('ClickHouse'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('ClickHouse'));
  }
});

test('recognizes Snowflake on resumes and job descriptions', () => {
  for (const name of ['Snowflake', 'Snow flake']) {
    assert.ok(parseResumeText(`使用 ${name} 查询分析数据`).skills.includes('Snowflake'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 查询分析数据` }).tags.includes('Snowflake'));
  }
  for (const name of ['MySnowflake', 'SnowflakeExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Snowflake'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Snowflake'));
  }
});

test('recognizes Redshift on resumes and job descriptions', () => {
  for (const name of ['Redshift', 'Red shift']) {
    assert.ok(parseResumeText(`使用 ${name} 查询分析数据`).skills.includes('Redshift'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 查询分析数据` }).tags.includes('Redshift'));
  }
  for (const name of ['MyRedshift', 'RedshiftExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Redshift'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Redshift'));
  }
});

test('recognizes BigQuery on resumes and job descriptions', () => {
  for (const name of ['BigQuery', 'Big Query']) {
    assert.ok(parseResumeText(`使用 ${name} 查询分析数据`).skills.includes('BigQuery'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 查询分析数据` }).tags.includes('BigQuery'));
  }
  for (const name of ['MyBigQuery', 'BigQueryExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('BigQuery'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('BigQuery'));
  }
});

test('recognizes Databricks on resumes and job descriptions', () => {
  for (const name of ['Databricks', 'Data bricks']) {
    assert.ok(parseResumeText(`使用 ${name} 构建数据管道`).skills.includes('Databricks'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 构建数据管道` }).tags.includes('Databricks'));
  }
  for (const name of ['MyDatabricks', 'DatabricksExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Databricks'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Databricks'));
  }
});

test('recognizes Grafana on resumes and job descriptions', () => {
  for (const name of ['Grafana', 'Gra fana']) {
    assert.ok(parseResumeText(`使用 ${name} 搭建监控面板`).skills.includes('Grafana'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 搭建监控面板` }).tags.includes('Grafana'));
  }
  for (const name of ['MyGrafana', 'GrafanaExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Grafana'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Grafana'));
  }
});

test('recognizes Prometheus on resumes and job descriptions', () => {
  for (const name of ['Prometheus', 'Prome theus']) {
    assert.ok(parseResumeText(`使用 ${name} 采集服务指标`).skills.includes('Prometheus'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 采集服务指标` }).tags.includes('Prometheus'));
  }
  for (const name of ['MyPrometheus', 'PrometheusExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Prometheus'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Prometheus'));
  }
});

test('recognizes OpenTelemetry on resumes and job descriptions', () => {
  for (const name of ['OpenTelemetry', 'OTel']) {
    assert.ok(parseResumeText(`使用 ${name} 接入分布式链路追踪`).skills.includes('OpenTelemetry'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 接入分布式链路追踪` }).tags.includes('OpenTelemetry'));
  }
  for (const name of ['MyOpenTelemetry', 'OpenTelemetryExtra', 'hotel']) {
    assert.ok(!parseResumeText(name).skills.includes('OpenTelemetry'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('OpenTelemetry'));
  }
});

test('recognizes Kibana on resumes and job descriptions', () => {
  for (const name of ['Kibana', 'Ki bana']) {
    assert.ok(parseResumeText(`使用 ${name} 分析应用日志`).skills.includes('Kibana'));
    assert.ok(analyzeJobDescription({ title: '数据工程师', description: `要求使用 ${name} 分析应用日志` }).tags.includes('Kibana'));
  }
  for (const name of ['MyKibana', 'KibanaExtra']) {
    assert.ok(!parseResumeText(name).skills.includes('Kibana'));
    assert.ok(!analyzeJobDescription({ title: '数据工程师', description: name }).tags.includes('Kibana'));
  }
});

test('recognizes Ansible on resumes and job descriptions', () => {
  for (const [name, expected] of [['Ansible', true], ['An sible', true], ['AnsibleExtra', false], ['MyAnsible', false]]) {
    const description = `使用 ${name} 管理服务器配置`;
    assert.equal(parseResumeText(description).skills.includes('Ansible'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Ansible'), expected);
  }
});

test('recognizes Pulumi on resumes and job descriptions', () => {
  for (const [name, expected] of [['Pulumi', true], ['Pu lumi', true], ['PulumiExtra', false], ['MyPulumi', false]]) {
    const description = `使用 ${name} 配置云基础设施`;
    assert.equal(parseResumeText(description).skills.includes('Pulumi'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Pulumi'), expected);
  }
});

test('recognizes Istio on resumes and job descriptions', () => {
  for (const [name, expected] of [['Istio', true], ['Is tio', true], ['IstioExtra', false], ['MyIstio', false]]) {
    const description = `使用 ${name} 管理服务网格`;
    assert.equal(parseResumeText(description).skills.includes('Istio'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Istio'), expected);
  }
});

test('recognizes Logstash on resumes and job descriptions', () => {
  for (const [name, expected] of [['Logstash', true], ['Log stash', true], ['MyLogstash', false], ['LogstashExtra', false]]) {
    const description = `使用 ${name} 处理日志`;
    assert.equal(parseResumeText(description).skills.includes('Logstash'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Logstash'), expected);
  }
});

test('recognizes Filebeat on resumes and job descriptions', () => {
  for (const [name, expected] of [['Filebeat', true], ['File beat', true], ['MyFilebeat', false], ['FilebeatExtra', false]]) {
    const description = `使用 ${name} 采集应用日志`;
    assert.equal(parseResumeText(description).skills.includes('Filebeat'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Filebeat'), expected);
  }
});

test('recognizes Fluentd on resumes and job descriptions', () => {
  for (const [name, expected] of [['Fluentd', true], ['Fluent d', true], ['MyFluentd', false], ['FluentdExtra', false]]) {
    const description = `使用 ${name} 转发集群日志`;
    assert.equal(parseResumeText(description).skills.includes('Fluentd'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Fluentd'), expected);
  }
});

test('recognizes Airbyte on resumes and job descriptions', () => {
  for (const [name, expected] of [['Airbyte', true], ['Air byte', true], ['MyAirbyte', false], ['AirbyteExtra', false]]) {
    const description = `使用 ${name} 同步数据源`;
    assert.equal(parseResumeText(description).skills.includes('Airbyte'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('Airbyte'), expected);
  }
});

test('recognizes Debezium on resumes and job descriptions', () => {
  for (const [name, expected] of [['Debezium', true], ['Debe zium', true], ['MyDebezium', false], ['DebeziumExtra', false]]) {
    const description = `使用 ${name} 捕获数据库变更`;
    assert.equal(parseResumeText(description).skills.includes('Debezium'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('Debezium'), expected);
  }
});

test('recognizes Trino on resumes and job descriptions', () => {
  for (const [name, expected] of [['Trino', true], ['Tri no', true], ['MyTrino', false], ['TrinoExtra', false]]) {
    const description = `使用 ${name} 查询多个数据源`;
    assert.equal(parseResumeText(description).skills.includes('Trino'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('Trino'), expected);
  }
});

test('recognizes Pydantic on resumes and job descriptions', () => {
  for (const [name, expected] of [['Pydantic', true], ['Py dantic', true], ['MyPydantic', false], ['PydanticExtra', false]]) {
    const description = `使用 ${name} 校验请求数据`;
    assert.equal(parseResumeText(description).skills.includes('Pydantic'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Pydantic'), expected);
  }
});

test('recognizes SQLAlchemy on resumes and job descriptions', () => {
  for (const [name, expected] of [['SQLAlchemy', true], ['SQL Alchemy', true], ['MySQLAlchemy', false], ['SQLAlchemyExtra', false]]) {
    const description = `使用 ${name} 映射数据库模型`;
    assert.equal(parseResumeText(description).skills.includes('SQLAlchemy'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('SQLAlchemy'), expected);
  }
});

test('recognizes pytest on resumes and job descriptions', () => {
  for (const [name, expected] of [['pytest', true], ['py test', true], ['Mypytest', false], ['pytestExtra', false]]) {
    const description = `使用 ${name} 测试后端接口`;
    assert.equal(parseResumeText(description).skills.includes('pytest'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('pytest'), expected);
  }
});

test('recognizes Celery on resumes and job descriptions', () => {
  for (const [name, expected] of [['Celery', true], ['Cele ry', true], ['MyCelery', false], ['CeleryExtra', false]]) {
    const description = `使用 ${name} 调度后台任务`;
    assert.equal(parseResumeText(description).skills.includes('Celery'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Celery'), expected);
  }
});

test('recognizes Redis Sentinel on resumes and job descriptions', () => {
  for (const [name, expected] of [['Redis Sentinel', true], ['Redis Senti nel', true], ['MyRedis Sentinel', false], ['Redis SentinelExtra', false]]) {
    const description = `使用 ${name} 管理缓存高可用`;
    assert.equal(parseResumeText(description).skills.includes('Redis Sentinel'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Redis Sentinel'), expected);
  }
});

test('recognizes APScheduler on resumes and job descriptions', () => {
  for (const [name, expected] of [['APScheduler', true], ['AP Scheduler', true], ['MyAPScheduler', false], ['APSchedulerExtra', false]]) {
    const description = `使用 ${name} 调度定时任务`;
    assert.equal(parseResumeText(description).skills.includes('APScheduler'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('APScheduler'), expected);
  }
});

test('recognizes Hibernate on resumes and job descriptions', () => {
  for (const [name, expected] of [['Hibernate', true], ['Hiber nate', true], ['MyHibernate', false], ['HibernateExtra', false]]) {
    const description = `使用 ${name} 映射持久化实体`;
    assert.equal(parseResumeText(description).skills.includes('Hibernate'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Hibernate'), expected);
  }
});

test('recognizes MyBatis on resumes and job descriptions', () => {
  for (const [name, expected] of [['MyBatis', true], ['My Batis', true], ['MyMyBatis', false], ['MyBatisExtra', false]]) {
    const description = `使用 ${name} 编写数据库映射`;
    assert.equal(parseResumeText(description).skills.includes('MyBatis'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('MyBatis'), expected);
  }
});

test('recognizes JUnit on resumes and job descriptions', () => {
  for (const [name, expected] of [['JUnit', true], ['J Unit', true], ['MyJUnit', false], ['JUnitExtra', false]]) {
    const description = `使用 ${name} 测试后端业务逻辑`;
    assert.equal(parseResumeText(description).skills.includes('JUnit'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('JUnit'), expected);
  }
});

test('recognizes Maven on resumes and job descriptions', () => {
  for (const [name, expected] of [['Maven', true], ['maven', true], ['Ma ven', true], ['MyMaven', false], ['MavenExtra', false]]) {
    const description = `使用 ${name} 管理项目依赖`;
    assert.equal(parseResumeText(description).skills.includes('Maven'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Maven'), expected);
  }
});

test('recognizes Gradle on resumes and job descriptions', () => {
  for (const [name, expected] of [['Gradle', true], ['gradle', true], ['Gra dle', true], ['MyGradle', false], ['GradleExtra', false]]) {
    const description = `使用 ${name} 构建项目`;
    assert.equal(parseResumeText(description).skills.includes('Gradle'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Gradle'), expected);
  }
});

test('recognizes Mockito on resumes and job descriptions', () => {
  for (const [name, expected] of [['Mockito', true], ['mockito', true], ['Mock ito', true], ['MyMockito', false], ['MockitoExtra', false]]) {
    const description = `使用 ${name} 编写模拟对象测试`;
    assert.equal(parseResumeText(description).skills.includes('Mockito'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Mockito'), expected);
  }
});


test('recognizes TestNG on resumes and job descriptions', () => {
  for (const [name, expected] of [['TestNG', true], ['testng', true], ['Test NG', true], ['MyTestNG', false], ['TestNGExtra', false]]) {
    const description = `使用 ${name} 编写自动化测试`;
    assert.equal(parseResumeText(description).skills.includes('TestNG'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('TestNG'), expected);
  }
});

test('recognizes Quarkus on resumes and job descriptions', () => {
  for (const [name, expected] of [['Quarkus', true], ['quarkus', true], ['Quar kus', true], ['MyQuarkus', false], ['QuarkusExtra', false]]) {
    const description = `使用 ${name} 开发云原生服务`;
    assert.equal(parseResumeText(description).skills.includes('Quarkus'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Quarkus'), expected);
  }
});

test('recognizes Micronaut on resumes and job descriptions', () => {
  for (const [name, expected] of [['Micronaut', true], ['micronaut', true], ['Micro naut', true], ['MyMicronaut', false], ['MicronautExtra', false]]) {
    const description = `使用 ${name} 构建微服务应用`;
    assert.equal(parseResumeText(description).skills.includes('Micronaut'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Micronaut'), expected);
  }
});

test('recognizes Flyway on resumes and job descriptions', () => {
  for (const [name, expected] of [['Flyway', true], ['flyway', true], ['Fly way', true], ['MyFlyway', false], ['FlywayExtra', false]]) {
    const description = `使用 ${name} 管理数据库迁移`;
    assert.equal(parseResumeText(description).skills.includes('Flyway'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Flyway'), expected);
  }
});

test('recognizes Liquibase on resumes and job descriptions', () => {
  for (const [name, expected] of [['Liquibase', true], ['liquibase', true], ['Liqui base', true], ['MyLiquibase', false], ['LiquibaseExtra', false]]) {
    const description = `使用 ${name} 管理数据库版本`;
    assert.equal(parseResumeText(description).skills.includes('Liquibase'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Liquibase'), expected);
  }
});

test('recognizes MapStruct on resumes and job descriptions', () => {
  for (const [name, expected] of [['MapStruct', true], ['mapstruct', true], ['Map Struct', true], ['MyMapStruct', false], ['MapStructExtra', false]]) {
    const description = `使用 ${name} 实现对象映射`;
    assert.equal(parseResumeText(description).skills.includes('MapStruct'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('MapStruct'), expected);
  }
});


test('recognizes Testcontainers on resumes and job descriptions', () => {
  for (const [name, expected] of [['Testcontainers', true], ['testcontainers', true], ['Test containers', true], ['MyTestcontainers', false], ['TestcontainersExtra', false]]) {
    const description = `使用 ${name} 编写容器集成测试`;
    assert.equal(parseResumeText(description).skills.includes('Testcontainers'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Testcontainers'), expected);
  }
});


test('recognizes HikariCP on resumes and job descriptions', () => {
  for (const [name, expected] of [['HikariCP', true], ['hikaricp', true], ['Hikari CP', true], ['MyHikariCP', false], ['HikariCPExtra', false]]) {
    const description = `使用 ${name} 管理数据库连接池`;
    assert.equal(parseResumeText(description).skills.includes('HikariCP'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('HikariCP'), expected);
  }
});


test('recognizes Resilience4j on resumes and job descriptions', () => {
  for (const [name, expected] of [['Resilience4j', true], ['resilience4j', true], ['Resilience 4j', true], ['MyResilience4j', false], ['Resilience4jExtra', false]]) {
    const description = `使用 ${name} 实现服务熔断`;
    assert.equal(parseResumeText(description).skills.includes('Resilience4j'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Resilience4j'), expected);
  }
});

test('recognizes Lombok on resumes and job descriptions', () => {
  for (const [name, expected] of [['Lombok', true], ['lombok', true], ['Lom bok', true], ['MyLombok', false], ['LombokExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 数据访问与后端开发。`;
    assert.equal(parseResumeText(description).skills.includes('Lombok'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('Lombok'), expected);
  }
});

test('recognizes jOOQ on resumes and job descriptions', () => {
  for (const [name, expected] of [['jOOQ', true], ['jooq', true], ['j OOQ', true], ['MyjOOQ', false], ['jOOQExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 数据访问与后端开发。`;
    assert.equal(parseResumeText(description).skills.includes('jOOQ'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('jOOQ'), expected);
  }
});

test('recognizes JDBC on resumes and job descriptions', () => {
  for (const [name, expected] of [['JDBC', true], ['jdbc', true], ['JD BC', true], ['MyJDBC', false], ['JDBCExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 数据访问与后端开发。`;
    assert.equal(parseResumeText(description).skills.includes('JDBC'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 后端工程师', description }).tags.includes('JDBC'), expected);
  }
});

test('recognizes OpenSearch on resumes and job descriptions', () => {
  for (const [name, expected] of [["OpenSearch", true], ["opensearch", true], ["Open Search", true], ["MyOpenSearch", false], ["OpenSearchExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('OpenSearch'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('OpenSearch'), expected);
  }
});

test('recognizes DynamoDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["DynamoDB", true], ["dynamodb", true], ["Dynamo DB", true], ["MyDynamoDB", false], ["DynamoDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('DynamoDB'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('DynamoDB'), expected);
  }
});

test('recognizes Neo4j on resumes and job descriptions', () => {
  for (const [name, expected] of [["Neo4j", true], ["neo4j", true], ["Neo 4j", true], ["MyNeo4j", false], ["Neo4jExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('Neo4j'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Neo4j'), expected);
  }
});

test('recognizes Cassandra on resumes and job descriptions', () => {
  for (const [name, expected] of [["Cassandra", true], ["cassandra", true], ["Cass andra", true], ["MyCassandra", false], ["CassandraExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('Cassandra'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Cassandra'), expected);
  }
});

test('recognizes Couchbase on resumes and job descriptions', () => {
  for (const [name, expected] of [["Couchbase", true], ["couchbase", true], ["Couch base", true], ["MyCouchbase", false], ["CouchbaseExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('Couchbase'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Couchbase'), expected);
  }
});

test('recognizes TimescaleDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["TimescaleDB", true], ["timescaledb", true], ["Timescale DB", true], ["MyTimescaleDB", false], ["TimescaleDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据存储与查询服务开发。`;
    assert.equal(parseResumeText(description).skills.includes('TimescaleDB'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('TimescaleDB'), expected);
  }
});

test('recognizes InfluxDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["InfluxDB", true], ["influxdb", true], ["Influx DB", true], ["MyInfluxDB", false], ["InfluxDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('InfluxDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('InfluxDB'), expected);
  }
});

test('recognizes TiDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["TiDB", true], ["tidb", true], ["Ti DB", true], ["MyTiDB", false], ["TiDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('TiDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('TiDB'), expected);
  }
});

test('recognizes Vitess on resumes and job descriptions', () => {
  for (const [name, expected] of [["Vitess", true], ["vitess", true], ["Vi tess", true], ["MyVitess", false], ["VitessExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Vitess'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('Vitess'), expected);
  }
});


test('recognizes RocksDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["RocksDB", true], ["rocksdb", true], ["Rocks DB", true], ["MyRocksDB", false], ["RocksDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('RocksDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('RocksDB'), expected);
  }
});


test('recognizes ScyllaDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["ScyllaDB", true], ["scylladb", true], ["Scylla DB", true], ["MyScyllaDB", false], ["ScyllaDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('ScyllaDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('ScyllaDB'), expected);
  }
});


test('recognizes YugabyteDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["YugabyteDB", true], ["yugabytedb", true], ["Yugabyte DB", true], ["MyYugabyteDB", false], ["YugabyteDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('YugabyteDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('YugabyteDB'), expected);
  }
});


test('recognizes CockroachDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["CockroachDB", true], ["cockroachdb", true], ["Cockroach DB", true], ["MyCockroachDB", false], ["CockroachDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('CockroachDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('CockroachDB'), expected);
  }
});


test('recognizes Aerospike on resumes and job descriptions', () => {
  for (const [name, expected] of [["Aerospike", true], ["aerospike", true], ["Aero spike", true], ["MyAerospike", false], ["AerospikeExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Aerospike'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('Aerospike'), expected);
  }
});


test('recognizes ArangoDB on resumes and job descriptions', () => {
  for (const [name, expected] of [["ArangoDB", true], ["arangodb", true], ["Arango DB", true], ["MyArangoDB", false], ["ArangoDBExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责数据平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('ArangoDB'), expected);
    assert.equal(analyzeJobDescription({ title: '数据工程师', description }).tags.includes('ArangoDB'), expected);
  }
});

test('recognizes Memcached on resumes and job descriptions', () => {
  for (const [name, expected] of [["Memcached", true], ["memcached", true], ["Mem cached", true], ["MyMemcached", false], ["MemcachedExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责后端平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Memcached'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Memcached'), expected);
  }
});

test('recognizes NATS on resumes and job descriptions', () => {
  for (const [name, expected] of [["NATS", true], ["nats", true], ["N ATS", true], ["MyNATS", false], ["NATSExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责后端平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('NATS'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('NATS'), expected);
  }
});

test('recognizes ZeroMQ on resumes and job descriptions', () => {
  for (const [name, expected] of [["ZeroMQ", true], ["zeromq", true], ["Zero MQ", true], ["MyZeroMQ", false], ["ZeroMQExtra", false]]) {
    const description = `岗位要求：熟悉 ${name}，负责后端平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('ZeroMQ'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('ZeroMQ'), expected);
  }
});

test('normalizes fullwidth HR stage filters before selecting candidates', () => {
  const candidates = [
    { ...CANDIDATES[0], id: 'submitted', submittedJobIds: [JOBS[0].id] },
    { ...CANDIDATES[0], id: 'pending', submittedJobIds: [] },
  ];
  for (const stage of ['ＮＯＴ ＳＵＢＭＩＴＴＥＤ', 'ｎｏｔ－ｓｕｂｍｉｔｔｅｄ']) {
    assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage }).map((candidate) => candidate.id), ['pending']);
  }
  assert.deepEqual(filterHrCandidatesForReview(candidates, JOBS, { stage: 'ＳＵＢＭＩＴＴＥＤ' }).map((candidate) => candidate.id), ['submitted']);
});

test('recognizes Pulsar on resumes and job descriptions', () => {
  for (const [name, expected] of [['Pulsar', true], ['pulsar', true], ['Pul sar', true], ['MyPulsar', false], ['PulsarExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责消息平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Pulsar'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Pulsar'), expected);
  }
});

test('recognizes ActiveMQ on resumes and job descriptions', () => {
  for (const [name, expected] of [['ActiveMQ', true], ['activemq', true], ['Active MQ', true], ['MyActiveMQ', false], ['ActiveMQExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责后端平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('ActiveMQ'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('ActiveMQ'), expected);
  }
});

test('recognizes Hazelcast on resumes and job descriptions', () => {
  for (const [name, expected] of [['Hazelcast', true], ['hazelcast', true], ['Hazel cast', true], ['MyHazelcast', false], ['HazelcastExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责缓存平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Hazelcast'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Hazelcast'), expected);
  }
});

 test('recognizes Nginx on resumes and job descriptions', () => {
  for (const [name, expected] of [['Nginx', true], ['nginx', true], ['Ng inx', true], ['MyNginx', false], ['NginxExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责网关平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('Nginx'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Nginx'), expected);
  }
});

test('recognizes HAProxy on resumes and job descriptions', () => {
  for (const [name, expected] of [['HAProxy', true], ['haproxy', true], ['HA Proxy', true], ['MyHAProxy', false], ['HAProxyExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责负载均衡平台开发。`;
    assert.equal(parseResumeText(description).skills.includes('HAProxy'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('HAProxy'), expected);
  }
});

test('recognizes Traefik on resumes and job descriptions', () => {
  for (const [name, expected] of [['Traefik', true], ['traefik', true], ['Trae fik', true], ['MyTraefik', false], ['TraefikExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责云原生网关开发。`;
    assert.equal(parseResumeText(description).skills.includes('Traefik'), expected);
    assert.equal(analyzeJobDescription({ title: '后端工程师', description }).tags.includes('Traefik'), expected);
  }
});

 test('recognizes CMake build skills in resumes and jobs', () => {
  for (const [name, expected] of [['CMake', true], ['cmake', true], ['C Make', true], ['MyCMake', false], ['CMakeExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建系统开发。`;
    assert.equal(parseResumeText(description).skills.includes('CMake'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('CMake'), expected);
  }
});

 test('recognizes Ninja build skills in resumes and jobs', () => {
  for (const [name, expected] of [['Ninja', true], ['ninja', true], ['Nin ja', true], ['MyNinja', false], ['NinjaExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建系统开发。`;
    assert.equal(parseResumeText(description).skills.includes('Ninja'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('Ninja'), expected);
  }
});

 test('recognizes Bazel build skills in resumes and jobs', () => {
  for (const [name, expected] of [['Bazel', true], ['bazel', true], ['Ba zel', true], ['MyBazel', false], ['BazelExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建系统开发。`;
    assert.equal(parseResumeText(description).skills.includes('Bazel'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('Bazel'), expected);
  }
});

 test('recognizes Meson tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Meson', true], ['mESON', true], ['Me son', true], ['MyMeson', false], ['MesonExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建工具开发。`;
    assert.equal(parseResumeText(description).skills.includes('Meson'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('Meson'), expected);
  }
});

 test('recognizes Conan tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Conan', true], ['cONAN', true], ['Co nan', true], ['MyConan', false], ['ConanExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建工具开发。`;
    assert.equal(parseResumeText(description).skills.includes('Conan'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('Conan'), expected);
  }
});

 test('recognizes vcpkg tooling in resumes and jobs', () => {
  for (const [name, expected] of [['vcpkg', true], ['VCPKG', true], ['vc pkg', true], ['Myvcpkg', false], ['vcpkgExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责构建工具开发。`;
    assert.equal(parseResumeText(description).skills.includes('vcpkg'), expected);
    assert.equal(analyzeJobDescription({ title: '构建工程师', description }).tags.includes('vcpkg'), expected);
  }
});

test('recognizes Podman container tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Podman', true], ['podman', true], ['Pod man', true], ['MyPodman', false], ['PodmanExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责容器镜像构建。`;
    assert.equal(parseResumeText(description).skills.includes('Podman'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Podman'), expected);
  }
});

test('recognizes Buildah container tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Buildah', true], ['buildah', true], ['Build ah', true], ['MyBuildah', false], ['BuildahExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责容器镜像构建。`;
    assert.equal(parseResumeText(description).skills.includes('Buildah'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Buildah'), expected);
  }
});

test('recognizes Kaniko container tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Kaniko', true], ['kaniko', true], ['Ka niko', true], ['MyKaniko', false], ['KanikoExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责容器镜像构建。`;
    assert.equal(parseResumeText(description).skills.includes('Kaniko'), expected);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Kaniko'), expected);
  }
});

test('recognizes SolidJS frontend skills in resumes and jobs', () => {
  for (const [name, expected] of [['SolidJS', true], ['SOLIDJS', true], ['Solid JS', true], ['MySolidJS', false], ['SolidJSExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('SolidJS'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('SolidJS'), expected);
  }
});

test('recognizes Alpine.js frontend skills in resumes and jobs', () => {
  for (const [name, expected] of [['Alpine.js', true], ['ALPINE.JS', true], ['Alpine JS', true], ['MyAlpine.js', false], ['Alpine.jsExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('Alpine.js'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('Alpine.js'), expected);
  }
});

test('recognizes Preact frontend skills in resumes and jobs', () => {
  for (const [name, expected] of [['Preact', true], ['PREACT', true], ['Pre act', true], ['MyPreact', false], ['PreactExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('Preact'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('Preact'), expected);
  }
});

test('recognizes Qwik frontend tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Qwik', true], ['QWIK', true], ['Q wik', true], ['MyQwik', false], ['QwikExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('Qwik'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('Qwik'), expected);
  }
});

test('recognizes LitElement frontend tooling in resumes and jobs', () => {
  for (const [name, expected] of [['LitElement', true], ['LITELEMENT', true], ['Lit Element', true], ['MyLitElement', false], ['LitElementExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('LitElement'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('LitElement'), expected);
  }
});

test('recognizes Stencil frontend tooling in resumes and jobs', () => {
  for (const [name, expected] of [['Stencil', true], ['STENCIL', true], ['Sten cil', true], ['MyStencil', false], ['StencilExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责前端应用开发。`;
    assert.equal(parseResumeText(description).skills.includes('Stencil'), expected);
    assert.equal(analyzeJobDescription({ title: '前端工程师', description }).tags.includes('Stencil'), expected);
  }
});

 test('recognizes WebdriverIO testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['WebdriverIO', true], ['WEBDRIVERIO', true], ['Webdriver IO', true], ['MyWebdriverIO', false], ['WebdriverIOExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('WebdriverIO'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('WebdriverIO'), expected);
  }
});

 test('recognizes Nightwatch testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Nightwatch', true], ['NIGHTWATCH', true], ['Night watch', true], ['MyNightwatch', false], ['NightwatchExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Nightwatch'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Nightwatch'), expected);
  }
});

 test('recognizes TestCafe testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['TestCafe', true], ['TESTCAFE', true], ['Test Cafe', true], ['MyTestCafe', false], ['TestCafeExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('TestCafe'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('TestCafe'), expected);
  }
});

 test('recognizes Appium mobile testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Appium', true], ['APPIUM', true], ['App ium', true], ['MyAppium', false], ['AppiumExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责移动应用自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Appium'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Appium'), expected);
  }
});

test('recognizes Detox mobile testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Detox', true], ['DETOX', true], ['De tox', true], ['MyDetox', false], ['DetoxExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责移动应用自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Detox'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Detox'), expected);
  }
});

test('recognizes Robot Framework testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Robot Framework', true], ['ROBOT FRAMEWORK', true], ['RobotFramework', true], ['Robot Frame work', true], ['MyRobotFramework', false], ['RobotFrameworkExtra', false], ['Robot', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责验收自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Robot Framework'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Robot Framework'), expected);
  }
});

test('recognizes JMeter performance testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['JMeter', true], ['JMETER', true], ['J Meter', true], ['MyJMeter', false], ['JMeterExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责接口压力测试。`;
    assert.equal(parseResumeText(description).skills.includes('JMeter'), expected);
    assert.equal(analyzeJobDescription({ title: '性能测试工程师', description }).tags.includes('JMeter'), expected);
  }
});

test('recognizes Gatling performance testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Gatling', true], ['GATLING', true], ['Gat ling', true], ['MyGatling', false], ['GatlingExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责服务负载测试。`;
    assert.equal(parseResumeText(description).skills.includes('Gatling'), expected);
    assert.equal(analyzeJobDescription({ title: '性能测试工程师', description }).tags.includes('Gatling'), expected);
  }
});

test('recognizes Locust performance testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Locust', true], ['LOCUST', true], ['Lo cust', true], ['MyLocust', false], ['LocustExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责分布式压力测试。`;
    assert.equal(parseResumeText(description).skills.includes('Locust'), expected);
    assert.equal(analyzeJobDescription({ title: '性能测试工程师', description }).tags.includes('Locust'), expected);
  }
});

test('recognizes WireMock API testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['WireMock', true], ['WIREMOCK', true], ['Wire Mock', true], ['MyWireMock', false], ['WireMockExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责接口模拟测试。`;
    assert.equal(parseResumeText(description).skills.includes('WireMock'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('WireMock'), expected);
  }
});

test('recognizes Cucumber acceptance testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Cucumber', true], ['CUCUMBER', true], ['Cucum ber', true], ['MyCucumber', false], ['CucumberExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责行为驱动验收测试。`;
    assert.equal(parseResumeText(description).skills.includes('Cucumber'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Cucumber'), expected);
  }
});

test('recognizes SpecFlow acceptance testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['SpecFlow', true], ['SPECFLOW', true], ['Spec Flow', true], ['MySpecFlow', false], ['SpecFlowExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责自动化验收测试。`;
    assert.equal(parseResumeText(description).skills.includes('SpecFlow'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('SpecFlow'), expected);
  }
});

test('recognizes Chai assertion skills in resumes and jobs', () => {
  for (const [name, expected] of [['Chai', true], ['CHAI', true], ['Ch ai', true], ['MyChai', false], ['ChaiExtra', false], ['Chain', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责接口断言测试。`;
    assert.equal(parseResumeText(description).skills.includes('Chai'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Chai'), expected);
  }
});

test('recognizes Sinon test double skills in resumes and jobs', () => {
  for (const [name, expected] of [['Sinon', true], ['SINON', true], ['Si non', true], ['MySinon', false], ['SinonExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责测试桩与模拟对象开发。`;
    assert.equal(parseResumeText(description).skills.includes('Sinon'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Sinon'), expected);
  }
});

test('recognizes Supertest HTTP testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Supertest', true], ['SUPERTEST', true], ['Super test', true], ['MySupertest', false], ['SupertestExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 HTTP 接口集成测试。`;
    assert.equal(parseResumeText(description).skills.includes('Supertest'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Supertest'), expected);
  }
});

test('recognizes NUnit testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['NUnit', true], ['NUNIT', true], ['N Unit', true], ['MyNUnit', false], ['NUnitExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 .NET 单元测试。`;
    assert.equal(parseResumeText(description).skills.includes('NUnit'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('NUnit'), expected);
  }
});

test('recognizes xUnit testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['xUnit', true], ['XUNIT', true], ['x Unit', true], ['MyxUnit', false], ['xUnitExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 .NET 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('xUnit'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('xUnit'), expected);
  }
});

test('recognizes MSTest testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['MSTest', true], ['MSTEST', true], ['MS Test', true], ['MyMSTest', false], ['MSTestExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 .NET 测试用例开发。`;
    assert.equal(parseResumeText(description).skills.includes('MSTest'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('MSTest'), expected);
  }
});

test('recognizes PHPUnit testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['PHPUnit', true], ['phpunit', true], ['PHP Unit', true], ['MyPHPUnit', false], ['PHPUnitExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 PHP 单元测试。`;
    assert.equal(parseResumeText(description).skills.includes('PHPUnit'), expected);
    assert.equal(analyzeJobDescription({ title: 'PHP 测试工程师', description }).tags.includes('PHPUnit'), expected);
  }
});

test('recognizes RSpec testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['RSpec', true], ['rspec', true], ['R Spec', true], ['MyRSpec', false], ['RSpecExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Ruby 单元测试。`;
    assert.equal(parseResumeText(description).skills.includes('RSpec'), expected);
    assert.equal(analyzeJobDescription({ title: 'Ruby 测试工程师', description }).tags.includes('RSpec'), expected);
  }
});

test('recognizes Capybara testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Capybara', true], ['CAPYBARA', true], ['Capy bara', true], ['MyCapybara', false], ['CapybaraExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Ruby 网页验收测试。`;
    assert.equal(parseResumeText(description).skills.includes('Capybara'), expected);
    assert.equal(analyzeJobDescription({ title: 'Ruby 测试工程师', description }).tags.includes('Capybara'), expected);
  }
});

test('recognizes Spock testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Spock', true], ['SPOCK', true], ['Spo ck', true], ['MySpock', false], ['SpockExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Groovy 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Spock'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Spock'), expected);
  }
});

test('recognizes ScalaTest testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['ScalaTest', true], ['SCALATEST', true], ['Scala Test', true], ['MyScalaTest', false], ['ScalaTestExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Scala 单元测试。`;
    assert.equal(parseResumeText(description).skills.includes('ScalaTest'), expected);
    assert.equal(analyzeJobDescription({ title: 'Scala 测试工程师', description }).tags.includes('ScalaTest'), expected);
  }
});

test('recognizes Kotest testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Kotest', true], ['KOTEST', true], ['Ko test', true], ['MyKotest', false], ['KotestExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Kotlin 单元测试。`;
    assert.equal(parseResumeText(description).skills.includes('Kotest'), expected);
    assert.equal(analyzeJobDescription({ title: 'Kotlin 测试工程师', description }).tags.includes('Kotest'), expected);
  }
});

test('recognizes MockK testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['MockK', true], ['MOCKK', true], ['Mock K', true], ['MyMockK', false], ['MockKExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Kotlin 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('MockK'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('MockK'), expected);
  }
});

test('recognizes Robolectric testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Robolectric', true], ['ROBOLECTRIC', true], ['Robo lectric', true], ['MyRobolectric', false], ['RobolectricExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Android 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Robolectric'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Robolectric'), expected);
  }
});

test('recognizes Awaitility testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Awaitility', true], ['AWAITILITY', true], ['Await ility', true], ['MyAwaitility', false], ['AwaitilityExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Awaitility'), expected);
    assert.equal(analyzeJobDescription({ title: '测试工程师', description }).tags.includes('Awaitility'), expected);
  }
});

test('recognizes AssertJ testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['AssertJ', true], ['ASSERTJ', true], ['Assert J', true], ['MyAssertJ', false], ['AssertJExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('AssertJ'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 测试工程师', description }).tags.includes('AssertJ'), expected);
  }
});

test('recognizes Hamcrest testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Hamcrest', true], ['HAMCREST', true], ['Ham crest', true], ['MyHamcrest', false], ['HamcrestExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Hamcrest'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 测试工程师', description }).tags.includes('Hamcrest'), expected);
  }
});

test('recognizes EasyMock testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['EasyMock', true], ['EASYMOCK', true], ['Easy Mock', true], ['MyEasyMock', false], ['EasyMockExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责 Java 自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('EasyMock'), expected);
    assert.equal(analyzeJobDescription({ title: 'Java 测试工程师', description }).tags.includes('EasyMock'), expected);
  }
});

test('recognizes MockWebServer service testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['MockWebServer', true], ['MOCKWEBSERVER', true], ['Mock Web Server', true], ['MyMockWebServer', false], ['MockWebServerExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责服务接口自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('MockWebServer'), expected);
    assert.equal(analyzeJobDescription({ title: '接口测试工程师', description }).tags.includes('MockWebServer'), expected);
  }
});

test('recognizes Pact service testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['Pact', true], ['PACT', true], ['Pact.io', true], ['MyPact', false], ['PactExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责服务接口自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('Pact'), expected);
    assert.equal(analyzeJobDescription({ title: '接口测试工程师', description }).tags.includes('Pact'), expected);
  }
});

test('recognizes REST Assured service testing skills in resumes and jobs', () => {
  for (const [name, expected] of [['REST Assured', true], ['REST ASSURED', true], ['RestAssured', true], ['MyREST Assured', false], ['REST AssuredExtra', false]]) {
    const description = `岗位要求：熟悉 ${name}，负责服务接口自动化测试。`;
    assert.equal(parseResumeText(description).skills.includes('REST Assured'), expected);
    assert.equal(analyzeJobDescription({ title: '接口测试工程师', description }).tags.includes('REST Assured'), expected);
  }
});

test('skill evidence locates aliases in actual resume sections without crossing into later sections', () => {
  const profile = parseResumeText(`姓名：测试学生
核心技能：Python、JS
项目经历：使用 JS 制作校园活动页面
工作经历：使用 PostgreSQL 维护订单数据库
自我评价：熟悉 Python，愿意学习 Docker
教育背景：学习 Excel 基础课程`);
  assert.deepEqual(profile.skillEvidence.JavaScript.sources, ['技能区', '项目/经历']);
  assert.deepEqual(profile.skillEvidence.Python.sources, ['技能区']);
  assert.deepEqual(profile.skillEvidence.PostgreSQL.sources, ['项目/经历']);
  assert.ok(!profile.skillEvidence.Docker.sources.includes('项目/经历'));
  assert.deepEqual(profile.skillEvidence.SQL.sources, ['项目/经历']);
  assert.ok(!profile.skillEvidence.Excel.sources.includes('项目/经历'));
});

test('uses explicit preferred cities rather than locations mentioned in education and experience', () => {
  const profile = parseResumeText(`姓名：林一
学校：上海交通大学 计算机科学 本科
城市偏好：杭州 / 深圳
项目经历：参与北京团队的远程开发
核心技能：Python`);
  assert.deepEqual(profile.cityPreferences, ['杭州', '深圳']);
  const cityPoints = (city) => getScoreBreakdown(profile, analyzeJobDescription({
    title: '软件开发实习生', city, description: '使用 Python 开发服务。',
  })).find((item) => item.label === '地点匹配').points;
  assert.equal(cityPoints('杭州'), 10);
  assert.equal(cityPoints('深圳'), 10);
  assert.equal(cityPoints('上海'), 0);
  assert.equal(cityPoints('北京'), 0);
  assert.equal(cityPoints('远程'), 0);
  const unspecified = parseResumeText('姓名：林一\n学校：上海交通大学\n城市偏好：待补充');
  assert.deepEqual(unspecified.cityPreferences, []);
  const noExplicitPreference = parseResumeText('姓名：林一\n学校：上海交通大学');
  assert.ok(noExplicitPreference.cityPreferences.includes('上海'));
});
