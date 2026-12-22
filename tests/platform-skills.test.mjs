import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResumeText, analyzeJobDescription } from '../src/matcher.js';

test('recognizes Argo CD deployment skills without matching longer names', () => {
  for (const [name, expected] of [['Argo CD', true], ['ARGO CD', true], ['ArgoCD', true], ['MyArgoCD', false], ['ArgoCDExtra', false]]) {
    const description = `使用 ${name} 管理 Kubernetes 持续交付`;
    assert.equal(parseResumeText(description).skills.includes('Argo CD'), expected, name);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Argo CD'), expected, name);
  }
});

test('recognizes Kustomize configuration skills with OCR spacing and word boundaries', () => {
  for (const [name, expected] of [['Kustomize', true], ['KUSTOMIZE', true], ['Kusto mize', true], ['MyKustomize', false], ['KustomizeExtra', false]]) {
    const description = `使用 ${name} 管理 Kubernetes 配置与环境差异`;
    assert.equal(parseResumeText(description).skills.includes('Kustomize'), expected, name);
    assert.equal(analyzeJobDescription({ title: '云平台工程师', description }).tags.includes('Kustomize'), expected, name);
  }
});
