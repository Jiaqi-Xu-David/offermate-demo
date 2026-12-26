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

test('OCR removes punctuated German page counters without deleting resume content', async () => {
  const responseText = 'Seite １ von ２.\n\nName: Lea Weber\n\nProjekt: Seite 1 von 2. neu gestaltet\nS. ２ von ２．\nKenntnisse: Java, SQL';
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'lebenslauf.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: responseText }) },
  );
  assert.equal(text, 'Name: Lea Weber\n\nProjekt: Seite 1 von 2. neu gestaltet\nKenntnisse: Java, SQL');
});

test('OCR removes French page totals with terminal punctuation and retains project descriptions', async () => {
  const responseText = 'Page １ sur ２.\n\nNom : Camille Martin\n\nProjet : Page 1 sur 2. Refonte du site\np.：２ sur ２．\nCompétences : Python, SQL';
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'cv.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: responseText }) },
  );
  assert.equal(text, 'Nom : Camille Martin\n\nProjet : Page 1 sur 2. Refonte du site\nCompétences : Python, SQL');
});

test('OCR removes punctuated Spanish page counters while retaining Spanish project descriptions', async () => {
  const responseText = 'Página １ de ２.\n\nNombre: Lucía García\n\nProyecto: Página 1 de 2. Diseño web\nPág.：２ de ２．\nHabilidades: Python, SQL';
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'cv.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: responseText }) },
  );
  assert.equal(text, 'Nombre: Lucía García\n\nProyecto: Página 1 de 2. Diseño web\nHabilidades: Python, SQL');
});

test('OCR removes punctuated Chinese page counters without changing project evidence', async () => {
  const responseText = '第１頁，共３頁。\n\n姓名：李明\n\n项目：第1页，共3页。负责图表设计\n第２頁／共３頁．\n技能：Java、SQL\n页码：３／３.';
  const text = await extractResumeTextWithOpenAI(
    { OPENAI_API_KEY: 'openai-test-key' },
    { bytes: new Uint8Array([0x25]), fileName: 'resume.pdf', mimeType: 'application/pdf' },
    { fetchImpl: async () => Response.json({ output_text: responseText }) },
  );
  assert.equal(text, '姓名：李明\n\n项目：第1页，共3页。负责图表设计\n技能：Java、SQL');
});
