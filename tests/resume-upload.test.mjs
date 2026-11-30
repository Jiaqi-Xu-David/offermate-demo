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
