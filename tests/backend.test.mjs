import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extractPdfText } from '../src/backend/pdf.js';
import { parseResumeProfile, parseResumeWithDeepSeek } from '../src/backend/deepseek.js';
import { extractResumeTextFromPdf, extractResumeTextWithOpenAI, shouldUseOcrTextExtraction } from '../src/backend/ocr.js';
import { clearSessionCookie, createSessionCookie, getSessionMaxAgeSeconds, hashPassword, parseCookieHeader, verifyPassword } from '../src/backend/auth.js';
import { decryptText, encryptText, hashLookup, isEncryptedText } from '../src/backend/secure-data.js';
import { APP_SCHEMA_SQL } from '../src/backend/schema.js';
import {
  addJob,
  createAccountUser,
  createResumeAndMatchRun,
  ensureAppData,
  createSession,
  deleteStudentResume,
  findSessionUser,
  getJobById,
  listHrCandidates,
  listJobs,
  listStudentApplications,
  normalizeStudentRegistrationInput,
  submitApplication,
  withdrawApplication,
} from '../src/backend/database.js';
import { parseResumeText } from '../src/matcher.js';
import { buildDownloadContentDisposition } from '../functions/api/hr/resume-download.js';
import { ensureSupportedResumeUpload, validateResumeText } from '../functions/api/resumes.js';
import { onRequestGet as getJobDetail } from '../functions/api/jobs/[id].js';
import { onRequest as runPagesMiddleware } from '../functions/_middleware.js';

function buildMinimalPdf(streamBody) {
  return new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length ${streamBody.length} >>
stream
${streamBody}
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);
}

function buildPdfWithStreams(streams) {
  return new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>
endobj
4 0 obj
<< /Length ${streams.content.length} >>
stream
${streams.content}
endstream
endobj
5 0 obj
<< /Length ${streams.toUnicode.length} >>
stream
${streams.toUnicode}
endstream
endobj
6 0 obj
<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEE+ResumeFont /ToUnicode 5 0 R >>
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);
}

function createD1TestDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  return {
    sqlite,
    d1: {
      batch(statements) {
        sqlite.exec('BEGIN');
        try {
          const results = statements.map((statement) => statement.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        let values = [];
        const prepared = {
          bind(...nextValues) {
            values = nextValues;
            return prepared;
          },
          run() {
            return statement.run(...values);
          },
          all() {
            return { results: statement.all(...values) };
          },
          first() {
            return statement.get(...values) ?? null;
          },
        };
        return prepared;
      },
    },
  };
}

function extractTableColumns(sql) {
  const tables = new Map();
  const tablePattern = /CREATE TABLE IF NOT EXISTS\s+(\w+)\s*\(([\s\S]*?)\)\s*;/g;
  let match;
  while ((match = tablePattern.exec(sql))) {
    const name = match[1];
    const columns = match[2]
      .split('\n')
      .map((line) => line.trim().replace(/,$/, '').trim())
      .filter((line) => line && !/^(?:FOREIGN KEY|PRIMARY KEY|UNIQUE|CHECK|CONSTRAINT)/i.test(line))
      .map((line) => line.split(/\s+/)[0])
      .filter(Boolean);
    tables.set(name, [...new Set(columns)]);
  }
  return tables;
}

test('extracts text from literal, array, and utf16 hex PDF text operators', async () => {
  const pdf = buildMinimalPdf(`BT
    (Davide Resume) Tj
    [(SQL) 120 (Python)] TJ
    <FEFF61555C3C9ED15DE54E1A59275B66> Tj
  ET`);

  const text = await extractPdfText(pdf);

  assert.match(text, /Davide Resume/);
  assert.match(text, /SQL Python/);
  assert.match(text, /慕尼黑工业大学/);
});

test('extracts text from PDFs that encode visible text through ToUnicode maps', async () => {
  const pdf = buildPdfWithStreams({
    content: `BT
      /F1 12 Tf
      <0102030405060708090A0B0C> Tj
    ET`,
    toUnicode: `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
1 begincodespacerange
<01> <0C>
endcodespacerange
12 beginbfchar
<01> <5927>
<02> <536B>
<03> <5FB7>
<04> <20>
<05> <0053>
<06> <0051>
<07> <004C>
<08> <20>
<09> <0050>
<0A> <0079>
<0B> <0074>
<0C> <0068>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`,
  });

  const text = await extractPdfText(pdf);

  assert.match(text, /大卫德 SQL Pyth/);
});

test('normalizes glyph-by-glyph resume text into readable lines', async () => {
  const pdf = buildMinimalPdf(`BT
    [(个) 0 (人) 0 (简) 0 (历)] TJ
    [(姓) 0 (名) 0 (：) 0 (大) 0 (卫) 0 (德)] TJ
    [(S) 0 (Q) 0 (L)] TJ
  ET`);

  const text = await extractPdfText(pdf);

  assert.match(text, /个人简历/);
  assert.match(text, /姓名：大卫德/);
  assert.match(text, /SQL/);
});

test('keeps usable PDF text when a later compressed stream is damaged', async () => {
  const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 24 >>
stream
BT (景萍 行政简历) Tj ET
endstream
endobj
5 0 obj
<< /Length 6 /Filter /FlateDecode >>
stream
broken
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);

  const text = await extractPdfText(pdf);

  assert.match(text, /景萍 行政简历/);
});

test('extracts text from ASCIIHexDecode PDF streams', async () => {
  const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 44 /Filter /ASCIIHexDecode >>
stream
42542028457863656C20E7AE80E58E862920546A204554>
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);

  const text = await extractPdfText(pdf);

  assert.match(text, /Excel 简历/);
});

test('extracts text from PDF streams that use AHx and Fl filter abbreviations', async () => {
  const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 75 /Filter [/AHx /Fl] >>
stream
789C730A51D00828CACF2D285170CD4BCFCC4B4D2DCACC4BD75408C952700D010091CD09AC>
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);

  const text = await extractPdfText(pdf);

  assert.match(text, /Prompt Engineering/);
});

test('extracts text from PDF streams that use ASCII85 and A85 filters', async () => {
  const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 42 /Filter [/A85] >>
stream
6<":?6t(7QA7Zl]ATN!2ALSa$C'nNiA,lT0~>
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);

  const text = await extractPdfText(pdf);

  assert.match(text, /Davide Resume/);
});

