# AGENTS

项目级约定，补充全局 `~/.dsh/AGENTS.md`。

## 目录职责

- `collector/`：Python 采集器，只用标准库。新增厂商优先落在 `config.py` + `adapters/`；协议相同的厂商（Statuspage、FlashDuty）只加配置，新协议才写适配器。
- `web/`：纯静态前端，禁止引入构建链与外部 CDN。依赖 masthead 高度的 sticky 元素用 `top: var(--masthead-h, 58px)`，该变量由 `app.js` 的 `syncMastheadHeight()` 维护，不要写死像素。
- `data/`：采集产物，同时作为 Pages 的种子数据提交。结构变更必须同步 `docs/data-contract.md`。
- `docs/data-contract.md`：前端与采集器之间唯一的契约。改字段先改它。
- `scripts/build_site.py`：唯一把 `web/` 与 `data/` 合成发布产物的入口。

## 兼容性

- 本机 Python 3.9，Actions 用 3.12。不得使用 3.10+ 语法（`X | Y`、`match`）。
- 采集器不得引入第三方依赖，避免 Actions 多一步安装。

## 状态语义

- `status`（服务状态）与 `collect.state`（采集状态）是两个独立维度，前端不得混用配色。
- 采集失败时沿用上次可信值并标 `stale`；从未成功过的源标 `blocked`，不是故障。
- 历史无观测的日期必须是 `coverage: none` / `unknown`，不得默认成正常。
- 陈旧未关闭事件（超过 14 天无更新）不算进行中；厂商 indicator 只有最近 6 小时内有事件更新时才允许兜底提升。

## 验证

改动采集器后至少跑：

```bash
python3 -m compileall -q collector scripts
python3 -m collector --root . --workers 8
python3 scripts/build_site.py
```

**注意（下线后）：** `python3 -m collector --root . --workers 8` 会就地重写 `data/` 里的种子数据与 `revision`，对一个已归档的项目属于破坏性默认值。归档期只跑 `compileall` + `build_site.py`；确实要刷新数据时先开新分支，别直接改 `main`。

检查 `data/index.json` 的 `summary`、`stale`/`blocked` 数量和 feeds XML 可解析。改动前端后检查所有资源为相对路径、无外部依赖，并本地起服务截图验收。

## 部署（已下线）

**项目已于 2026-12-10 下线：** Cloudflare Worker `statuspage-cron`（含 Cron Trigger 与 `GITHUB_TOKEN` secret）已删除，`.github/workflows/collect.yml` 与 `pages.yml` 已删除，GitHub Pages 站点已删除（线上 URL 返回 404），仓库级 Actions 开关已关闭（`actions/permissions` → `enabled: false`）。以下为历史记录与重建步骤，不要在当前状态下直接执行；重新上线顺序：先 `PUT actions/permissions -F enabled=true` 重开 Actions，再 API 启用 Pages（`build_type=workflow`），然后从 git 历史恢复两个 workflow 文件并部署 Worker。

- **已知残留（不执行任何任务）：** 1 条孤儿 queued run `47900144740`（workflow 已删，`jobs.total_count=0`，`cancel` 409 / `DELETE` 403，等 GitHub 自动过期或走 Support；恢复 `collect.yml` 前必须先确认它消失）；artifacts 与 `github-pages` deployment 记录已清空；原 Worker secret 的 fine-grained PAT 删 Worker 时只销毁绑定、不会自动撤销，需账号所有者自行核对并撤销；`data` 分支有意保留。
- 历史线上站点 <https://debug-zhang.github.io/statuspage/>（已下线），Pages Source 用 **GitHub Actions**（`build_type=workflow`）。新仓库第一次要先用 API 启用 Pages 再触发 workflow，否则 `configure-pages` 会因 404 失败。
- `main` 里的 `data/` 是种子数据；`data` 分支是 Actions 写入的运行时产物（单提交 force push，根目录直接是 `data/` 的内容）。排查线上数据先看 `data` 分支。
- `collect.yml`（每 10 分钟）与 `pages.yml`（`main` push）都部署 Pages，共用 concurrency group 且都设 `cancel-in-progress: false`，避免一次 push 把正在跑的采集部署取消。
- `deploy-pages` 偶发读不到刚上传的 `github-pages` artifact（`Found 0 artifact(s)`），属于 GitHub 侧短时竞态。两个 workflow 都保留「首次失败后重试一次」的写法，不要简化回单次部署。
- 部署完用公网 URL 复验：`data/index.json` 的 `revision` 是否更新、首页卡片数与平台数一致、轨迹页日格数 = 平台数 × 30、feeds 是否 200。
- GitHub 的 schedule 触发可能延迟甚至被丢弃（新仓库首次注册尤其慢）。历史上需要立刻刷新数据时用 `gh workflow run collect.yml`；该 workflow 已删除，命令当前不可用，本地改为 `python3 -m collector --root .`。
- `worker/`：Cloudflare Worker（`statuspage-cron`）源码，**已删除线上部署**；原 Cron Trigger `*/10` 调 GitHub API 触发 `collect.yml`，弥补 GitHub schedule 不可靠；`GITHUB_TOKEN` 只存 Worker secret，不进仓库。重建时才需要 `cd worker && npx wrangler deploy`。
