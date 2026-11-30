# StatusPage

各家的 Status Page，一个链接就够了。

**线上地址：<https://debug-zhang.github.io/statuspage/>**（每 10 分钟自动刷新）

一个给自己日常使用的服务商状态看板：把云平台、AI 服务、开发工具、通信与协作平台的官方状态页聚到一屏，快速确认「哪家有异常、哪家在维护、哪家只是没采到数据」。

灵感与架构参考自 [StatusGrid](https://grid.thetamind.ai/)，本仓库是独立实现。

## 当前覆盖

24 家官方状态源，其中 20 家可自动采集：

| 分类 | 平台 | 数据源 |
| --- | --- | --- |
| 云平台 | Cloudflare / DigitalOcean / Fly.io | Statuspage v2 API |
| 云平台 | Microsoft Azure | 官方状态 RSS |
| 云平台 | Google Cloud | 官方 incidents API |
| 云平台 | 阿里云 / 腾讯云 | 无公开接口，保留官方链接并标注采集受阻 |
| AI 服务 | OpenAI / Anthropic | Statuspage v2 API |
| AI 服务 | DeepSeek / MiniMax | 无公开接口，保留官方链接并标注采集受阻 |
| 开发工具 | GitHub / npm / Vercel / Netlify / Render / CircleCI / Sentry / Atlassian / Supabase / MongoDB Atlas | Statuspage v2 API |
| 通信与协作 | Twilio / Discord | Statuspage v2 API |
| 通信与协作 | Slack | 官方 status API |

## 设计原则

- **服务异常与采集失败分开显示。** 拿不到数据时保留上次可信结果并标记「沿用上次可信值」；从未采到过的源显示「采集受阻」，不用红色冒充满意故障。
- **历史没覆盖到的时间保留「未知」。** 补采开始之前的日子不会被画成绿色。
- **不替厂商下结论。** 状态以厂商公开信号为准；计划维护、陈旧未关闭事件不参与故障推断。
- **快照版本化。** 网页 60 秒检查一次 `data/index.json`，只有 `revision` 变化才拉新快照，避免读到不同轮次拼接的数据。

## 结构

```
collector/      Python 采集器（stdlib only）
  adapters/     statuspage / slack / azure_rss / gcloud
  model.py      状态归一化
  store.py      快照版本化、观测、日统计、事件账本
  feeds.py      JSON / RSS / Atom
  run.py        主流程
web/            纯静态前端（无构建、无外部依赖）
data/           采集产物（同时作为种子数据提交）
site/           构建产物（git 忽略，部署到 Pages）
scripts/        build_site.py / serve.py
docs/           数据契约
.github/        collect + pages 工作流
```

## 本地运行

要求 Python 3.9+，无第三方依赖。

```bash
# 采集一轮（约 15 秒，并发 8）
python3 -m collector --root .

# 构建站点
python3 scripts/build_site.py

# 预览 http://127.0.0.1:8000
python3 scripts/serve.py
```

调试单个来源：

```bash
python3 -m collector --root . --only cloudflare,github
```

## 部署

推送到 `main` 后由 GitHub Actions 完成：

1. `collect.yml` 每 10 分钟采集一轮，产物单提交 force push 到 `data` 分支；
2. 构建 `site/`（前端 + 数据 + feeds），发布到 GitHub Pages；
3. `pages.yml` 在代码改动时复用 `data` 分支最新数据重新发布。

Pages 的 Source 已设为 **GitHub Actions**。两个 workflow 共用同一个 concurrency group 串行部署，避免同时发布互相打断。

## 订阅

- JSON：`/feeds/all.json`
- RSS：`/feeds/all.xml`
- Atom：`/feeds/all.atom`
- 分类订阅：`/feeds/category-<cloud|ai|devtool|communication>.<json|xml|atom>`

字段定义见 [docs/data-contract.md](docs/data-contract.md)。

## 边界

聚合的是厂商公开信号。官方状态页本身可能有延迟，采样统计也不代表厂商 SLA。排查具体业务问题，仍需结合自己的监控与调用链路。
需要立刻刷新数据（不必等下一轮定时）：

```bash
gh workflow run collect.yml --repo debug-zhang/statuspage
```
