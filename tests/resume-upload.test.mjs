import test from 'node:test';
import assert from 'node:assert/strict';
import { validateResumeUpload } from '../src/resume-upload.js';

test('rejects empty and oversized resumes before transmitting the file', () => {
  assert.throws(() => validateResumeUpload({ name: 'resume.pdf', type: 'application/pdf', size: 0 }), /为空/);
  assert.throws(() => validateResumeUpload({ name: 'resume.pdf', type: 'application/pdf', size: 10_000_001 }), /10MB/);
  assert.doesNotThrow(() => validateResumeUpload({ name: 'resume.pdf', type: 'application/pdf', size: 10_000_000 }));
});

test('upload preflight accepts PDF aliases and rejects unrelated file types', () => {
  for (const type of ['application/pdf', 'application/x-pdf', 'application/acrobat']) {
    assert.doesNotThrow(() => validateResumeUpload({ name: 'resume', type, size: 512 }));
  }
  assert.doesNotThrow(() => validateResumeUpload({ name: 'resume.PDF', type: '', size: 512 }));
  assert.throws(() => validateResumeUpload({ name: 'photo.png', type: 'image/png', size: 512 }), /仅支持 PDF/);
});

test('resume upload and sample parsing share one pending operation guard', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function setResumePending(pending)');
  const end = source.indexOf('\nelements.adminForm.addEventListener', start);
  const attributes = new Map();
  const handlers = {};
  const control = (name) => ({
    disabled: false,
    addEventListener: (_event, callback) => { handlers[name] = callback; },
  });
  const elements = {
    resumeUploadForm: {
      ...control('upload'),
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: (key) => attributes.get(key) ?? null,
    },
    resumeSubmitButton: control('submit'),
    resumePickerButton: control('picker'),
    sampleResumeButton: control('sample'),
    resumeFile: { ...control('file'), files: [new File(['example'], 'resume.pdf', { type: 'application/pdf' })] },
    selectedFileName: {},
  };
  const state = {};
  let release;
  let gate = new Promise((resolve) => { release = resolve; });
  let uploads = 0;
  let samples = 0;
  const submitResumeText = async () => { samples += 1; await gate; };
  const apiRequest = async () => { uploads += 1; await gate; return {}; };
  new Function('elements', 'state', 'renderProfile', 'submitResumeText', 'SAMPLE_RESUME_TEXT', 'validateResumeUpload', 'apiRequest', 'applyParsedResume', source.slice(start, end))(
    elements, state, () => {}, submitResumeText, '示例简历正文', validateResumeUpload, apiRequest, async () => {},
  );
  const event = { preventDefault() {} };
  const sample = handlers.sample();
  const duplicateUpload = handlers.upload(event);
  try {
    assert.equal(samples, 1);
    assert.equal(uploads, 0);
    assert.equal(elements.resumeSubmitButton.disabled, true);
  } finally {
    release();
    await Promise.all([sample, duplicateUpload]);
  }
  assert.equal(elements.resumeSubmitButton.disabled, false);

  gate = new Promise((resolve) => { release = resolve; });
  const upload = handlers.upload(event);
  const duplicateSample = handlers.sample();
  try {
    assert.equal(uploads, 1);
    assert.equal(samples, 1);
    assert.equal(elements.sampleResumeButton.disabled, true);
  } finally {
    release();
    await Promise.all([upload, duplicateSample]);
  }
  assert.equal(elements.sampleResumeButton.disabled, false);
  assert.equal(attributes.get('aria-busy'), 'false');
});