test('extracts text from PDF streams with nested stream dictionaries', async () => {
  const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 42 /DecodeParms << /Columns 1 /Predictor 12 >> /Filter /ASCIIHexDecode >>
stream
425420284E6573746564205064662053747265616D2920546A204554>
endstream
endobj
trailer
<< /Root 1 0 R >>
%%EOF`);

  const text = await extractPdfText(pdf);

  assert.match(text, /Nested Pdf Stream/);
});

test('infers the candidate name from labeled resume text instead of generic title', () => {
  const profile = parseResumeText(`个人简历
姓名：大卫德
学校：慕尼黑工业大学 统计学 本科 2026届
求职意向：数据分析实习
技能：SQL、Python、Tableau`);

  assert.equal(profile.name, '大卫德');
  assert.ok(profile.headline.includes('慕尼黑工业大学'));
  assert.equal(profile.target, '数据分析实习');
  assert.ok(profile.skills.includes('SQL'));
});

test('extracts and structures one-line Chinese resume PDF text into profile tags', async () => {
  const pdf = buildMinimalPdf(`BT
    (Werf基本资料实习经历电话：13800000000邮箱：student@example.com邓聖喆求职意向：影视媒体类方向姓后：邓聖喆籍贯：江西九江学历：专科性别：男院校：江西生物科技职业学院专业：助漫媒体制作技术湖口县融媒体|实习记者2025年7月——9月|九江主导多部短片/微电影创作，负责创意策划、脚本撰写、现场拍摄和后期剪辑调色。设计软件：熟练使用 PR、PS、AE、达芬奇、剪映。团队与执行：具有团队协作意识和项目推进能力。) Tj
  ET`);

  const text = await extractPdfText(pdf);
  const profile = parseResumeText(text);

  assert.equal(profile.name, '邓聖喆');
  assert.equal(profile.gender, '男');
  assert.equal(profile.target, '影视媒体类方向');
  assert.ok(profile.headline.includes('江西生物科技职业学院'));
  assert.ok(profile.headline.includes('动漫媒体制作技术'));
  assert.ok(profile.skills.includes('PR'));
  assert.ok(profile.skills.includes('剪映'));
  assert.ok(profile.softSkills.includes('团队协作'));
  assert.ok(profile.experiences.some((item) => item.includes('实习记者')));
  assert.ok(!profile.headline.includes('电话'));
  assert.ok(!profile.headline.includes('邮箱'));
});

test('parses resume text with DeepSeek JSON mode when an API key is configured', async () => {
  const calls = [];
  const profile = await parseResumeWithDeepSeek(
    { DEEPSEEK_API_KEY: 'test-key' },
    '李雷\n慕尼黑工业大学 统计学 本科 2026届\n求职意向：数据分析实习\n使用 SQL 和 Python 分析留存。',
    {
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: '李雷',
                  gender: '男',
                  headline: '慕尼黑工业大学 统计学 本科 2026届',
                  target: '数据分析实习',
                  cityPreferences: ['上海'],
                  skills: ['SQL', 'Python'],
                  languages: ['英文文档阅读'],
                  softSkills: ['结构化表达'],
                  experiences: ['使用 SQL 和 Python 分析留存。'],
                  interests: ['数据分析'],
                }),
              },
            },
          ],
        });
      },
    },
  );

  assert.equal(profile.name, '李雷');
  assert.deepEqual(profile.skills, ['SQL', 'Python']);
  assert.equal(profile.rawResume.includes('SQL'), true);
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'deepseek-v4-pro');
  assert.deepEqual(body.response_format, { type: 'json_object' });
});

test('parses OCR resume text with OpenAI structured output when DeepSeek is absent', async () => {
  const calls = [];
  const profile = await parseResumeProfile(
    { OPENAI_API_KEY: 'openai-test-key', OPENAI_PROFILE_MODEL: 'gpt-4o-mini' },
    '姓名：蒋纯\n性别：男\n学校：慕尼黑工业大学\n专业：电气工程及其自动化\n求职意向：设备运维实习\n技能：PLC、电气调试、AutoCAD',
    {
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return Response.json({
          output_text: JSON.stringify({
            name: '蒋纯',
            gender: '男',
            headline: '慕尼黑工业大学 电气工程及其自动化 本科',
            target: '设备运维实习',
            cityPreferences: ['上海'],
            skills: ['PLC', '电气调试', 'AutoCAD'],
            languages: [],
            softSkills: ['现场沟通'],
            experiences: ['负责生产设备日常巡检与维护，检查低压配电箱、变压器、电机运行状态。'],
            interests: ['设备运维'],
          }),
        });
      },
    },
  );

  assert.equal(profile.name, '蒋纯');
  assert.equal(profile.parser, 'openai-responses');
  assert.deepEqual(profile.skills.slice(0, 3), ['PLC', '电气调试', 'AutoCAD']);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer openai-test-key');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'gpt-4o-mini');
  assert.equal(body.store, false);
  assert.match(body.input[0].content[0].text, /严格 JSON/);
});

test('drops model-extracted resume claims that are not grounded in source text', async () => {
  const profile = await parseResumeWithDeepSeek(
    { DEEPSEEK_API_KEY: 'test-key' },
    '姓名：周实\n技能：SQL\n项目经历：使用 SQL 分析 300 条订单。\n邮箱：real@example.com',
    {
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        assert.doesNotMatch(body.messages[1].content, /real@example\.com/);
        assert.match(body.messages[0].content, /不可信数据/);
        return Response.json({
          choices: [{
            message: {
              content: JSON.stringify({
                name: '周实',
                skills: ['SQL', 'Kubernetes'],
                experiences: ['使用 SQL 分析 300 条订单。', '主导 Kubernetes 集群迁移并提升性能 99%。'],
                cityPreferences: ['北京'],
                softSkills: ['领导力'],
              }),
            },
          }],
        });
      },
    },
  );

  assert.deepEqual(profile.skills, ['SQL']);
  assert.ok(profile.experiences.some((item) => item.includes('300 条订单')));
  assert.ok(!profile.experiences.some((item) => item.includes('Kubernetes') || item.includes('99%')));
  assert.ok(!profile.cityPreferences.includes('北京'));
  assert.ok(profile.groundingDiscardedClaimCount >= 3);
});

test('keeps parser fallback warnings when model-based resume parsing fails', async () => {
  const profile = await parseResumeProfile(
    { DEEPSEEK_API_KEY: 'deepseek-test-key', OPENAI_API_KEY: 'openai-test-key' },
    '姓名：景萍\n求职意向：行政\n技能：Office、招聘',
    {
      fetchImpl: async (url) => {
        if (url.includes('deepseek')) {
          return new Response('upstream timeout', { status: 504 });
        }
        return new Response('bad gateway', { status: 502 });
      },
    },
  );

  assert.equal(profile.parser, 'rules');
  assert.match(profile.parserWarning, /DeepSeek resume parsing failed: 504/);
  assert.match(profile.parserWarning, /OpenAI resume parsing failed: 502/);
  assert.ok(profile.skills.includes('Office'));
});

test('decides when PDF text extraction should fall back to OCR', () => {
  assert.equal(shouldUseOcrTextExtraction(''), true);
  assert.equal(shouldUseOcrTextExtraction('个亲简历 特话 迎箱 与业'), true);
  assert.equal(
    shouldUseOcrTextExtraction('姓名：大卫德\n学校：慕尼黑工业大学\n专业：统计学\n技能：SQL、Python、Tableau\n求职意向：数据分析实习\n实习经历：使用 SQL 分析用户留存，并用 Python 清洗数据生成看板。'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Davide\nUniversity: Technical University of Munich\nMajor: Statistics\nSkills: SQL, Python, Tableau\nTarget Role: Data Analyst Intern\nExperience: Used SQL to analyze retention and Python to clean user data.'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('姓名：大卫德 学校：慕尼黑工业大学 专业：统计学 技能：SQL Python Tableau 实习经历：'.repeat(12)),
    true,
  );
});

test('keeps concise but clearly structured resume text on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction('姓名：林清\n学校：西华大学\n求职意向：行政实习\n技能：Office、文档写作'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nUniversity: Xihua University\nTarget Role: HR Intern\nSkills: Office, Recruiting'),
    false,
  );
});

test('keeps concise three-line resumes with direct contact and skills labels on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction('姓名：林清\n邮箱：linqing@example.com\n技能：Office、招聘台账、文档写作'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nEmail: lina@example.com\nSkills: Office, Recruiting, Scheduling'),
    false,
  );
});

test('keeps concise resumes with WeChat contact headers on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction('姓名：林清\n微信：linqing-hr\n技能：Office、招聘、面试排期'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nWeChat: lina-campus-ops\nSkills: Excel, Recruiting, Scheduling'),
    false,
  );
});

test('keeps concise resumes with phone and email contact label variants on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction('姓名：林清\n手机号：13800000000\n电子邮箱：linqing@example.com\n技能：Office、招聘、面试排期'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('姓名：林清\n联系电话：13800000000\n技能：Office、排期协调、文档写作'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nMobile: +49 151 23456789\nSkills: Excel, Recruiting, Scheduling'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nCell: +86 13800000000\nEmail: lina@example.com\nSkills: Office, Recruiting'),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction('Name: Lina\nTel: +49 151 23456789\nE-mail: lina@example.com\nSkills: Office, Recruiting'),
    false,
  );
});

test('keeps common English resume section labels on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Profile: Lina Chen\nContact: lina@example.com\nObjective: HR Intern\nProjects: Campus recruiting coordination',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Summary: Data-focused student\nLocation: Munich\nTechnical Skills: SQL, Python, Tableau\nEmployment History: Built weekly KPI dashboards',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nContact: lina@example.com\nTools: Notion, Slack, Jira',
    ),
    false,
  );
});

test('keeps modern English resume labels on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'LinkedIn: linkedin.com/in/lina\nPortfolio: lina.dev\nCertifications: Google Data Analytics\nAwards: Dean list',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Website: lina.dev\nGitHub: github.com/lina\nCore Competencies: SQL, Python\nCareer Highlights: Built KPI dashboards',
    ),
    false,
  );
});

test('keeps concise English contact-link resume headers on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nEmail: lina@example.com\nPortfolio: lina.dev',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Iris\nPhone Number: +49 151 23456789\nGitHub: github.com/iris',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Mira\nLinkedIn URL: linkedin.com/in/mira\nPortfolio URL: mira.dev',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Theo\nEmail Address: theo@example.com\nGitHub URL: github.com/theo',
    ),
    false,
  );
});

test('keeps leadership and coursework style English resume labels on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Leadership: Data club lead\nActivities: Recruiting fair\nCoursework: Statistics\nTools: SQL',
    ),
    false,
  );
});

test('keeps concise English resumes with professional experience headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Professional Experience: Data analyst intern\nSelected Projects: Funnel dashboard\nKey Skills: SQL, Python\nWork Authorization: EU student visa',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Education & Training: Technical University of Munich\nAcademic Projects: Retention model\nWork Authorization: Germany student permit\nKey Skills: Tableau, GA4',
    ),
    false,
  );
});

test('keeps concise English resumes with contact-information and relevant-experience headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Contact Information: lina@example.com\nEducation Background: Tongji University\nRelevant Experience: Campus recruiting support\nRelevant Projects: Hiring dashboard',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nProject Experience: Built interview tracker\nKey Skills: Excel, Recruiting\nWork Authorization: Germany student permit',
    ),
    false,
  );
});

test('keeps structured English resumes with visa and graduation headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Expected Graduation: 2027\nAvailability: 4 days per week\nLanguages: English, Mandarin\nVisa Status: Germany student residence permit',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Citizenship: China\nExpected Graduation: June 2027\nLanguages: English, German\nAvailability: Immediate',
    ),
    false,
  );
});

test('keeps concise English resumes with phone-number and technical-proficiencies headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Professional Summary: Business student with recruiting internship experience\nPhone Number: +49 151 23456789\nEmail Address: lina@example.com\nTechnical Proficiencies: Excel, Power Query',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Summary of Qualifications: Campus operations and data reporting\nPhone Number: +86 13800000000\nEmail Address: xu@example.com\nSkills & Tools: SQL, Tableau',
    ),
    false,
  );
});

test('accepts PDF resume uploads and rejects unsupported file types early', () => {
  assert.doesNotThrow(() => ensureSupportedResumeUpload({ name: 'resume.pdf', type: 'application/pdf', size: 1024 }));
  assert.doesNotThrow(() => ensureSupportedResumeUpload({ name: 'resume.pdf', type: 'application/x-pdf', size: 1024 }));
  assert.doesNotThrow(() => ensureSupportedResumeUpload({ name: 'resume.pdf', type: 'application/acrobat', size: 1024 }));
  assert.doesNotThrow(() => ensureSupportedResumeUpload({ name: 'resume.PDF', type: '', size: 2048 }));
  assert.doesNotThrow(() => ensureSupportedResumeUpload(
    { name: 'resume-upload', type: 'application/octet-stream', size: 2048 },
    new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
  ));
  assert.throws(
    () => ensureSupportedResumeUpload({ name: 'resume.png', type: 'image/png', size: 1024 }),
    /仅支持 PDF 简历上传/,
  );
  assert.throws(
    () => ensureSupportedResumeUpload(
      { name: 'resume-upload', type: 'application/octet-stream', size: 1024 },
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    ),
    /仅支持 PDF 简历上传/,
  );
  assert.throws(
    () => ensureSupportedResumeUpload(
      { name: 'resume.pdf', type: 'application/pdf', size: 1024 },
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]),
    ),
    /文件内容不是有效的 PDF/,
  );
  assert.throws(
    () => ensureSupportedResumeUpload({ name: 'resume.pdf', type: 'application/pdf', size: 0 }),
    /上传的 PDF 为空/,
  );
});

test('keeps short English resumes with nationality and notice-period headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Nationality: China\nNotice Period: 2 weeks\nLanguages: English\nSkills: Excel',
    ),
    false,
  );
});

test('keeps concise English resumes with personal-information and address headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Personal Information\nName: Lina Chen\nAddress: Shanghai\nSkill Set: Excel, Recruiting',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Date of Birth: 2004-01\nAddress: Munich\nLanguages: English, German\nSkills: SQL',
    ),
    false,
  );
});

test('keeps concise English resumes with location and start-availability headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Preferred City: Shanghai\nAvailable From: September 2026\nLanguages: English, German\nSkills: Excel',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Present Location: Munich\nAvailable to Start: Immediate\nLanguages: Mandarin, English\nSkills: SQL',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Current Location: Munich\nGitHub: github.com/lina\nSkills: SQL',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nAvailable to Join: 2 weeks\nSkills: Excel',
    ),
    false,
  );
});

test('keeps concise resumes with WhatsApp and preferred-location headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nWhatsApp: +49 151 23456789\nSkills: Excel, Recruiting',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Current Employer: Campus Club\nPreferred Location: Shanghai\nLanguages: English, Mandarin\nSkills: SQL',
    ),
    false,
  );
});

test('keeps concise English resumes with current-address and phone-no headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Current Address: Munich\nPhone No.: +49 151 23456789\nEmail ID: lina@example.com\nKey Skills: Excel, Recruiting',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nPhone No: +86 13800000000\nEmail ID: lina@example.com\nNotice: Immediate',
    ),
    false,
  );
});

test('keeps concise English resumes with contact-number, mail-id, and CTC headings on the PDF path', () => {
  assert.equal(
    shouldUseOcrTextExtraction(
      'Name: Lina\nContact Number: +49 151 23456789\nMail ID: lina@example.com\nCurrent CTC: 12 LPA\nSkills: Excel, Recruiting',
    ),
    false,
  );
  assert.equal(
    shouldUseOcrTextExtraction(
      'Profile Details\nContact Number: +86 13800000000\nMail ID: lina@example.com\nExpected CTC: 15 LPA\nAvailable to Join: Immediate',
    ),
    false,
  );
});

test('rejects empty, very short, and oversized extracted resume text', () => {
  assert.throws(() => validateResumeText(''), /至少需要 40 个字符/);
  assert.throws(() => validateResumeText('短简历'), /至少需要 40 个字符/);
  assert.throws(() => validateResumeText('x'.repeat(50_001)), /最多处理 50000/);
  assert.equal(validateResumeText('姓名：测试\n求职意向：数据分析实习\n技能：SQL、Python、Excel\n项目经历：使用 SQL 完成数据分析并输出报告，向团队汇报结果。').length > 40, true);
});

test('extracts resume text through OpenAI PDF OCR when configured', async () => {
  const calls = [];
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key', OPENAI_OCR_MODEL: 'gpt-4o-mini' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
      localText: '个亲简历',
    },
    {
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return Response.json({
          output: [
            {
              content: [
                {
                  text: '姓名：蒋纯\n性别：男\n学校：慕尼黑工业大学\n专业：电气工程及其自动化\n技能：PLC、电气调试',
                },
              ],
            },
          ],
        });
      },
    },
  );

  assert.equal(text.includes('姓名：蒋纯'), true);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer openai-test-key');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'gpt-4o-mini');
  assert.equal(body.store, false);
  assert.equal(body.input[0].content[0].type, 'input_file');
  assert.equal(body.input[0].content[0].filename, 'resume.pdf');
  assert.match(body.input[0].content[0].file_data, /^data:application\/pdf;base64,/);
  assert.equal(body.input[0].content[1].type, 'input_text');
  assert.match(body.input[0].content[1].text, /OCR\/文本抽取/);
});

test('normalizes fenced OCR output into plain resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '```text\n简历原文：\n姓名：大卫德\n学校：慕尼黑工业大学\n技能：SQL、Python\n```',
        }),
    },
  );

  assert.equal(text, '姓名：大卫德\n学校：慕尼黑工业大学\n技能：SQL、Python');
});

test('drops conversational OCR wrapper lines before resume parsing', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '以下是简历原文整理后的纯文本：\nOCR 结果如下：\n姓名：林可\n学校：慕尼黑工业大学\n技能：SQL、Python',
        }),
    },
  );

  assert.equal(text, '姓名：林可\n学校：慕尼黑工业大学\n技能：SQL、Python');
});

test('drops broader assistant-style OCR wrapper lines before resume parsing', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '当然可以，以下是整理后的简历文本：\n1. OCR 结果如下：\n姓名：周可\n学校：同济大学\n技能：Office、文档写作',
        }),
    },
  );

  assert.equal(text, '姓名：周可\n学校：同济大学\n技能：Office、文档写作');
});

test('strips broader English OCR handoff lines before resume parsing', async () => {
  const cases = [
    'Below is the extracted text from the resume attached below:',
    'OCR output is as follows:',
    'Resume text extracted from the attached PDF:',
  ];

  for (const preface of cases) {
    const text = await extractResumeTextWithOpenAI(
      { OPENAI_API_KEY: 'openai-test-key' },
      {
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
      },
      {
        fetchImpl: async () =>
          Response.json({
            output_text: `${preface}\nName: Lina\nSkills: Excel, Recruiting\nProjects: Hiring dashboard`,
          }),
      },
    );

    assert.equal(text, 'Name: Lina\nSkills: Excel, Recruiting\nProjects: Hiring dashboard');
  }
});

test('strips BOM and zero-width OCR artifacts from resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '\uFEFF姓名：周宁\u200B\n学校：慕尼黑工业大学\u2060\n技能：SQL、Python\u200D',
        }),
    },
  );

  assert.equal(text, '姓名：周宁\n学校：慕尼黑工业大学\n技能：SQL、Python');
});

test('normalizes soft hyphen and non-breaking spaces in OCR text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '姓\u00AD名：赵敏\u00A0\n学校：慕尼黑工业大学\u202F\n技能：SQL、Python',
        }),
    },
  );

  assert.equal(text, '姓名：赵敏\n学校：慕尼黑工业大学\n技能：SQL、Python');
});

test('strips common OCR wrapper lines before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '以下是从这份简历 PDF 中提取的纯文本内容：\n1. 识别结果如下：\n姓名：周宁\n学校：慕尼黑工业大学\n技能：SQL、Python',
        }),
    },
  );

  assert.equal(text, '姓名：周宁\n学校：慕尼黑工业大学\n技能：SQL、Python');
});

test('strips English OCR wrapper lines before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Here is the extracted resume text:\nBelow is the OCR result:\nName: Lina\nUniversity: Tongji University\nSkills: Excel, Recruiting',
        }),
    },
  );

  assert.equal(text, 'Name: Lina\nUniversity: Tongji University\nSkills: Excel, Recruiting');
});

test('strips polite English OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: "Certainly, here's the plain text extracted from the attached resume:\nName: Marina\nUniversity: LMU Munich\nSkills: SQL, Power BI",
        }),
    },
  );

  assert.equal(text, 'Name: Marina\nUniversity: LMU Munich\nSkills: SQL, Power BI');
});

test('strips attached-resume PDF English OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Please find the extracted text from the attached resume PDF below:\nName: Iris\nUniversity: LMU Munich\nSkills: Office, Recruiting',
        }),
    },
  );

  assert.equal(text, 'Name: Iris\nUniversity: LMU Munich\nSkills: Office, Recruiting');
});

test('strips plain-text content OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Below is the plain-text resume content extracted from the attached PDF:\nName: Iris\nUniversity: TUM\nSkills: SQL, Tableau',
        }),
    },
  );

  assert.equal(text, 'Name: Iris\nUniversity: TUM\nSkills: SQL, Tableau');
});

test('strips the-following-is OCR wrapper lines before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'The following is the plain text extracted from the attached resume:\nName: Lina\nUniversity: TUM\nSkills: SQL, Tableau',
        }),
    },
  );

  assert.equal(text, 'Name: Lina\nUniversity: TUM\nSkills: SQL, Tableau');
});

test('strips sure-the-following-is OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Sure - the following is the extracted text from the attached PDF:\nName: Marina\nUniversity: LMU Munich\nSkills: SQL, Power BI',
        }),
    },
  );

  assert.equal(text, 'Name: Marina\nUniversity: LMU Munich\nSkills: SQL, Power BI');
});

test('strips OCR wrapper lines that include parenthetical formatting notes', async () => {
  const chineseText = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '以下是从该 PDF 中提取的简历文本（按原格式整理）：\n姓名：林岚\n学校：浙江大学\n技能：SQL、Tableau',
        }),
    },
  );
  const englishText = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Here is the extracted resume text (kept in original layout):\nName: Lin Lan\nUniversity: Zhejiang University\nSkills: SQL, Tableau',
        }),
    },
  );

  assert.equal(chineseText, '姓名：林岚\n学校：浙江大学\n技能：SQL、Tableau');
  assert.equal(englishText, 'Name: Lin Lan\nUniversity: Zhejiang University\nSkills: SQL, Tableau');
});

test('strips passive English OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Below is the resume text extracted from the attached PDF:\nName: Zoe\nUniversity: TUM\nSkills: SQL, Tableau',
        }),
    },
  );

  assert.equal(text, 'Name: Zoe\nUniversity: TUM\nSkills: SQL, Tableau');
});

test('strips broader English OCR handoff prefaces before returning resume text', async () => {
  const attachedBelow = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Attached below is the extracted plain text from the attached resume PDF:\nName: Lina\nUniversity: TUM\nSkills: SQL, Tableau',
        }),
    },
  );
  const pleaseFind = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'Please find the extracted resume text below:\nName: Iris\nUniversity: LMU Munich\nSkills: Office, Recruiting',
        }),
    },
  );
  const extractedBelow = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: 'The resume text is extracted below:\nName: Marina\nUniversity: TUM\nSkills: SQL, Power BI',
        }),
    },
  );

  assert.equal(attachedBelow, 'Name: Lina\nUniversity: TUM\nSkills: SQL, Tableau');
  assert.equal(pleaseFind, 'Name: Iris\nUniversity: LMU Munich\nSkills: Office, Recruiting');
  assert.equal(extractedBelow, 'Name: Marina\nUniversity: TUM\nSkills: SQL, Power BI');
});

test('strips markdown-styled OCR prefaces before returning resume text', async () => {
  const chineseText = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '**以下是提取后的简历文本（已按原文换行整理）:**\n姓名：沈悦\n学校：复旦大学\n技能：SQL、Tableau',
        }),
    },
  );
  const englishText = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '**Here is the extracted resume text (cleaned formatting):**\nName: Iris\nUniversity: LMU Munich\nSkills: SQL, Recruiting',
        }),
    },
  );

  assert.equal(chineseText, '姓名：沈悦\n学校：复旦大学\n技能：SQL、Tableau');
  assert.equal(englishText, 'Name: Iris\nUniversity: LMU Munich\nSkills: SQL, Recruiting');
});

test('strips polite Chinese OCR prefaces before returning resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '好的，以下为从简历图片中识别出的文本内容：\n姓名：赵禾\n学校：复旦大学\n技能：Office、招聘',
        }),
    },
  );

  assert.equal(text, '姓名：赵禾\n学校：复旦大学\n技能：Office、招聘');
});

test('strips OCR page markers from extracted resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
    },
    {
      fetchImpl: async () =>
        Response.json({
          output_text: '第 1 页 / 共 3 页\n第 2 页， 共 3 页\nPg. 2 of 3\nPage No. 2\n姓名：赵禾\nPage 2 of 3\nPage 3, of 3\n学校：复旦大学\n2 / 3\n- 3 -\n技能：Office、招聘',
        }),
    },
  );

  assert.equal(text, '姓名：赵禾\n学校：复旦大学\n技能：Office、招聘');
});

test('routes low-quality PDF extraction through OCR before matching', async () => {
  const calls = [];
  const result = await extractResumeTextFromPdf(
    { OPENAI_API_KEY: 'openai-test-key' },
    new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    {
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
      extractTextImpl: async () => '',
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return Response.json({ output_text: '姓名：景萍\n求职意向：行政实习\n技能：Office、招聘协助' });
      },
    },
  );

  assert.equal(result.source, 'openai-ocr');
  assert.equal(result.text.includes('行政实习'), true);
  assert.equal(calls.length, 1);
});

test('normalizes legacy PDF mime types before OCR extraction', async () => {
  const resumeApi = await readFile(new URL('../functions/api/resumes.js', import.meta.url), 'utf8');

  assert.ok(resumeApi.includes("import { PDF_MIME_TYPES, validateResumeUpload } from '../../src/resume-upload.js'"));
  assert.ok(resumeApi.includes('const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46]'));
  assert.ok(resumeApi.includes('if (looksLikePdfBuffer(fileBytes)) return \'application/pdf\';'));
  assert.ok(resumeApi.includes("mimeType: normalizedMimeType"));
  assert.ok(resumeApi.includes("storedMimeType: normalizeResumeMimeType('', mimeType) || 'application/pdf'"));
});

test('can force all uploaded PDFs through OCR for demo mode', async () => {
  const result = await extractResumeTextFromPdf(
    { OPENAI_API_KEY: 'openai-test-key', OCR_MODE: 'always' },
    new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    {
      fileName: 'clean.pdf',
      extractTextImpl: async () => '姓名：大卫德\n学校：慕尼黑工业大学\n专业：统计学\n技能：SQL、Python\n实习经历：使用 SQL 分析用户留存。',
      fetchImpl: async () => Response.json({ output_text: '姓名：大卫德\n学校：慕尼黑工业大学\n专业：统计学\n技能：SQL、Python、Tableau' }),
    },
  );

  assert.equal(result.source, 'openai-ocr');
  assert.match(result.text, /Tableau/);
});

test('falls back to local PDF text if OCR is unavailable but text exists', async () => {
  const result = await extractResumeTextFromPdf(
    {},
    new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    {
      extractTextImpl: async () => '姓名：大卫德 学校：慕尼黑工业大学 专业：统计学 技能：SQL Python Tableau 实习经历：'.repeat(12),
      fetchImpl: async () => {
        throw new Error('should not be called');
      },
    },
  );

  assert.equal(result.source, 'pdf-text-fallback');
  assert.match(result.warning, /OPENAI_API_KEY/);
  assert.match(result.text, /慕尼黑工业大学/);
});

test('uses PBKDF2 for new passwords and still verifies legacy hashes', async () => {
  const first = await hashPassword('sample-password-123', 'fixed-salt');
  const second = await hashPassword('sample-password-123', 'fixed-salt');
  const legacyHash = 'e6e8c1b164bb9ba75b83ab16e01777d97267421725e2d81108006adb5a398a2a';

  assert.equal(first, second);
  assert.notEqual(first, 'sample-password-123');
  assert.match(first, /^pbkdf2-sha256\$120000\$[a-f0-9]{64}$/);
  assert.equal(await verifyPassword('sample-password-123', 'fixed-salt', first), true);
  assert.equal(await verifyPassword('wrong-password', 'fixed-salt', first), false);
  assert.equal(await verifyPassword('sample-password-123', 'fixed-salt', legacyHash), true);
  assert.equal(await verifyPassword('wrong-password', 'fixed-salt', legacyHash), false);
});

test('encrypts personal fields before database storage', async () => {
  const env = { OFFERMATE_ENCRYPTION_KEY: 'unit-test-encryption-key' };
  const encrypted = await encryptText(env, '蒋纯 · jiangchun@example.com');

  assert.equal(isEncryptedText(encrypted), true);
  assert.notEqual(encrypted, '蒋纯 · jiangchun@example.com');
  assert.equal(await decryptText(env, encrypted), '蒋纯 · jiangchun@example.com');
  assert.equal(await hashLookup(' JiangChun@Example.COM '), await hashLookup('jiangchun@example.com'));
});

test('refuses the local fallback encryption key in production mode', async () => {
  await assert.rejects(
    encryptText({ OFFERMATE_ENV: 'production' }, 'private resume'),
    /Production requires OFFERMATE_ENCRYPTION_KEY/,
  );
  await assert.rejects(
    encryptText({ OFFERMATE_ENV: 'production', OFFERMATE_ENCRYPTION_KEY: 'too-short' }, 'private resume'),
    /at least 32 characters/,
  );
});

test('parses cookie headers for session lookup', () => {
  assert.deepEqual(parseCookieHeader('theme=light; om_session=abc123; role=student'), {
    theme: 'light',
    om_session: 'abc123',
    role: 'student',
  });
});

test('keeps session parsing resilient for malformed cookies and sets explicit expiry attributes', () => {
  assert.deepEqual(parseCookieHeader('theme=light; om_session=%E0%A4%A; role=student'), {
    theme: 'light',
    om_session: '%E0%A4%A',
    role: 'student',
  });
  assert.deepEqual(parseCookieHeader('theme=light; om_session=\"abc%20123\"; role=student'), {
    theme: 'light',
    om_session: 'abc 123',
    role: 'student',
  });
  assert.deepEqual(parseCookieHeader('theme=light; om_session= "abc%20123" ; role=student'), {
    theme: 'light',
    om_session: 'abc 123',
    role: 'student',
  });
  assert.deepEqual(parseCookieHeader('theme=light; om_session="abc;123=="; =ignored; role=student'), {
    theme: 'light',
    om_session: 'abc;123==',
    role: 'student',
  });
  assert.deepEqual(parseCookieHeader('theme=light; om_session="abc\\"123"; role=student'), {
    theme: 'light',
    om_session: 'abc"123',
    role: 'student',
  });

  const secureCookie = createSessionCookie('abc123', 'https://offermate.example.com/login', 3600.8);
  assert.match(secureCookie, /om_session=abc123/);
  assert.match(secureCookie, /HttpOnly/);
  assert.match(secureCookie, /SameSite=Lax/);
  assert.match(secureCookie, /Max-Age=3600/);
  assert.match(secureCookie, /Expires=/);
  assert.match(secureCookie, /Priority=High/);
  assert.match(secureCookie, /Secure/);

  const localCookie = createSessionCookie('abc123', 'http://127.0.0.1:4173/login', 3600);
  assert.doesNotMatch(localCookie, /Secure/);

  const fallbackCookie = createSessionCookie('abc123', '/login', 3600);
  assert.match(fallbackCookie, /om_session=abc123/);
  assert.match(fallbackCookie, /Max-Age=3600/);
  assert.doesNotMatch(fallbackCookie, /Secure/);

  const clearedCookie = clearSessionCookie('https://offermate.example.com/logout');
  assert.match(clearedCookie, /Max-Age=0/);
  assert.match(clearedCookie, /Expires=Thu, 01 Jan 1970 00:00:00 GMT/);
  assert.match(clearedCookie, /Priority=High/);

  const fallbackClearedCookie = clearSessionCookie('/logout');
  assert.match(fallbackClearedCookie, /Max-Age=0/);
  assert.doesNotMatch(fallbackClearedCookie, /Secure/);
});

test('uses a shared env-configured session lifetime for cookies and database sessions', async (t) => {
  assert.equal(getSessionMaxAgeSeconds({ OFFERMATE_SESSION_MAX_AGE_SECONDS: '7200' }), 7200);
  assert.equal(getSessionMaxAgeSeconds({ SESSION_MAX_AGE_SECONDS: '86400' }), 86400);
  assert.equal(getSessionMaxAgeSeconds({ SESSION_MAX_AGE_SECONDS: 'broken' }), 60 * 60 * 24 * 7);
  assert.equal(getSessionMaxAgeSeconds({ SESSION_MAX_AGE_SECONDS: '30' }), 60 * 60);

  const cookie = createSessionCookie('env-token', 'https://offermate.example.com/login', getSessionMaxAgeSeconds({
    SESSION_MAX_AGE_SECONDS: '7200',
  }));
  assert.match(cookie, /Max-Age=7200/);

  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'session-window-test-key', SESSION_MAX_AGE_SECONDS: '7200' };

  await ensureAppData(env);
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run('user-session-window', 'window@example.com', '会话时长同学', new Date().toISOString());

  const session = await createSession(env, 'user-session-window', 'env-configured-session');
  const lifetimeSeconds = Math.round((Date.parse(session.expiresAt) - Date.parse(session.createdAt)) / 1000);

  assert.equal(lifetimeSeconds, 7200);
});

test('caps direct session cookie max-age values to the supported 30-day window', () => {
  const cookie = createSessionCookie('oversized-token', 'https://offermate.example.com/login', 60 * 60 * 24 * 365);

  assert.match(cookie, /Max-Age=2592000/);
  assert.doesNotMatch(cookie, /Max-Age=31536000/);
});

test('keeps the first session cookie when duplicate names appear in the header', () => {
  assert.deepEqual(parseCookieHeader('om_session=trusted-token; theme=dark; om_session=shadow-token'), {
    om_session: 'trusted-token',
    theme: 'dark',
  });
});

test('ignores leading comma fragments when cookie headers are merged by intermediaries', () => {
  assert.deepEqual(parseCookieHeader('theme=dark; , om_session=trusted-token; role=student'), {
    theme: 'dark',
    om_session: 'trusted-token',
    role: 'student',
  });
});

test('defines application tables for auth, jobs, resumes, matches, and applications', () => {
  [
    'CREATE TABLE IF NOT EXISTS users',
    'CREATE TABLE IF NOT EXISTS sessions',
    'CREATE TABLE IF NOT EXISTS jobs',
    'CREATE TABLE IF NOT EXISTS resumes',
    'CREATE TABLE IF NOT EXISTS match_runs',
    'CREATE TABLE IF NOT EXISTS match_scores',
    'CREATE TABLE IF NOT EXISTS applications',
  ].forEach((snippet) => {
    assert.ok(APP_SCHEMA_SQL.includes(snippet), `${snippet} missing`);
  });
  assert.ok(APP_SCHEMA_SQL.includes('idx_applications_user_job'));
});

test('creates idempotent student applications and lets students withdraw them', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'application-test-key' };
  const user = { id: 'user-application-test', role: 'student' };

  await ensureAppData(env);
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run(user.id, 'application@example.com', '投递测试同学', new Date().toISOString());

  await assert.rejects(
    submitApplication(env, user, 'data-analyst-intern'),
    /先上传并解析一份 PDF 简历/,
  );

  sqlite
    .prepare(
      `INSERT INTO resumes (id, user_id, file_name, raw_text, profile_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'resume-application-test',
      user.id,
      'resume.pdf',
      '姓名：投递测试同学 技能：SQL、Python',
      '{}',
      new Date().toISOString(),
    );

  const first = await submitApplication(env, user, 'data-analyst-intern');
  const duplicate = await submitApplication(env, user, 'data-analyst-intern');
  const listed = await listStudentApplications(env, user);

  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.application.id, first.application.id);
  assert.equal(listed.applications.length, 1);
  assert.equal(listed.applications[0].job.title, '数据分析实习生');
  assert.equal(listed.applications[0].resumeId, 'resume-application-test');

  await withdrawApplication(env, user, 'data-analyst-intern');
  assert.deepEqual((await listStudentApplications(env, user)).applications, []);
});

