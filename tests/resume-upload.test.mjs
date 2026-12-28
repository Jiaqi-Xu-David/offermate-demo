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
