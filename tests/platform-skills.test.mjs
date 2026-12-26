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

test('recognizes Flux CD GitOps skills without matching unrelated flux words', () => {
  for (const [name, expected] of [['Flux CD', true], ['FLUX CD', true], ['FluxCD', true], ['Flux', false], ['InfluxDB', false], ['MyFluxCD', false], ['FluxCDExtra', false]]) {
    const description = `使用 ${name} 维护 Kubernetes GitOps 持续交付`;
    assert.equal(parseResumeText(description).skills.includes('Flux CD'), expected, name);
    assert.equal(analyzeJobDescription({ title: '平台工程师', description }).tags.includes('Flux CD'), expected, name);
  }
});

test('recognizes Helm chart packaging skills without longer-word false matches', () => {
  for (const [name, expected] of [['Helm', true], ['HELM', true], ['Helm Charts', true], ['He lm', true], ['Helmholtz', false], ['MyHelm', false], ['helmet', false]]) {
    const description = `使用 ${name} 打包 Kubernetes 应用部署配置`;
    assert.equal(parseResumeText(description).skills.includes('Helm'), expected, name);
    assert.equal(analyzeJobDescription({ title: '云原生工程师', description }).tags.includes('Helm'), expected, name);
  }
});

test('recognizes cert-manager certificate automation skills with case and spacing variants', () => {
  for (const [name, expected] of [['cert-manager', true], ['CERT-MANAGER', true], ['cert manager', true], ['MyCert-manager', false], ['cert-managerExtra', false]]) {
    const description = `使用 ${name} 管理 Kubernetes TLS 证书`;
    assert.equal(parseResumeText(description).skills.includes('cert-manager'), expected, name);
    assert.equal(analyzeJobDescription({ title: '云平台工程师', description }).tags.includes('cert-manager'), expected, name);
  }
});

test('recognizes OpenShift platform experience without matching unrelated longer words', () => {
  for (const [name, expected] of [['OpenShift', true], ['OPENSHIFT', true], ['Open Shift', true], ['MyOpenShift', false], ['OpenShiftExtra', false]]) {
    const description = `使用 ${name} 部署和管理容器化应用`;
    assert.equal(parseResumeText(description).skills.includes('OpenShift'), expected, name);
    assert.equal(analyzeJobDescription({ title: '云平台工程师', description }).tags.includes('OpenShift'), expected, name);
  }
});