test('lets students delete only their own resume and dependent match history', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'resume-delete-test-key' };
  const user = { id: 'user-resume-delete', role: 'student' };
  const otherUser = { id: 'other-resume-user', role: 'student' };
  await ensureAppData(env);
  const createdAt = new Date().toISOString();
  for (const item of [user, otherUser]) {
    sqlite.prepare(`INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
      VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`).run(item.id, `${item.id}@example.com`, item.id, createdAt);
  }
  sqlite.prepare(`INSERT INTO resumes (id, user_id, file_name, raw_text, profile_json, created_at)
    VALUES ('resume-delete-target', ?, 'private.pdf', '[encrypted]', '{}', ?)`).run(user.id, createdAt);
  sqlite.prepare(`INSERT INTO match_runs (id, user_id, resume_id, created_at)
    VALUES ('run-delete-target', ?, 'resume-delete-target', ?)`).run(user.id, createdAt);
  sqlite.prepare(`INSERT INTO match_scores (id, run_id, job_id, score, level, matched_tags_json, reasons_json, explanation_json, created_at)
    VALUES ('score-delete-target', 'run-delete-target', 'data-analyst-intern', 70, '可投递', '[]', '[]', '{}', ?)`).run(createdAt);

  await assert.rejects(deleteStudentResume(env, otherUser, 'resume-delete-target'), /没有找到/);
  assert.ok(sqlite.prepare("SELECT id FROM resumes WHERE id = 'resume-delete-target'").get());
  const result = await deleteStudentResume(env, user, 'resume-delete-target');
  assert.deepEqual(result, { deleted: true, resumeId: 'resume-delete-target' });
  assert.equal(sqlite.prepare("SELECT id FROM resumes WHERE id = 'resume-delete-target'").get(), undefined);
  assert.equal(sqlite.prepare("SELECT id FROM match_runs WHERE id = 'run-delete-target'").get(), undefined);
  assert.equal(sqlite.prepare("SELECT id FROM match_scores WHERE id = 'score-delete-target'").get(), undefined);
});