test('late student resume responses cannot restore the previous account data', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function applyParsedResume('), source.indexOf('\nfunction setResumePending('));
  const historyBody = source.slice(source.indexOf('async function refreshStudentHistory('), source.indexOf('\nasync function refreshStudentApplications('));
  const user = { role: 'student', id: 'old' };
  const newUser = { role: 'student', id: 'new' };
  const freshProfile = { name: '新账号' };
  const state = { currentUser: user, profile: freshProfile, history: { resumes: [], matchRuns: [] }, resumeText: '' };
  let resolve;
  let renders = 0;
  const request = () => new Promise((done) => { resolve = done; });
  const handlers = new Function('state', 'apiRequest', 'repairProfileFromRawText', 'buildResumeParseStatus', 'hasResumeEvidence', 'createEmptyProfile', 'render', 'renderProfile', historyBody + body + '; return { refreshStudentHistory, submitResumeText };')(
    state, request, (profile) => profile, () => '已解析', () => true, () => freshProfile, () => { renders += 1; }, () => {},
  );
  const oldResume = { profile: { name: '旧账号' }, rawText: '旧账号简历', fileName: 'old.pdf' };
  let pending = handlers.refreshStudentHistory();
  state.currentUser = newUser;
  resolve({ resumes: [oldResume], matchRuns: [] });
  await pending;
  assert.deepEqual(state.history.resumes, []);
  assert.equal(state.profile, freshProfile);
  state.currentUser = user;
  pending = handlers.submitResumeText({ rawText: '旧账号简历' });
  state.currentUser = newUser;
  resolve({ resume: oldResume });
  await Promise.race([pending, new Promise((_, reject) => setTimeout(() => reject(new Error('stale upload attempted a history request')), 100))]);
  assert.equal(state.profile, freshProfile);
  assert.equal(state.resumeText, '');
  assert.equal(renders, 0);
});

test('a confirmed upload remains visible and recorded when the history refresh fails', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function applyParsedResume('), source.indexOf('\nasync function submitResumeText('));
  const user = { role: 'student', id: 'test-user' };
  const previous = { id: 'old-resume' };
  const state = { currentUser: user, history: { resumes: [previous], matchRuns: [] } };
  const payload = {
    resume: { id: 'resume-new', profile: { name: '测试学生' }, fileName: 'cv.pdf', rawText: '测试简历文本', createdAt: '2026-12-29T07:00:00Z' },
    run: { id: 'match-new', createdAt: '2026-12-29T07:00:00Z', scores: [{ job: { id: 'job-1', title: '研发工程师' }, score: 82 }] },
  };
  let renders = 0;
  const apply = new Function('state', 'repairProfileFromRawText', 'buildResumeParseStatus', 'refreshStudentHistory', 'render', body + '; return applyParsedResume;')(
    state, (profile) => profile, () => '解析完成', async () => { throw new Error('offline'); }, () => { renders += 1; },
  );
  await apply(payload);
  assert.equal(state.hasParsedResume, true);
  assert.equal(state.resumeText, payload.resume.rawText);
  assert.match(state.parseStatus, /解析完成.*历史记录刷新失败/);
  assert.deepEqual(state.history.resumes, [payload.resume, previous]);
  assert.equal(state.history.matchRuns[0].resumeId, payload.resume.id);
  assert.equal(state.history.matchRuns[0].scores[0].title, '研发工程师');
  assert.equal(renders, 1);
  await apply(payload);
  assert.equal(state.history.resumes.length, 2);
  assert.equal(state.history.matchRuns.length, 1);
});

test('unconfirmed upload responses do not overwrite the current resume or match history', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function applyParsedResume('), source.indexOf('\nasync function submitResumeText('));
  const previous = { id: 'confirmed-resume', profile: { name: '现有简历' }, rawText: '现有简历正文' };
  const history = { resumes: [previous], matchRuns: [{ id: 'confirmed-run' }] };
  const state = { profile: previous.profile, history, resumeText: previous.rawText, resumeFileName: 'existing.pdf',
    hasParsedResume: true, parseStatus: '已解析' };
  const resume = { id: 'new-resume', profile: { name: '新简历' }, rawText: '新简历正文' };
  const run = { id: 'new-run', scores: [{ job: { id: 'job-1', title: '研发' }, score: 80 }] };
  let refreshes = 0, renders = 0;
  const apply = new Function('state', 'repairProfileFromRawText', 'buildResumeParseStatus', 'refreshStudentHistory', 'render',
    body + '; return applyParsedResume;')(state, (profile) => profile, () => '新解析', async () => { refreshes += 1; }, () => { renders += 1; });
  for (const payload of [
    { resume: { ...resume, id: '' }, run },
    { resume: { ...resume, profile: null }, run },
    { resume: { ...resume, profile: [] }, run },
    { resume: { ...resume, rawText: 42 }, run },
    { resume: { ...resume, rawText: ' ' }, run },
    { resume, run: { ...run, id: ' ' } },
    { resume, run: { ...run, scores: null } },
    { resume, run: { ...run, scores: [null] } },
    { resume, run: { ...run, scores: [{ job: { id: 'job-1' }, score: '80' }] } },
    null,
  ]) {
    await assert.rejects(apply(payload), /未确认简历解析.*刷新/);
    assert.equal(state.history, history);
    assert.equal(state.profile, previous.profile);
    assert.equal(state.resumeText, previous.rawText);
    assert.equal(state.resumeFileName, 'existing.pdf');
    assert.equal(state.parseStatus, '已解析');
    assert.equal(state.hasParsedResume, true);
  }
  assert.equal(refreshes, 0);
  assert.equal(renders, 0);
  await apply({ resume, run: { ...run, scores: [] } });
  assert.equal(state.profile, resume.profile);
  assert.equal(state.history.resumes[0], resume);
  assert.deepEqual(state.history.matchRuns[0].scores, []);
  assert.equal(refreshes, 1);
  assert.equal(renders, 1);
});

test('malformed history records cannot replace a confirmed resume or expose unusable deletion controls', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function refreshStudentHistory('), source.indexOf('\nasync function refreshStudentApplications('));
  const resume = { id: 'confirmed', profile: { name: '现有简历' }, rawText: '现有正文', fileName: 'cv.pdf' };
  const run = { id: 'run-1', resumeId: resume.id, scores: [{ jobId: 'job-1', score: 80, title: '研发' }] };
  const previous = { resumes: [resume], matchRuns: [run] };
  const state = { currentUser: { role: 'student' }, history: previous, profile: resume.profile, resumeText: resume.rawText,
    resumeFileName: resume.fileName, hasParsedResume: true, parseStatus: '已解析' };
  let payload;
  const refresh = new Function('state', 'apiRequest', 'repairProfileFromRawText', 'hasResumeEvidence', 'buildResumeParseStatus', 'createEmptyProfile',
    body + '; return refreshStudentHistory;')(state, async () => payload, (profile) => profile, () => true, () => '已加载', () => ({}));
  for (const invalid of [
    { resumes: [null], matchRuns: [run] },
    { resumes: [{ ...resume, id: '' }], matchRuns: [run] },
    { resumes: [{ ...resume, rawText: 42 }], matchRuns: [run] },
    { resumes: [{ ...resume, profile: [] }], matchRuns: [run] },
    { resumes: [resume], matchRuns: [null] },
    { resumes: [resume], matchRuns: [{ ...run, resumeId: '' }] },
    { resumes: [resume], matchRuns: [{ ...run, scores: 'invalid' }] },
    { resumes: [resume], matchRuns: [{ ...run, scores: [{ jobId: 'job-1', score: '80' }] }] },
    null,
  ]) {
    payload = invalid;
    await assert.rejects(refresh(), /有效简历历史记录/);
    assert.equal(state.history, previous);
    assert.equal(state.profile, resume.profile);
    assert.equal(state.resumeText, resume.rawText);
    assert.equal(state.parseStatus, '已解析');
  }
  payload = { resumes: [resume], matchRuns: [{ ...run, scores: [] }] };
  await refresh();
  assert.equal(state.history, payload);
  assert.equal(state.parseStatus, '已加载');
});
