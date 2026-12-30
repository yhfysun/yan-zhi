import { describe, it, expect } from 'vitest';
import { detectImportFormat, importPerformanceArtifact, MAX_IMPORT_BYTES } from '../src/qa/performance-cases.js';

const JMX = `<?xml version="1.0" encoding="UTF-8"?>
<jmeterTestPlan version="1.2" properties="5.0">
  <hashTree>
    <TestPlan guiclass="TestPlanGui" testname="登录接口压测" enabled="true"/>
    <hashTree>
      <ThreadGroup guiclass="ThreadGroupGui" testname="压测线程组" enabled="true">
        <stringProp name="ThreadGroup.num_threads">50</stringProp>
        <stringProp name="ThreadGroup.ramp_time">5</stringProp>
        <boolProp name="ThreadGroup.scheduler">true</boolProp>
        <stringProp name="ThreadGroup.duration">30</stringProp>
      </ThreadGroup>
      <hashTree>
        <HTTPSamplerProxy guiclass="HttpTestSampleGui" testname="登录" enabled="true">
          <stringProp name="HTTPSampler.domain">api.example.com</stringProp>
          <stringProp name="HTTPSampler.port">443</stringProp>
          <stringProp name="HTTPSampler.protocol">https</stringProp>
          <stringProp name="HTTPSampler.path">/auth/login</stringProp>
          <stringProp name="HTTPSampler.method">POST</stringProp>
          <boolProp name="HTTPSampler.postBodyRaw">true</boolProp>
          <elementProp name="HTTPsampler.Arguments" elementType="Arguments">
            <collectionProp name="Arguments.arguments">
              <elementProp name="" elementType="HTTPArgument">
                <stringProp name="Argument.value">{"user":"tester","password":"s3cr3t"}</stringProp>
              </elementProp>
            </collectionProp>
          </elementProp>
          <elementProp name="HeaderManager.headers" elementType="HeaderManager">
            <collectionProp name="HeaderManager.headers">
              <elementProp name="" elementType="Header">
                <stringProp name="Header.name">Authorization</stringProp>
                <stringProp name="Header.value">Bearer abc.def.ghi</stringProp>
              </elementProp>
            </collectionProp>
          </elementProp>
        </HTTPSamplerProxy>
      </hashTree>
    </hashTree>
  </hashTree>
</jmeterTestPlan>`;

const K6 = `import http from 'k6/http';
export const options = {
  vus: 40,
  duration: '20s',
  thresholds: { 'http_req_duration': ['p(95)<800'], 'http_req_failed': ['rate<0.01'] },
};
export default function () {
  http.get('https://api.example.com/health');
}`;

const LOCUST = `from locust import HttpUser, task, between
class ApiUser(HttpUser):
    host = "https://api.example.com"
    wait_time = between(1, 3)
    @task
    def list_items(self):
        self.client.get("/items")`;

const HAR = JSON.stringify({
  log: { entries: [{ request: { method: 'POST', url: 'https://api.example.com/orders', headers: [{ name: 'Authorization', value: 'Bearer xyz' }], postData: { text: '{"a":1}' } } }] },
});

const NATIVE_CASE = JSON.stringify({
  name: '订单查询验收',
  load: { concurrency: 60, rampUpSec: 5, durationSec: 30, timeoutMs: 5000 },
  thresholds: { p95Ms: 500, errorRatePct: 1, minRps: 100 },
  steps: [{ name: '查订单', method: 'GET', url: 'https://api.example.com/orders?token=topsecret' }],
});

const JTL = `timeStamp,elapsed,label,responseCode,success,bytes,URL
1700000000000,100,login,200,true,512,https://api.example.com/login?token=abc
1700000000100,200,login,200,true,512,https://api.example.com/login?token=abc
1700000000300,500,login,503,false,0,https://api.example.com/login?token=abc`;

const K6_SUMMARY = JSON.stringify({
  options: { vus: 20 },
  metrics: {
    http_reqs: { values: { count: 1000, rate: 100 } },
    http_req_failed: { values: { rate: 0.02 } },
    http_req_duration: { values: { avg: 120, med: 100, min: 10, 'p(95)': 300, 'p(99)': 450, max: 900 } },
  },
});