test('replaces older sessions when the same user logs in again', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'session-test-key' };
  const userId = 'user-session-test';
  const createdAt = new Date().toISOString();

  await ensureAppData(env);
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run(userId, 'session@example.com', '会话测试同学', createdAt);

  await createSession(env, userId, 'session-old');
  await createSession(env, userId, 'session-new');

  const sessions = sqlite
    .prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId);

  assert.deepEqual(sessions.map((row) => row.id), ['session-new']);
  assert.equal((await findSessionUser(env, 'session-old')), null);
  assert.equal((await findSessionUser(env, 'session-new'))?.id, userId);
});

test('student applications API is role-guarded and supports list, submit, and withdraw', async () => {
  const applicationsApi = await readFile(new URL('../functions/api/applications.js', import.meta.url), 'utf8');

  assert.ok(applicationsApi.includes("requireUser(context, ['student'])"));
  assert.ok(applicationsApi.includes('onRequestGet'));
  assert.ok(applicationsApi.includes('onRequestPost'));
  assert.ok(applicationsApi.includes('onRequestDelete'));
  assert.ok(applicationsApi.includes('submitApplication'));
  assert.ok(applicationsApi.includes('withdrawApplication'));
});

test('schema and HR APIs support original resume download', async () => {
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');
  const downloadApi = await readFile(new URL('../functions/api/hr/resume-download.js', import.meta.url), 'utf8');
  const resumesApi = await readFile(new URL('../functions/api/resumes.js', import.meta.url), 'utf8');

  assert.ok(APP_SCHEMA_SQL.includes('file_data_base64 TEXT'));
  assert.ok(APP_SCHEMA_SQL.includes('mime_type TEXT'));
  assert.ok(databaseJs.includes('ensureResumeFileColumns'));
  assert.ok(databaseJs.includes('fileDataBase64'));
  assert.ok(databaseJs.includes('resumeDownloadUrl'));
  assert.ok(downloadApi.includes("requireUser(context, ['hr'])"));
  assert.ok(downloadApi.includes('Content-Disposition'));
  assert.ok(resumesApi.includes('MAX_STORED_RESUME_FILE_BYTES'));
  assert.ok(resumesApi.includes('createStoredResumeFilePayload'));
  assert.ok(resumesApi.includes('fileDataBase64: storedFileDataBase64'));
  assert.ok(resumesApi.includes('extractResumeTextFromPdf(env, buffer'));
  assert.ok(resumesApi.includes('textSource: extraction.source'));
});

