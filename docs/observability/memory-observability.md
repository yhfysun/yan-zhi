# 言智记忆生产观测

## 值班要回答的问题

1. 会话抽取是否积压或产生死信，是否需要人工重试？
2. `memory_vec` 是否覆盖全部有效向量，召回是否正在降级？
3. 记忆召回 P95 是否明显影响任务首字延迟？
4. system prompt 前缀缓存是否仍带来稳定收益？

## 指标出口

- 路径：`GET /api/memory/metrics`
- 默认窗口：7 天，可通过 `?days=1..365` 调整。
- 未配置 `MEMORY_METRICS_TOKEN` 时，接口只允许当前登录用户读取自己的指标。
- 配置 `MEMORY_METRICS_TOKEN` 后，Prometheus/Grafana 使用
  `Authorization: Bearer <token>` 读取全系统聚合指标。令牌只从环境变量注入。
- 指标不包含用户 ID、会话 ID、查询原文或记忆正文。召回数据只保留 query hash。

Prometheus 抓取示例：

```yaml
scrape_configs:
  - job_name: yanzhi-memory
    metrics_path: /api/memory/metrics
    scheme: https
    static_configs:
      - targets: ["your-yanzhi-host"]
    authorization:
      credentials_file: /run/secrets/yanzhi_memory_metrics_token
```

## 指标保留

- 环境变量：`MEMORY_RECALL_METRIC_RETENTION_DAYS`，默认 `90` 天，最小 1 天。
- 服务启动时立即清理一次，之后每 6 小时清理过期 `memory_recall_metric`。
- `yanzhi_memory_recall_metric_rows`、`..._retention_days` 和
  `..._oldest_timestamp_seconds` 用于确认清理策略实际生效。

## 告警入口

- 规则文件：`docs/observability/memory-prometheus-rules.yml`
- Grafana 面板：`docs/observability/memory-grafana-dashboard.json`
- 页面内同源规则会同时显示在记忆中心“自动化设置 → 运行观测”。

告警只分两级：

- `page`：用户正在受影响，需要立即处理，例如队列停滞两小时、召回降级超过 50%、
  P95 超过 3 秒。
- `ticket`：指标退化但主链路仍可用，例如出现死信、索引覆盖低于 90%、
  缓存命中率低于 40%。

## 处置顺序

1. 先看 `yanzhi_memory_extract_jobs`、最老等待时间和死信数，确认抽取 worker 是否卡住。
2. 检查 sqlite-vec 加载状态与 `memory_vec` 覆盖率；覆盖下降时等待回填或检查索引写入。
3. 检查 embedding 服务和 SQLite 锁竞争，区分召回降级与单纯延迟。
4. 检查稳定记忆索引是否被动态内容污染，确认提示词缓存命中率是否恢复。
5. 处置后观察至少一个窗口；无继续触发才关闭告警。

## 评测集持续维护

- 评测集：`apps/server/test/fixtures/memory-sensitive-eval.json`
- 回归入口：`pnpm --filter @yan-zhi/server exec vitest run test/memory-sensitive-classifier.test.ts`
- 当前门槛：至少 150 条，拒绝样本不少于 75 条，凭证/身份/财务各类不少于 20 条，
  且文本不得重复。
- 新增敏感类别或误杀样本时，先加评测用例，再调整分类器；不得只改阈值绕过失败。
