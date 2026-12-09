# StatusPage

各家的 Status Page，一个链接就够了。

> **本项目已下线（2026-12-10）。** Cloudflare Worker `statuspage-cron` 与 GitHub Actions 的 `collect` / `pages` 两个 workflow 已删除，GitHub Pages 站点已删除，原线上地址 <https://debug-zhang.github.io/statuspage/> 不再可访问。仓库只保留代码：采集器、前端、种子数据与文档全部可用，本地 `python3 scripts/build_site.py && python3 scripts/serve.py` 仍能起站。恢复方法见[部署（已下线）](#部署已下线)。

一个给自己日常使用的服务商状态看板：把云平台、AI 服务、开发工具、通信与协作平台的官方状态页聚到一屏，快速确认「哪家有异常、哪家在维护、哪家只是没采到数据」。

灵感与架构参考自 [StatusGrid](https://grid.thetamind.ai/)，本仓库是独立实现。

## 当前覆盖

32 家官方状态源，其中 29 家可自动采集：

| 分类 | 平台 | 数据源 |
| --- | --- | --- |
| 云平台 | Cloudflare / DigitalOcean / Fly.io | Statuspage v2 API |
| 云平台 | Microsoft Azure | 官方状态 RSS |
| 云平台 | Google Cloud | 官方 incidents API |
| 云平台 | 腾讯云 | 官方公开 JSON 接口（北京 / 上海地域） |
| 云平台 | AWS（中国） | health.amazonaws.cn 公开事件 + 服务目录 |
| 云平台 | 阿里云 | 数据依赖浏览器会话内的私有接口，暂标注采集受阻 |
| AI 服务 | OpenAI / Anthropic (Claude) / Moonshot AI / Devin / Factory | Statuspage v2 API |
| AI 服务 | DeepSeek / MiniMax / StreamLake | FlashDuty 托管状态页（解析页面内嵌快照） |
| AI 服务 | xAI (Grok) | 官方 `/api/status` 与进行中事件接口 |
| AI 服务 | OpenCode | 官方 `/api/status`（超过 3 分钟未更新视为断档） |
| 开发工具 | GitHub / npm / Vercel / Netlify / Render / CircleCI / Sentry / Atlassian / Supabase / MongoDB Atlas | Statuspage v2 API |
| 开发工具 | Apple（中国） | 官网静态状态数据（JSONP） |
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
  adapters/     statuspage / flashduty / xai / opencode / tencent / aws_cn / apple / azure_rss / gcloud / slack
  model.py      状态归一化
  store.py      快照版本化、观测、日统计、事件账本
  feeds.py      JSON / RSS / Atom
  run.py        主流程
web/            纯静态前端（无构建、无外部依赖）
data/           采集产物（同时作为种子数据提交）
site/           构建产物（git 忽略，本地预览用）
scripts/        build_site.py / serve.py
docs/           数据契约
worker/         Cloudflare Worker 源码（线上部署与 Cron Trigger 已删除）
```

`.github/workflows/` 已随下线删除，`collect.yml` 与 `pages.yml` 只存在于 git 历史（`git show 1929fea:.github/workflows/collect.yml`）。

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

## 部署（已下线）

> 以下流程为历史记录，对应组件已于 2026-12-10 全部删除，仓库级 Actions 开关也已关闭（`actions/permissions` → `enabled: false`）。想重新上线时按此顺序重建：
>
> 0. 重开 Actions：`gh api -X PUT repos/debug-zhang/statuspage/actions/permissions -F enabled=true`；
> 1. 用 API 启用 Pages（`build_type=workflow`），否则 `configure-pages` 会 404；
> 2. 从 git 历史恢复 `.github/workflows/collect.yml` 与 `pages.yml`（`git show <commit>:.github/workflows/collect.yml`），提交到 `main`；
> 3. 重新部署 Worker 并写入 secret：`cd worker && npx wrangler deploy && npx wrangler secret put GITHUB_TOKEN`。

**已知残留（下线后仍可在平台侧看到，但都不再执行任何任务）：**

- 历史运行记录已批量删除（1385 → 1），Actions artifacts 32 个与 `github-pages` deployment 记录 1341 条也已清空，都实测为 0。
- 唯一剩下的是 1 条孤儿 queued run `47900144740`（2026-12-07 创建，其 workflow 已删，`jobs.total_count=0`，从未派发）：`cancel` / `force-cancel` 返回 409，`DELETE` 返回 403，只能等 GitHub 自动过期（未实测）或走 Support。**重新上线前先确认它已消失**，否则恢复 `collect.yml` 后它可能被重新派发。
- 原 Worker secret 里的 fine-grained PAT：删 Worker 只销毁 secret 绑定，**不会自动撤销该 PAT**。它是否仍有效需账号所有者自行核对（仓库侧查不到），建议直接到 GitHub → Settings → Developer settings → Fine-grained personal access tokens 撤销仅勾 `statuspage` + Actions: Read and write 的那把。
- `data` 分支（运行时快照 `fe54906`）有意保留，已无写入者。

采集与发布的**历史**链路是「外部闹钟 → GitHub Actions → Pages」三段式：

1. `worker/` 里的 Cloudflare Worker 用 Cron Trigger 每 10 分钟调 GitHub API，触发 `collect.yml`；
2. `collect.yml` 采集一轮，产物单提交 force push 到 `data` 分支，然后构建并发布 Pages；
3. `pages.yml` 在 `main` 代码改动时复用 `data` 分支最新数据重新发布。

GitHub 自带的 schedule 也曾保留在 `collect.yml` 里作兜底，但新仓库实测不可靠（注册要数小时、之后也可能被调度器丢弃），所以定时以 Worker 为准。

Pages 的 Source 曾设为 **GitHub Actions**。两个 workflow 共用同一个 concurrency group 串行部署，避免同时发布互相打断。

> `main` 里的种子数据仍写着历史域名（`data/index.json` 的 `site` 段、`data/feeds/*.xml|atom` 的链接，来源是 [collector/run.py](collector/run.py) 的 `SITE_URL`）。这些是下线前的采集产物，按「仅保留代码」原则原样保留，不重写。

### 部署 / 更新 Worker（已删除）

```bash
cd worker
npx wrangler deploy                                        # 改代码后
npx wrangler secret put GITHUB_TOKEN                       # 首次或轮换 token 时
```

- `GITHUB_TOKEN` 是 fine-grained PAT，只勾选 `statuspage` 仓库 + **Actions: Read and write**，只存进 Worker secret，不进仓库。
- Worker 名称 `statuspage-cron`，健康检查：<https://statuspage-cron.srecloud.workers.dev/health>（已随 Worker 删除，现返回 404）。
- Worker 与它的 Cron Trigger、secret 已于 2026-12-10 一并删除。

## 订阅（仅本地可用）

站点已下线，下面这些订阅地址只在本地 `python3 scripts/serve.py` 或 `site/` 静态目录下存在，公网已无对应 URL：

- JSON：`/feeds/all.json`
- RSS：`/feeds/all.xml`
- Atom：`/feeds/all.atom`
- 分类订阅：`/feeds/category-<cloud|ai|devtool|communication>.<json|xml|atom>`

字段定义见 [docs/data-contract.md](docs/data-contract.md)。

## 边界

聚合的是厂商公开信号。官方状态页本身可能有延迟，采样统计也不代表厂商 SLA。排查具体业务问题，仍需结合自己的监控与调用链路。

项目已下线，`gh workflow run collect.yml` 之类的刷新命令不再可用；本地重新采集用 `python3 -m collector --root .` 后再 `python3 scripts/build_site.py`。