describe('性能用例与结果导入', () => {
  it('格式自动识别覆盖 6 种用例与 3 种结果', () => {
    expect(detectImportFormat(JMX, 'plan.jmx')).toBe('jmx');
    expect(detectImportFormat(K6, 'load.js')).toBe('k6');
    expect(detectImportFormat(LOCUST, 'locustfile.py')).toBe('locust');
    expect(detectImportFormat(HAR, 'capture.har')).toBe('har');
    expect(detectImportFormat(NATIVE_CASE)).toBe('json');
    expect(detectImportFormat('name: demo\nsteps:\n  - url: https://a.com', 'case.yaml')).toBe('yaml');
    expect(detectImportFormat(JTL, 'res.jtl')).toBe('jtl');
    expect(detectImportFormat(K6_SUMMARY)).toBe('k6-json');
  });

  it('JMX 解析线程组参数与 HTTP 采样器并脱敏凭证', () => {
    const r = importPerformanceArtifact(JMX, 'plan.jmx');
    expect(r.kind).toBe('case');
    expect(r.case?.concurrency).toBe(50);
    expect(r.case?.rampUpSec).toBe(5);
    expect(r.case?.durationSec).toBe(30);
    expect(r.case?.steps[0]).toMatchObject({ method: 'POST', url: 'https://api.example.com/auth/login' });
    expect(r.case?.steps[0].headers?.Authorization).toBe('***');
    expect(r.case?.steps[0].body).not.toContain('s3cr3t');
  });

  it('JMX 未启用 scheduler 时给出明确告警', () => {
    const noScheduler = JMX.replace('<boolProp name="ThreadGroup.scheduler">true</boolProp>', '<boolProp name="ThreadGroup.scheduler">false</boolProp>');
    const r = importPerformanceArtifact(noScheduler, 'plan.jmx');
    expect(r.case?.warnings.join(' ')).toContain('scheduler');
  });

  it('k6 / Locust / HAR 静态解析并提示未执行脚本逻辑', () => {
    const k6 = importPerformanceArtifact(K6, 'load.js');
    expect(k6.case?.concurrency).toBe(40);
    expect(k6.case?.durationSec).toBe(20);
    expect(k6.case?.thresholds).toMatchObject({ p95Ms: 800, errorRatePct: 1 });
    expect(k6.case?.warnings.join(' ')).toContain('不会执行');

    const locust = importPerformanceArtifact(LOCUST, 'locustfile.py');
    expect(locust.case?.steps[0].url).toBe('https://api.example.com/items');
    expect(locust.case?.warnings.join(' ')).toContain('wait_time');

    const har = importPerformanceArtifact(HAR, 'capture.har');
    expect(har.case?.steps[0].method).toBe('POST');
    expect(har.case?.steps[0].headers?.Authorization).toBe('***');
  });

  it('标准 JSON/YAML 用例解析 load / thresholds 并脱敏 URL 参数', () => {
    const r = importPerformanceArtifact(NATIVE_CASE);
    expect(r.case?.thresholds).toEqual({ p95Ms: 500, errorRatePct: 1, minRps: 100 });
    expect(r.case?.concurrency).toBe(60);
    expect(r.case?.steps[0].url).not.toContain('topsecret');
    const yaml = importPerformanceArtifact('name: YAML用例\nload:\n  concurrency: 12\n  durationSec: 8\nsteps:\n  - url: https://a.example.com/ping', 'case.yaml');
    expect(yaml.case?.concurrency).toBe(12);
  });

  it('JTL / k6 summary / 言智结果 JSON 归一为 QaPerformanceResult', () => {
    const jtl = importPerformanceArtifact(JTL, 'res.jtl');
    expect(jtl.kind).toBe('result');
    expect(jtl.result?.totalRequests).toBe(3);
    expect(jtl.result?.errorRequests).toBe(1);
    expect(jtl.result?.avgMs).toBeCloseTo((100 + 200 + 500) / 3, 1);
    expect(jtl.result?.errors[0].message).toBe('HTTP 503');
    expect(jtl.result?.url).not.toContain('abc');

    const k6 = importPerformanceArtifact(K6_SUMMARY);
    expect(k6.result?.totalRequests).toBe(1000);
    expect(k6.result?.errorRequests).toBe(20);
    expect(k6.result?.p95Ms).toBe(300);
    expect(k6.result?.avgMs).toBe(120);
    expect(k6.result?.concurrency).toBe(20);

    const native = importPerformanceArtifact(JSON.stringify([
      { ...jtl.result, id: 'r1' }, { ...jtl.result, id: 'r2' },
    ]));
    expect(native.results?.length).toBe(2);
  });

  it('非法输入与超限文件明确拒绝', () => {
    expect(() => importPerformanceArtifact('')).toThrow('为空');
    expect(() => importPerformanceArtifact('随便一段文字')).toThrow('无法识别');
    expect(() => importPerformanceArtifact('x'.repeat(MAX_IMPORT_BYTES + 1), 'a.txt')).toThrow('2MB');
    expect(() => importPerformanceArtifact('<jmeterTestPlan><hashTree/></jmeterTestPlan>', 'a.jmx')).toThrow('ThreadGroup');
  });
});
