import test from 'node:test';
import assert from 'node:assert/strict';
import { extractResumeTextWithOpenAI } from '../src/backend/ocr.js';

test('OCR skips page markers before its introductory lines without changing resume paragraphs', async () => {
  const responseText = '第１頁／共２頁\n\n以下是简历原文：\n\n姓名：林娜\n\n项目：２０２６ 数据分析\n作品：第１页为图表\n第２頁／共２頁';
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: responseText }) },
  );
  assert.equal(text, '姓名：林娜\n\n项目：２０２６ 数据分析\n作品：第１页为图表');
});