test('HR candidate listing preserves extraction source and OCR fallback warnings', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'hr-candidate-test-key' };

  await ensureAppData(env);
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run('student-ocr-test', 'candidate@example.com', '候选人同学', new Date().toISOString());
  sqlite
    .prepare(
      `INSERT INTO resumes (
        id, user_id, file_name, raw_text, profile_json, text_source, extraction_warning, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'resume-ocr-test',
      'student-ocr-test',
      'candidate.pdf',
      '姓名：候选人同学\n技能：SQL、Python',
      JSON.stringify({ name: '候选人同学', skills: ['SQL', 'Python'] }),
      'pdf-text-fallback',
      'OpenAI OCR failed: 502 upstream timeout',
      new Date().toISOString(),
    );

  const payload = await listHrCandidates(env);

  assert.equal(payload.uploadedCandidates.length, 1);
  assert.equal(payload.uploadedCandidates[0].textSource, 'pdf-text-fallback');
  assert.equal(payload.uploadedCandidates[0].extractionWarning, 'OpenAI OCR failed: 502 upstream timeout');
  assert.equal(payload.uploadedCandidates[0].resumeDownloadUrl, '/api/hr/resume-download?id=resume-ocr-test');
});

test('HR candidate listing supports server-side search and stage filters', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'hr-filter-test-key' };

  await ensureAppData(env);
  const createdAt = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?), (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run(
      'student-submitted',
      'submitted@example.com',
      '已投候选人',
      createdAt,
      'student-upload-only',
      'upload@example.com',
      '待分流候选人',
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO resumes (
        id, user_id, file_name, raw_text, profile_json, text_source, extraction_warning, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'resume-submitted',
      'student-submitted',
      'submitted.pdf',
      '姓名：已投候选人\n学校：同济大学\n技能：SQL、Python',
      JSON.stringify({ name: '已投候选人', skills: ['SQL', 'Python'], target: '数据分析实习' }),
      'openai-ocr',
      '',
      createdAt,
      'resume-upload-only',
      'student-upload-only',
      'upload.pdf',
      '姓名：待分流候选人\n学校：复旦大学\n技能：Office、招聘',
      JSON.stringify({ name: '待分流候选人', skills: ['Office', '招聘'], target: 'HR 实习' }),
      'pdf-text-fallback',
      'OpenAI OCR failed: 502 upstream timeout',
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO applications (id, user_id, job_id, resume_id, status, created_at)
       VALUES (?, ?, ?, ?, 'submitted', ?)`,
    )
    .run('application-submitted', 'student-submitted', 'data-analyst-intern', 'resume-submitted', createdAt);
  sqlite
    .prepare(
      `INSERT INTO match_runs (id, user_id, resume_id, created_at)
       VALUES (?, ?, ?, ?), (?, ?, ?, ?)`,
    )
    .run(
      'match-run-submitted',
      'student-submitted',
      'resume-submitted',
      createdAt,
      'match-run-upload-only',
      'student-upload-only',
      'resume-upload-only',
      createdAt,
    );

  const submittedOnly = await listHrCandidates(env, { stage: 'submitted' });
  const uploadOnlySearch = await listHrCandidates(env, { stage: 'ocr-fallback', query: '待分流' });

  assert.equal(submittedOnly.totalCandidates, 2);
  assert.equal(submittedOnly.filteredCount, 1);
  assert.equal(submittedOnly.uploadedCandidates[0].id, 'student-submitted');
  assert.equal(submittedOnly.summary, '1 人 · 已投递 1');
  assert.equal(uploadOnlySearch.filteredCount, 1);
  assert.equal(uploadOnlySearch.uploadedCandidates[0].id, 'student-upload-only');
  assert.equal(uploadOnlySearch.uploadedCandidates[0].extractionWarning, 'OpenAI OCR failed: 502 upstream timeout');
});

