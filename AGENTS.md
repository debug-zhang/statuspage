# AGENTS

项目级约定，补充全局 `~/.dsh/AGENTS.md`。

## 目录职责

- `collector/`：Python 采集器，只用标准库。新增厂商优先落在 `config.py` + `adapters/`。
- `web/`：纯静态前端，禁止引入构建链与外部 CDN。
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

检查 `data/index.json` 的 `summary`、`stale`/`blocked` 数量和 feeds XML 可解析。改动前端后检查所有资源为相对路径、无外部依赖，并本地起服务截图验收。