test('HR fallback stage includes PDF-text fallback candidates even without an explicit warning string', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'hr-fallback-stage-test-key' };

  await ensureAppData(env);
  const createdAt = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run('student-fallback-stage', 'fallback@example.com', '保底候选人', createdAt);
  sqlite
    .prepare(
      `INSERT INTO resumes (
        id, user_id, file_name, raw_text, profile_json, text_source, extraction_warning, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'resume-fallback-stage',
      'student-fallback-stage',
      'fallback.pdf',
      '姓名：保底候选人\n技能：Office、招聘',
      JSON.stringify({ name: '保底候选人', skills: ['Office', '招聘'], target: 'HR 实习' }),
      'pdf-text-fallback',
      '',
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO match_runs (id, user_id, resume_id, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run('match-run-fallback-stage', 'student-fallback-stage', 'resume-fallback-stage', createdAt);

  const fallbackOnly = await listHrCandidates(env, { stage: 'ocr-fallback' });

  assert.equal(fallbackOnly.filteredCount, 1);
  assert.equal(fallbackOnly.uploadedCandidates[0].id, 'student-fallback-stage');
  assert.equal(fallbackOnly.uploadedCandidates[0].textSource, 'pdf-text-fallback');
});

test('HR stage filters normalize human-readable extraction aliases', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'hr-stage-alias-test-key' };

  await ensureAppData(env);
  const createdAt = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
       VALUES (?, ?, ?, 'student', 'salt', 'hash', ?), (?, ?, ?, 'student', 'salt', 'hash', ?), (?, ?, ?, 'student', 'salt', 'hash', ?)`,
    )
    .run(
      'student-native-pdf',
      'native@example.com',
      '原生提取候选人',
      createdAt,
      'student-openai-ocr',
      'ocr@example.com',
      'OCR 候选人',
      createdAt,
      'student-fallback-alias',
      'fallback-alias@example.com',
      '保底候选人',
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO resumes (
        id, user_id, file_name, raw_text, profile_json, text_source, extraction_warning, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'resume-native-pdf',
      'student-native-pdf',
      'native.pdf',
      '姓名：原生提取候选人\n技能：SQL',
      JSON.stringify({ name: '原生提取候选人', skills: ['SQL'], target: '数据分析实习' }),
      'pdf-text',
      '',
      createdAt,
      'resume-openai-ocr',
      'student-openai-ocr',
      'ocr.pdf',
      '姓名：OCR 候选人\n技能：Python',
      JSON.stringify({ name: 'OCR 候选人', skills: ['Python'], target: '算法实习' }),
      'openai-ocr',
      '',
      createdAt,
      'resume-fallback-alias',
      'student-fallback-alias',
      'fallback.pdf',
      '姓名：保底候选人\n技能：Office、招聘',
      JSON.stringify({ name: '保底候选人', skills: ['Office', '招聘'], target: 'HR 实习' }),
      'pdf-text-fallback',
      '',
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO match_runs (id, user_id, resume_id, created_at)
       VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)`,
    )
    .run(
      'match-run-native-pdf',
      'student-native-pdf',
      'resume-native-pdf',
      createdAt,
      'match-run-openai-ocr',
      'student-openai-ocr',
      'resume-openai-ocr',
      createdAt,
      'match-run-fallback-alias',
      'student-fallback-alias',
      'resume-fallback-alias',
      createdAt,
    );

  const nativePdfOnly = await listHrCandidates(env, { stage: 'native pdf extraction' });
  const ocrOnly = await listHrCandidates(env, { stage: 'ocr extraction' });
  const reviewOnly = await listHrCandidates(env, { stage: 'manual review queue' });

  assert.deepEqual(nativePdfOnly.uploadedCandidates.map((candidate) => candidate.id), ['student-native-pdf']);
  assert.deepEqual(ocrOnly.uploadedCandidates.map((candidate) => candidate.id), ['student-openai-ocr']);
  assert.deepEqual(reviewOnly.uploadedCandidates.map((candidate) => candidate.id), ['student-fallback-alias']);
});

test('HR candidates API forwards query params to server-side filters', async () => {
  const candidatesApi = await readFile(new URL('../functions/api/hr/candidates.js', import.meta.url), 'utf8');

  assert.ok(candidatesApi.includes("url.searchParams.get('query')"));
  assert.ok(candidatesApi.includes("url.searchParams.get('stage')"));
  assert.ok(candidatesApi.includes('listHrCandidates(context.env, { query, stage })'));
});

test('builds resume download headers with ascii fallback and utf-8 filename encoding', () => {
  const header = buildDownloadContentDisposition('大卫德 简历 2026".pdf');

  assert.match(header, /^attachment; filename="[_A-Za-z0-9 .'-]+"/);
  assert.match(header, /filename="___ __ 2026-\.pdf"/);
  assert.match(header, /filename\*=UTF-8''/);
  assert.match(header, /%E5%A4%A7%E5%8D%AB%E5%BE%B7/);
});

test('sanitizes control characters and path separators in download filenames', () => {
  const header = buildDownloadContentDisposition('  ../候选人\t简历\u0000v2?.pdf  ');

  assert.match(header, /filename="\.\.-___ __ v2-.pdf"/);
  assert.match(header, /filename\*=UTF-8''\.\.-%E5%80%99%E9%80%89%E4%BA%BA%20%E7%AE%80%E5%8E%86%20v2%3F.pdf/);
  assert.doesNotMatch(header, /[\u0000-\u001F\u007F]/);
});

test('builds a safe default download filename when resume metadata is missing', () => {
  const header = buildDownloadContentDisposition();

  assert.match(header, /filename="resume\.pdf"/);
  assert.match(header, /filename\*=UTF-8''resume\.pdf$/);
});

test('supports account admin users and exposes raw parsed resume text', async () => {
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');
  const usersApi = await readFile(new URL('../functions/api/admin/users.js', import.meta.url), 'utf8');

  assert.ok(APP_SCHEMA_SQL.includes("role IN ('student', 'hr', 'admin')"));
  assert.ok(databaseJs.includes('seedAdminUser'));
  assert.ok(databaseJs.includes('migrateUsersRoleCheck'));
  assert.ok(databaseJs.includes('users_with_admin'));
  assert.ok(!databaseJs.includes("user.role === 'admin' && String(error.message"));
  assert.ok(databaseJs.includes('rawText: await decryptResumeRawText'));
  assert.ok(databaseJs.includes('createAccountUser'));
  assert.ok(databaseJs.includes('deleteAccountUser'));
  assert.ok(databaseJs.includes('DELETE FROM sessions WHERE user_id = ?'));
  assert.ok(usersApi.includes("requireUser(context, ['admin'])"));
  assert.ok(usersApi.includes('onRequestPost'));
  assert.ok(usersApi.includes('onRequestDelete'));
});

test('uses environment-specific administrator password salt and hash', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = {
    APP_DB: d1,
    OFFERMATE_ENCRYPTION_KEY: 'admin-config-test-key',
    OFFERMATE_ADMIN_EMAIL: 'owner@example.com',
    OFFERMATE_ADMIN_NAME: '项目管理员',
    OFFERMATE_ADMIN_PASSWORD_SALT: 'deployment-specific-salt',
    OFFERMATE_ADMIN_PASSWORD_HASH: 'deployment-specific-hash',
  };

  await ensureAppData(env);
  const admin = sqlite.prepare("SELECT password_salt, password_hash FROM users WHERE role = 'admin'").get();

  assert.equal(admin.password_salt, env.OFFERMATE_ADMIN_PASSWORD_SALT);
  assert.equal(admin.password_hash, env.OFFERMATE_ADMIN_PASSWORD_HASH);
});

test('stores resume and user personal data through encrypted columns', async () => {
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');

  assert.ok(APP_SCHEMA_SQL.includes('email_lookup TEXT UNIQUE'));
  assert.ok(APP_SCHEMA_SQL.includes('email_cipher TEXT'));
  assert.ok(APP_SCHEMA_SQL.includes('name_cipher TEXT'));
  assert.ok(APP_SCHEMA_SQL.includes('raw_text_cipher TEXT'));
  assert.ok(APP_SCHEMA_SQL.includes('profile_json_cipher TEXT'));
  assert.match(databaseJs, /raw_text,\s*raw_text_cipher,\s*file_data_base64,\s*file_data_cipher,\s*mime_type,\s*text_source,\s*extraction_warning,\s*profile_json,\s*profile_json_cipher/);
  assert.ok(databaseJs.includes("raw_text = '[encrypted]'"));
  assert.ok(databaseJs.includes("profile_json = '{}'"));
  assert.ok(databaseJs.includes('findUserByEmail'));
  assert.ok(databaseJs.includes('email_lookup = ?'));
  assert.ok(!databaseJs.includes('davide123'));
  assert.ok(!databaseJs.includes('hr123'));
});

test('public registration is student-only and validates basic account fields', () => {
  const normalized = normalizeStudentRegistrationInput({
    name: '  新同学\t\n',
    email: 'New.Student@Example.COM ',
    password: 'student123',
    confirmPassword: 'student123',
    role: 'admin',
  });

  assert.deepEqual(normalized, {
    name: '新同学',
    email: 'new.student@example.com',
    password: 'student123',
    role: 'student',
  });
  assert.throws(
    () => normalizeStudentRegistrationInput({ name: '新同学', email: 'broken', password: 'student123' }),
    /邮箱格式/,
  );
  assert.throws(
    () => normalizeStudentRegistrationInput({ name: '新同学', email: 'a@example.com', password: '123' }),
    /至少 6 位/,
  );
  assert.throws(
    () => normalizeStudentRegistrationInput({
      name: '新同学',
      email: 'a@example.com',
      password: 'student123',
      confirmPassword: 'student456',
    }),
    /两次密码/,
  );
  assert.throws(
    () => normalizeStudentRegistrationInput({ name: '\u0000 \n\t', email: 'a@example.com', password: 'student123' }),
    /32 字以内的姓名/,
  );
});

test('account creation normalizes display names before encrypted storage', async () => {
  const { sqlite, d1 } = createD1TestDatabase();
  const env = { APP_DB: d1 };
  await ensureAppData(env);

  const user = await createAccountUser(env, {
    name: '  林\t青 \n同学  ',
    email: 'lin.qing@example.com',
    role: 'hr',
    password: 'student123',
  });

  const row = sqlite.prepare('SELECT name, name_cipher FROM users WHERE id = ?').get(user.id);
  assert.equal(row.name, '加密账号');
  assert.equal(await decryptText(env, row.name_cipher, ''), '林 青 同学');
});

test('registration API creates a student session without exposing role selection', async () => {
  const registerApi = await readFile(new URL('../functions/api/register.js', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

  assert.ok(registerApi.includes('createStudentRegistration'));
  assert.ok(registerApi.includes('createSessionCookie'));
  assert.ok(registerApi.includes('Set-Cookie'));
  assert.ok(!html.includes('id="register-role"'));
  assert.ok(html.includes('id="register-form"'));
  assert.ok(html.includes('id="open-register-modal"'));
  assert.ok(appJs.includes("apiRequest('/api/register'"));
  assert.ok(appJs.includes('await enterApp(payload.user)'));
});

test('login lookup normalizes email casing before session creation', async () => {
  const loginApi = await readFile(new URL('../functions/api/login.js', import.meta.url), 'utf8');
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');

  assert.ok(loginApi.includes("String(body.email ?? '').trim().toLowerCase()"));
  assert.ok(databaseJs.includes("hashLookup(String(email ?? '').trim().toLowerCase())"));
});

test('student-specific resume state is reset when switching accounts', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(appJs.includes('function resetStudentWorkspaceState'));
  assert.ok(appJs.includes('resetStudentWorkspaceState(user.name)'));
  assert.ok(appJs.includes('resetStudentWorkspaceState()'));
  assert.ok(appJs.includes("state.parseStatus = '等待上传 PDF 简历。解析完成后会提取技能、经历证据、语言与求职偏好。';"));
});

test('static shell uses login-driven routing and resume upload history', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.ok(html.includes('id="login-screen"'));
  assert.ok(html.includes('id="login-form"'));
  assert.ok(html.includes('id="register-dialog"'));
  assert.ok(html.includes('id="app-shell"'));
  assert.ok(html.includes('id="logout-button"'));
  assert.ok(html.includes('id="resume-upload-form"'));
  assert.ok(html.includes('id="resume-history-list"'));
  assert.ok(html.includes('id="resume-picker-button"'));
  assert.ok(html.includes('id="sample-resume-button"'));
  assert.ok(html.includes('id="selected-file-name"'));
  assert.ok(html.includes('class="resume-empty-state"'));
  assert.ok(html.includes('id="account-admin-workspace"'));
  assert.ok(html.includes('id="account-user-list"'));
  assert.ok(!html.includes('class="mode-switch"'));
  assert.ok(!html.includes('id="student-mode"'));
  assert.ok(!html.includes('id="admin-mode"'));
  assert.ok(!html.includes('demo-account-grid'));
  assert.ok(!html.includes('data-demo-email'));
  assert.ok(!html.includes('davide@example.com'));
  assert.ok(!html.includes('davide123'));
  assert.ok(!html.includes('hr@davide.tech'));
  assert.ok(!html.includes('hr123'));
  assert.ok(!appJs.includes('demo-account-button'));
  assert.ok(!html.includes('<p class="eyebrow">示例简历</p>'));
  assert.ok(!html.includes('aria-label="示例简历"'));
});

test('resume upload keeps extraction and parser warnings visible in the client status copy', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const resumesApi = await readFile(new URL('../functions/api/resumes.js', import.meta.url), 'utf8');
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');

  assert.ok(appJs.includes('payload.resume.extractionWarning'));
  assert.ok(appJs.includes('profile.parserWarning'));
  assert.ok(appJs.includes("warnings.join('；')"));
  assert.ok(resumesApi.includes('extractionWarning: resume.extractionWarning'));
  assert.ok(databaseJs.includes('extractionWarning'));
});

test('resume history preserves extraction metadata for reload status copy', async () => {
  const appJs = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const databaseJs = await readFile(new URL('../src/backend/database.js', import.meta.url), 'utf8');

  assert.ok(APP_SCHEMA_SQL.includes('text_source TEXT'));
  assert.ok(APP_SCHEMA_SQL.includes('extraction_warning TEXT'));
  assert.match(databaseJs, /text_source,\s*extraction_warning,\s*profile_json,\s*profile_json_cipher,\s*created_at/);
  assert.ok(databaseJs.includes('textSource: row.text_source'));
  assert.ok(databaseJs.includes('extractionWarning: row.extraction_warning'));
  assert.ok(appJs.includes('buildResumeParseStatus(latestResume, state.profile'));
  assert.ok(appJs.includes('payload.resume.extractionWarning'));
});

test('adds browser security headers to Pages responses', async () => {
  const response = await runPagesMiddleware({
    request: new Request('https://offermate.example/'),
    env: {},
    next: async () => new Response('<!doctype html><title>OfferMate</title>', {
      headers: { 'Content-Type': 'text/html;charset=utf-8' },
    }),
  });

  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(response.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');
  assert.match(response.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  assert.match(response.headers.get('Content-Security-Policy') ?? '', /object-src 'none'/);
});

test('resolves a single job by id from D1 for the public detail page', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'job-detail-test-key' };

  await ensureAppData(env);

  const seedJob = await getJobById(env, 'data-analyst-intern');
  assert.equal(seedJob.title, '数据分析实习生');
  assert.equal(seedJob.source, 'seed');
  assert.equal(seedJob.salary, '220-280元/天');
  assert.ok(Array.isArray(seedJob.tags));

  const hrJob = await addJob(env, { id: 'hr-user', role: 'hr' }, {
    title: 'AI 应用开发实习生',
    city: '上海',
    description: '薪资：300-400元/天。使用 JavaScript 和 Node.js 开发求职匹配应用，熟悉 React 与 TypeScript。',
  });
  const fetchedHrJob = await getJobById(env, hrJob.id);
  assert.equal(fetchedHrJob.title, 'AI 应用开发实习生');
  assert.equal(fetchedHrJob.source, 'hr');
  assert.ok(fetchedHrJob.tags.includes('JavaScript'));

  assert.equal(await getJobById(env, 'does-not-exist'), null);
  assert.equal(await getJobById(env, ''), null);
});

test('public job detail endpoint omits internal fields like createdBy', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'job-detail-public-test-key' };

  await ensureAppData(env);
  const hr = await createAccountUser(env, { name: 'HR 同学', email: 'hr-detail@example.com', role: 'hr', password: 'hrpass123' });
  const created = await addJob(env, hr, {
    title: 'AI 应用开发实习生',
    city: '上海',
    description: '薪资：300-400元/天。使用 JavaScript 和 Node.js 开发求职匹配应用，熟悉 React 与 TypeScript。',
  });

  const response = await getJobDetail({ env, params: { id: created.id } });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.job.title, 'AI 应用开发实习生');
  assert.equal(payload.job.createdBy, undefined, 'public detail must not leak the creator id');
  assert.equal(payload.job.source, 'hr');

  const missing = await getJobDetail({ env, params: { id: 'does-not-exist' } });
  assert.equal(missing.status, 404);
});

test('persists HR-created jobs in D1 across a reload', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'offermate-d1-'));
  const dbPath = join(dir, 'jobs.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const encryptionKey = 'persistence-integration-key-32-chars';

  function connect() {
    const sqlite = new DatabaseSync(dbPath);
    const d1 = {
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        let values = [];
        return {
          bind(...nextValues) { values = nextValues; return this; },
          run() { return statement.run(...values); },
          all() { return { results: statement.all(...values) }; },
          first() { return statement.get(...values) ?? null; },
        };
      },
    };
    return { d1, close: () => sqlite.close() };
  }

  const first = connect();
  const env = { APP_DB: first.d1, OFFERMATE_ENCRYPTION_KEY: encryptionKey };
  await ensureAppData(env);
  const hr = await createAccountUser(env, { name: 'HR 同学', email: 'hr@example.com', role: 'hr', password: 'hrpass123' });
  await createSession(env, hr.id, 'persist-session-token');
  const created = await addJob(env, hr, {
    title: 'AI 应用开发实习生',
    city: '上海',
    description: '薪资：300-400元/天。使用 JavaScript 和 Node.js 开发求职匹配应用，熟悉 React 与 TypeScript。',
  });
  first.close();

  const second = connect();
  const reloadedEnv = { APP_DB: second.d1, OFFERMATE_ENCRYPTION_KEY: encryptionKey };
  await ensureAppData(reloadedEnv);

  const jobs = await listJobs(reloadedEnv);
  const persisted = jobs.find((job) => job.id === created.id);
  assert.ok(persisted, 'HR job should survive a database reload');
  assert.equal(persisted.title, 'AI 应用开发实习生');
  assert.equal(persisted.source, 'hr');

  const byId = await getJobById(reloadedEnv, created.id);
  assert.equal(byId.title, 'AI 应用开发实习生');
  second.close();
});

test('exposes a public single-job endpoint without session auth', async () => {
  const jobsDetailApi = await readFile(new URL('../functions/api/jobs/[id].js', import.meta.url), 'utf8');

  assert.ok(jobsDetailApi.includes('onRequestGet'));
  assert.ok(jobsDetailApi.includes('getJobById'));
  assert.ok(jobsDetailApi.includes('context.params?.id'));
  assert.ok(jobsDetailApi.includes('404'));
  assert.ok(jobsDetailApi.includes('const { createdBy, ...publicJob } = job;'));
  assert.ok(!jobsDetailApi.includes('requireUser'));
});

test('requires explicit bootstrap credentials for a new production administrator', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = {
    APP_DB: d1,
    OFFERMATE_ENV: 'production',
    OFFERMATE_ENCRYPTION_KEY: 'production-encryption-key-32-chars-long',
  };

  await assert.rejects(ensureAppData(env), /OFFERMATE_ADMIN_PASSWORD_SALT/);
  const noAdmin = sqlite.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  assert.equal(noAdmin.length, 0, 'production must not seed the demo administrator without explicit credentials');

  const seeded = { ...env, OFFERMATE_ADMIN_EMAIL: 'production-test@example.invalid', OFFERMATE_ADMIN_PASSWORD_SALT: 'prod-salt', OFFERMATE_ADMIN_PASSWORD_HASH: 'prod-hash' };
  await ensureAppData(seeded);
  const admin = sqlite.prepare("SELECT password_salt, password_hash FROM users WHERE role = 'admin'").get();
  assert.equal(admin.password_salt, 'prod-salt');
  assert.equal(admin.password_hash, 'prod-hash');
});

test('keeps db/schema.sql and the runtime schema in sync', async () => {
  const schemaSql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const runtimeTables = extractTableColumns(APP_SCHEMA_SQL);
  const localTables = extractTableColumns(schemaSql);

  assert.deepEqual([...localTables.keys()].sort(), [...runtimeTables.keys()].sort());

  for (const [table, columns] of runtimeTables) {
    const localColumns = localTables.get(table) ?? [];
    assert.deepEqual([...localColumns].sort(), [...columns].sort(), `columns drifted for ${table}`);
  }
});


test('preserves OCR paragraph spacing when normalizing Windows line endings', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Name: Lina\r\nSkills: Excel\r\n\r\nExperience: Reporting' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n\nExperience: Reporting');
});


test('strips Chinese page totals without punctuation while preserving resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '第 1 页 共 2 页\n姓名：林禾\n项目：完成第 1 页 共 2 页的排版\n第2页共2页' }) },
  );
  assert.equal(text, '姓名：林禾\n项目：完成第 1 页 共 2 页的排版');
});

test('normalizes Unicode line and paragraph separators in extracted text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Name: Lina\u2028Skills: Excel\u2029Experience: Reporting' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n\nExperience: Reporting');
});


test('preserves page boundaries from form-feed separated resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Name: Lina\fSkills: Excel\n\f\nExperience: Reporting' }) },
  );
  assert.equal(text, 'Name: Lina\n\nSkills: Excel\n\nExperience: Reporting');
});

test('strips standalone German page markers while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Seite 1 von 3\nName: Lina\nSEITE 2 / 3\nProjekt: Seite 1 von 3 gestaltet\nSeite 3' }) },
  );
  assert.equal(text, 'Name: Lina\nProjekt: Seite 1 von 3 gestaltet');
});

test('strips French page totals without deleting inline resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Page 1 sur 3\nName: Lina\nPAGE 2 SUR 3\nProject: Page 1 sur 3 redesigned' }) },
  );
  assert.equal(text, 'Name: Lina\nProject: Page 1 sur 3 redesigned');
});

test('strips standalone Spanish page totals without deleting inline resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Página 1 de 2\nName: Lina\nPAGINA 2 DE 2\nProject: Página 1 de 2 redesigned' }) },
  );
  assert.equal(text, 'Name: Lina\nProject: Página 1 de 2 redesigned');
});

test('normalizes Unicode next-line characters before removing OCR page markers', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Name: Lina\u0085Page 1 of 2\u0085Skills: Excel\u0085\u0085Experience: Reporting' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n\nExperience: Reporting');
});


test('strips Italian page totals while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pagina 1 di 3\nName: Lina\nPAGINA 2 DI 3\nProject: Pagina 1 di 3 redesigned\nPagina 3 / 3' }) },
  );
  assert.equal(text, 'Name: Lina\nProject: Pagina 1 di 3 redesigned');
});

test('uses default session lifetime for blank configuration values', () => {
  for (const value of ['', '   ', '\t\n']) {
    assert.equal(getSessionMaxAgeSeconds({ SESSION_MAX_AGE_SECONDS: value }), 60 * 60 * 24 * 7);
    assert.equal(getSessionMaxAgeSeconds({ OFFERMATE_SESSION_MAX_AGE_SECONDS: value }), 60 * 60 * 24 * 7);
  }
  assert.equal(getSessionMaxAgeSeconds({ SESSION_MAX_AGE_SECONDS: '0' }), 60 * 60);
});

test('strips fullwidth page numbers without normalizing resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '第１页共３页\nName: Lina\nPage ２ of ３\n项目：２０２６ 数据分析\n第３页／共３页\nProject: Page １ of ３ redesigned' }) },
  );
  assert.equal(text, 'Name: Lina\n项目：２０２６ 数据分析\nProject: Page １ of ３ redesigned');
});

test('strips fullwidth slash page totals while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Page １／３\nName: Lina\nPg. ２／３\nSeite ３／３\nProject: Page １／３ redesigned' }) },
  );
  assert.equal(text, 'Name: Lina\nProject: Page １／３ redesigned');
});


test('strips traditional Chinese page markers while preserving resume text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '第１頁共３頁\nName: Lina\n頁碼：２／３\n第３頁\n專案：網頁開發\n作品：第１頁共３頁' }) },
  );
  assert.equal(text, 'Name: Lina\n專案：網頁開發\n作品：第１頁共３頁');
});

test('defaults blank direct cookie lifetimes while preserving explicit zero expiry', () => {
  for (const value of ['', '   ', '\t\n', null]) {
    assert.match(createSessionCookie('token', 'https://example.com', value), /; Max-Age=604800;/);
  }
  for (const value of [0, '0']) {
    assert.match(createSessionCookie('token', 'https://example.com', value), /; Max-Age=0;/);
  }
});

test('preserves vertical-tab line boundaries when cleaning OCR output', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Name: Lina\u000bPage 1 of 2\u000bSkills: Excel\u000b\u000bExperience: Reporting' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n\nExperience: Reporting');
});


test('strips German abbreviated page totals while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'S. 1 von 3\nName: Lina\nS. ２／３\nSkills: Excel\nS. 3 / 3\nProject: S. 1 von 3 redesigned\nS. Müller' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: S. 1 von 3 redesigned\nS. Müller');
});


test('strips Dutch page totals while preserving inline resume references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pagina 1 van 3\nName: Lina\nPAGINA ２ van ３\nSkills: Excel\nProject: Pagina 1 van 3 redesigned' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pagina 1 van 3 redesigned');
});


test('strips colon-delimited page markers while retaining inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Page: 1 of 4\nName: Lina\nPage No.: ２／４\nSkills: Excel\nPAGE：3\nPg.: 4 / 4\nProject: Page: 1 of 4 redesigned\nPage: analytics dashboard' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Page: 1 of 4 redesigned\nPage: analytics dashboard');
});


test('strips Spanish abbreviated page totals while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pág. 1 de 3\nName: Lina\nPAG. ２／３\nSkills: Excel\nPág. 3\nProject: Pág. 1 de 3 redesigned\nPág. web' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pág. 1 de 3 redesigned\nPág. web');
});


test('strips Italian abbreviated page totals while preserving resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pag. 1 di 3\nName: Lina\nPAG. ２ di ３\nSkills: Excel\nProject: Pag. 1 di 3 redesigned\nPag. web' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pag. 1 di 3 redesigned\nPag. web');
});

test('strips English out-of page totals while retaining inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Page 1 out of 3\nName: Lina\nPAGE No.: ２ OUT OF ３\nSkills: Excel\nPg. 3 out of 3\nProject: Page 1 out of 3 redesigned\nPage out of scope' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Page 1 out of 3 redesigned\nPage out of scope');
});

test('strips French abbreviated page totals while preserving inline references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'p. 1 sur 3\nName: Lina\nP. ２／３\nSkills: Excel\np. 3\nProject: p. 1 sur 3 redesigned\np. web' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: p. 1 sur 3 redesigned\np. web');
});

test('strips bare English page totals while preserving inline quantities', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '1 of 3\nName: Lina\n２ OF ３\nSkills: Excel\n3 of 3\nLed 1 of 3 teams\n1 of 3 projects delivered' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nLed 1 of 3 teams\n1 of 3 projects delivered');
});

test('strips bracketed page totals while retaining bracketed resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '[Page 1 of 3]\nName: Lina\n[２／３]\nSkills: Excel\n[3 of 3]\n[Project Management]\nProject: [Page 1 of 3] redesigned\n[Page 1 of 3)' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n[Project Management]\nProject: [Page 1 of 3] redesigned\n[Page 1 of 3)');
});


test('strips fullwidth bracketed page markers without removing resume content', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '【第１页】\nName: Lina\n［Page 2 of 3］\nSkills: Excel\n【项目经历】\nProject: 【第１页】 redesigned\n【Page 3 of 3］' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n【项目经历】\nProject: 【第１页】 redesigned\n【Page 3 of 3］');
});


test('strips parenthesized page markers while preserving body text', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '(Page 1 of 3)\nName: Lina\n（２／３）\nSkills: Excel\n(Project Management)\nProject: (Page 1 of 3) redesigned\n(Page 3 of 3）' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\n(Project Management)\nProject: (Page 1 of 3) redesigned\n(Page 3 of 3）');
});

test('strips Chinese page totals separated by punctuation', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '第1页、共3页\nName: Lina\n第２頁；共３頁\nSkills: Excel\nProject: 第1页、共3页 revised\n第1页，共同开发项目' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: 第1页、共3页 revised\n第1页，共同开发项目');
});

test('strips standalone German Seite totals using von colon labels', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Seite: 1 von 3\nName: Lina\nSeite：２／３\nSkills: Excel\nProject: Seite: 1 von 3 revised\nSeite: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Seite: 1 von 3 revised\nSeite: Portfolio');
});

test('strips colon-labeled Pagina page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Página: 1 de 3\nName: Lina\nPagina：２／３\nSkills: Excel\nProject: Página: 1 de 3 revised\nPagina: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Página: 1 de 3 revised\nPagina: Portfolio');
});

test('strips colon-labeled French abbreviated page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'p.: 1 sur 3\nName: Lina\np.：２ sur ３\nSkills: Excel\nProject: p.: 1 sur 3 revised\np.: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: p.: 1 sur 3 revised\np.: Portfolio');
});

test('strips colon-labeled German abbreviated page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'S.: 1 von 3\nName: Lina\nS.：２ von ３\nSkills: Excel\nProject: S.: 1 von 3 revised\nS.: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: S.: 1 von 3 revised\nS.: Portfolio');
});

test('strips colon-labeled Italian abbreviated page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pag.: 1 di 3\nName: Lina\nPag.：２ di ３\nSkills: Excel\nProject: Pag.: 1 di 3 revised\nPag.: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pag.: 1 di 3 revised\nPag.: Portfolio');
});

test('strips colon-labeled Portuguese page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Páginas: 1 de 3\nName: Lina\nPáginas：２ de ３\nSkills: Excel\nProject: Páginas: 1 de 3 revised\nPáginas: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Páginas: 1 de 3 revised\nPáginas: Portfolio');
});

test('strips plural English page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pages: 1 of 3\nName: Lina\nPages：２／３\nSkills: Excel\nProject: Pages: 1 of 3 revised\nPages: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pages: 1 of 3 revised\nPages: Portfolio');
});

test('strips plural German page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Seiten: 1 von 3\nName: Lina\nSeiten：２／３\nSkills: Excel\nProject: Seiten: 1 von 3 revised\nSeiten: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Seiten: 1 von 3 revised\nSeiten: Portfolio');
});

test('strips plural Italian page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pagine: 1 di 3\nName: Lina\nPagine：２／３\nSkills: Excel\nProject: Pagine: 1 di 3 revised\nPagine: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pagine: 1 di 3 revised\nPagine: Portfolio');
});

test('strips abbreviated plural English page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Pgs.: 1 of 3\nName: Lina\nPgs.：２／３\nSkills: Excel\nProject: Pgs.: 1 of 3 revised\nPgs.: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Pgs.: 1 of 3 revised\nPgs.: Portfolio');
});

test('strips Dutch page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Bladzijde: 1 van 3\nName: Lina\nBladzijden：２／３\nSkills: Excel\nProject: Bladzijde: 1 van 3 revised\nBladzijde: Portfolio' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Bladzijde: 1 van 3 revised\nBladzijde: Portfolio');
});

test('strips Swedish page totals while preserving inline resume references', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Sida 1 av 3\nSida: 1 av 3\nName: Lina\nSIDOR：２／３\nSkills: Excel\nProject: Sida: 1 av 3 revised\nSida: Portfolio\nPagina 1 av 3' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Sida: 1 av 3 revised\nSida: Portfolio\nPagina 1 av 3');
});

test('strips Norwegian page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Side 1 av 3\nSide: 1 av 3\nName: Lina\nSIDER：２／３\nSkills: Excel\nProject: Side 1 av 3 revised\nSide: Portfolio\nSide 1 of 3' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Side 1 av 3 revised\nSide: Portfolio\nSide 1 of 3');
});

test('strips Chinese page totals with explicit total labels while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: '第1页 共计3页\n姓名：李明\n第２頁，共計３頁\n技能：Excel\n项目：第1页 共计3页 已校对\n共计3页项目说明' }) },
  );
  assert.equal(text, '姓名：李明\n技能：Excel\n项目：第1页 共计3页 已校对\n共计3页项目说明');
});

test('strips Danish page totals while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Side 1 af 3\nSide: 1 af 3\nName: Lina\nSIDER：２／３\nSkills: Excel\nProject: Side 1 af 3 revised\nSide: Portfolio\nSide 1 of 3' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nProject: Side 1 af 3 revised\nSide: Portfolio\nSide 1 of 3');
});

test('strips English page totals with terminal periods while preserving prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: 'Page 1 of 3.\nName: Lina\nPages：２／３．\nSkills: Excel\nReviewed Page 1 of 3.\nPage 1 of 3. Portfolio notes' }) },
  );
  assert.equal(text, 'Name: Lina\nSkills: Excel\nReviewed Page 1 of 3.\nPage 1 of 3. Portfolio notes');
});

test('strips Polish standalone page totals and preserves prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: "Strona 1 z 3\nName: Lina\nStrony：２／３\nSkills: Excel\nReference: Strona 1 z 3\nStrona 1 z 3 portfolio" }) },
  );
  assert.equal(text, "Name: Lina\nSkills: Excel\nReference: Strona 1 z 3\nStrona 1 z 3 portfolio");
});

test('strips Czech standalone page totals and preserves prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: "Strana 1 z 3\nName: Lina\nStrany：２／３\nReference: Strana 1 z 3" }) },
  );
  assert.equal(text, "Name: Lina\nReference: Strana 1 z 3");
});

test('strips Finnish standalone page totals and preserves prose', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: "Sivu 1 / 3\nName: Lina\nSivut：２／３\nReference: Sivu 1 / 3" }) },
  );
  assert.equal(text, "Name: Lina\nReference: Sivu 1 / 3");
});

test('downloads resumes with malformed Unicode filenames without throwing', () => {
  const header = buildDownloadContentDisposition('简历\uD800.pdf');
  assert.match(header, /%EF%BF%BD.pdf$/);
  assert.doesNotThrow(() => new Headers({ 'Content-Disposition': header }));
  const emojiHeader = buildDownloadContentDisposition('简历😀.pdf');
  assert.match(emojiHeader, /%F0%9F%98%80.pdf$/);
});

test('keeps one paragraph break after removing OCR page markers', async () => {
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({
      output_text: '姓名：林娜\n\n第１页／共２页\n\n项目：２０２６ 数据分析\n作品：第１页为图表\n\n第２页／共２页',
    }) },
  );
  assert.equal(text, '姓名：林娜\n\n项目：２０２６ 数据分析\n作品：第１页为图表');
});

test('resume and all match scores are saved atomically if a later score insert fails', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'resume-transaction-test-key' };
  const user = { id: 'user-resume-transaction', role: 'student' };
  await ensureAppData(env);
  sqlite.prepare(`INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
    VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`).run(user.id, 'transaction@example.com', '测试学生', new Date().toISOString());
  const input = { fileName: 'resume.txt', rawText: '姓名：测试学生\n核心技能：SQL、Python\n项目经历：使用 SQL 分析订单数据，使用 Python 汇总销售指标。' };
  const counts = () => ['resumes', 'match_runs', 'match_scores'].map((table) => sqlite.prepare(`SELECT count(*) AS count FROM ${table}`).get().count);
  const before = counts();
  sqlite.exec(`CREATE TRIGGER fail_second_match_score BEFORE INSERT ON match_scores
    WHEN (SELECT count(*) FROM match_scores WHERE run_id = NEW.run_id) >= 1
    BEGIN SELECT RAISE(ABORT, 'simulated score write failure'); END;`);
  await assert.rejects(createResumeAndMatchRun(env, user, input), /simulated score write failure/);
  assert.deepEqual(counts(), before);
  sqlite.exec('DROP TRIGGER fail_second_match_score');
  const saved = await createResumeAndMatchRun(env, user, input);
  assert.ok(saved.run.scores.length > 1);
  assert.deepEqual(counts(), [before[0] + 1, before[1] + 1, before[2] + saved.run.scores.length]);
  assert.equal(sqlite.prepare('SELECT resume_id FROM match_runs WHERE id = ?').get(saved.run.id).resume_id, saved.resume.id);
});

test('administrator bootstrap requires explicit initial credentials and does not rewrite existing accounts', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'bootstrap-test-key' };
  const admins = () => sqlite.prepare("SELECT id, email_lookup, password_salt, password_hash FROM users WHERE role = 'admin'").all();
  await ensureAppData(env);
  assert.equal(admins().length, 0);
  await assert.rejects(ensureAppData({ ...env, OFFERMATE_ADMIN_EMAIL: 'bootstrap@example.invalid' }), /OFFERMATE_ADMIN_PASSWORD_SALT/);
  assert.equal(admins().length, 0);
  const configured = {
    ...env,
    OFFERMATE_ADMIN_EMAIL: 'bootstrap@example.invalid',
    OFFERMATE_ADMIN_PASSWORD_SALT: 'test-bootstrap-salt',
    OFFERMATE_ADMIN_PASSWORD_HASH: await hashPassword('test-bootstrap-password', 'test-bootstrap-salt'),
  };
  await ensureAppData(configured);
  assert.equal(admins().length, 1);
  const before = admins();
  await ensureAppData(env);
  await ensureAppData({ ...configured, OFFERMATE_ADMIN_EMAIL: 'changed@example.invalid' });
  assert.deepEqual(admins(), before);
});

test('administrator bootstrap rejects an existing student email without changing roles', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'bootstrap-collision-test-key' };
  await ensureAppData(env);
  const email = 'collision@example.invalid';
  await createAccountUser(env, { name: '测试学生', email, role: 'student', password: 'fixture-password' });
  await assert.rejects(ensureAppData({
    ...env, OFFERMATE_ADMIN_EMAIL: email,
    OFFERMATE_ADMIN_PASSWORD_SALT: 'test-collision-salt',
    OFFERMATE_ADMIN_PASSWORD_HASH: await hashPassword('test-collision-password', 'test-collision-salt'),
  }), /管理员邮箱.*已被占用/);
  assert.equal(sqlite.prepare('SELECT role FROM users WHERE email_lookup = ?').get(await hashLookup(email)).role, 'student');
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM users WHERE role = 'admin'").get().count, 0);
});

test('failed resume deletion preserves the complete history and application link', async (t) => {
  const { sqlite, d1 } = createD1TestDatabase();
  t.after(() => sqlite.close());
  const env = { APP_DB: d1, OFFERMATE_ENCRYPTION_KEY: 'resume-delete-transaction-test-key' };
  const user = { id: 'user-delete-transaction', role: 'student' };
  await ensureAppData(env);
  sqlite.prepare(`INSERT INTO users (id, email, name, role, password_salt, password_hash, created_at)
    VALUES (?, ?, ?, 'student', 'salt', 'hash', ?)`).run(user.id, 'delete-transaction@example.com', '测试学生', new Date().toISOString());
  const saved = await createResumeAndMatchRun(env, user, {
    fileName: 'resume.txt', rawText: '姓名：测试学生\n核心技能：SQL、Python',
  });
  const application = await submitApplication(env, user, 'data-analyst-intern');
  const readState = () => ({
    resume: sqlite.prepare('SELECT id FROM resumes WHERE id = ?').get(saved.resume.id),
    run: sqlite.prepare('SELECT id FROM match_runs WHERE id = ?').get(saved.run.id),
    scores: sqlite.prepare('SELECT id FROM match_scores WHERE run_id = ? ORDER BY id').all(saved.run.id),
    application: sqlite.prepare('SELECT resume_id, status FROM applications WHERE id = ?').get(application.application.id),
  });
  const before = readState();
  assert.ok(before.scores.length > 0);
  assert.equal(before.application.resume_id, saved.resume.id);
  sqlite.exec(`CREATE TRIGGER fail_resume_delete BEFORE DELETE ON resumes
    WHEN OLD.id = '${saved.resume.id}'
    BEGIN SELECT RAISE(ABORT, 'simulated resume delete failure'); END;`);
  await assert.rejects(deleteStudentResume(env, user, saved.resume.id), /simulated resume delete failure/);
  assert.deepEqual(readState(), before);
  sqlite.exec('DROP TRIGGER fail_resume_delete');
  await deleteStudentResume(env, user, saved.resume.id);
  assert.deepEqual(readState(), {
    resume: undefined, run: undefined, scores: [],
    application: Object.assign(Object.create(null), before.application, { resume_id: null }),
  });
});
