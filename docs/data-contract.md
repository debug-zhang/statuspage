# StatusPage 数据契约 v1

前端（`web/`）只消费构建产物 `site/` 下的静态文件，站点根相对路径固定如下：

```
/index.html
/assets/app.js
/assets/style.css
/data/index.json                 # 首屏 + 60s 轮询入口（小）
/data/snapshots/<revision>.json  # 版本化完整快照
/data/history.json               # 30 天轨迹与日统计
/data/incidents.json             # 事件账本（去重后）
/feeds/all.json                  # 机器可读订阅（全量）
/feeds/all.xml                   # RSS 2.0
/feeds/all.atom                  # Atom 1.0
/feeds/category-<id>.json        # 分类订阅（可选，存在才展示）
```

所有 JSON 顶层都带 `schema`（当前为 `1`）与 `generated_at`（UTC ISO8601）。
`index.json` 的 `revision` 是快照轮次标识；前端轮询时若 `revision` 未变则不做任何 DOM 更新。

## 1. index.json

```json
{
  "schema": 1,
  "revision": "20261129T153000Z-a1b2c3d4",
  "generated_at": "2026-11-29T15:30:00Z",
  "next_expected_at": "2026-11-29T15:36:00Z",
  "snapshot": "snapshots/20261129T153000Z-a1b2c3d4.json",
  "history": "history.json",
  "incidents": "incidents.json",
  "feeds": {
    "json": "feeds/all.json",
    "rss": "feeds/all.xml",
    "atom": "feeds/all.atom",
    "index": "feeds/index.json"
  },
  "sources": "sources.json",
  "feed_index": [
    { "scope": "全部平台", "slug": "all", "json": "feeds/all.json", "rss": "feeds/all.xml", "atom": "feeds/all.atom" },
    { "scope": "云平台", "slug": "category-cloud", "json": "feeds/category-cloud.json", "rss": "feeds/category-cloud.xml", "atom": "feeds/category-cloud.atom" }
  ],
  "site": { "name": "StatusPage", "tagline": "各家的 Status Page，一个链接就够了" },
  "categories": [
    { "id": "cloud", "name": "云平台" },
    { "id": "ai", "name": "AI 服务" },
    { "id": "devtool", "name": "开发工具" },
    { "id": "network", "name": "网络与 CDN" },
    { "id": "communication", "name": "通信与协作" }
  ],
  "summary": {
    "total": 21,
    "operational": 17,
    "degraded": 2,
    "outage": 0,
    "maintenance": 1,
    "blocked": 1,
    "unknown": 0
  },
  "platforms": [
    {
      "id": "cloudflare",
      "name": "Cloudflare",
      "category": "network",
      "official_url": "https://www.cloudflarestatus.com/",
      "status": "degraded",
      "status_label": "部分降级",
      "collect_state": "ok",
      "updated_at": "2026-11-29T15:19:14Z",
      "summary_text": "1 个组件降级 · 2 起进行中事件",
      "regions_note": null
    }
  ]
}
```

字段说明：

- `platforms[]` 按 `category` 再按 `name` 排序，前端可再排序。
- `status` 枚举：`operational` `degraded` `partial_outage` `major_outage` `maintenance` `blocked` `unknown`。
- `collect_state` 枚举：`ok`（本轮采集成功）、`stale`（本轮失败，沿用上次可信值）、`blocked`（从未采到过 / 无公开源）。
- **`status` 与 `collect_state` 是两个独立维度**：服务异常要显眼，采集失败要克制且明确，不能把 `blocked` 画成红色故障。
- `regions_note`：如“仅采集上海、北京、深圳地域”，前端在详情里展示。

## 2. snapshots/<revision>.json

```json
{
  "schema": 1,
  "revision": "20261129T153000Z-a1b2c3d4",
  "generated_at": "2026-11-29T15:30:00Z",
  "platforms": [
    {
      "id": "cloudflare",
      "name": "Cloudflare",
      "category": "network",
      "adapter": "statuspage",
      "official_url": "https://www.cloudflarestatus.com/",
      "status": "degraded",
      "indicator": "minor",
      "description": "部分区域网络性能下降",
      "updated_at": "2026-11-29T15:19:14Z",
      "collect": {
        "state": "ok",
        "last_success_at": "2026-11-29T15:30:00Z",
        "error": null,
        "latency_ms": 431
      },
      "components": [
        { "name": "API", "status": "operational", "group": "核心服务" },
        { "name": "东京 (NRT)", "status": "degraded", "group": "网络" }
      ],
      "regions_note": null,
      "active_incidents": [
        {
          "id": "cloudflare:0ocqieaifg7h",
          "title": "Workers 事件订阅异常",
          "impact": "minor",
          "status": "identified",
          "started_at": "2026-11-10T01:53:58Z",
          "updated_at": "2026-11-11T05:05:06Z",
          "url": "https://www.cloudflarestatus.com/incidents/0ocqieaifg7h"
        }
      ]
    }
  ],
  "feed_items": [
    {
      "id": "cloudflare:0ocqieaifg7h",
      "platform": "cloudflare",
      "platform_name": "Cloudflare",
      "title": "Workers 事件订阅异常",
      "impact": "minor",
      "status": "identified",
      "started_at": "2026-11-10T01:53:58Z",
      "updated_at": "2026-11-11T05:05:06Z",
      "url": "https://www.cloudflarestatus.com/incidents/0ocqieaifg7h"
    }
  ]
}
```

## 3. history.json

```json
{
  "schema": 1,
  "generated_at": "2026-11-29T15:30:00Z",
  "days": ["2026-10-31", "2026-11-01", "..."],
  "platforms": {
    "cloudflare": {
      "name": "Cloudflare",
      "days": {
        "2026-11-29": {
          "worst": "degraded",
          "samples": 96,
          "coverage": "full",
          "incidents": 1
        }
      }
    }
  }
}
```

- `days` 固定 30 天（含今天），由旧到新；日期按 UTC+8 切日。
- 每家平台都带 `name`，未采集到的平台也会补满 30 天 `coverage: none`。
- `coverage` 枚举：`full`（有当日观测且覆盖多个时段）、`partial`（采样数少于预期）、`none`（当日无观测，前端显示为“未知”，不得显示为正常）。
- `worst` 为该日最严重状态，取值同 `status`。
- `incidents` 为该日新增/进行中的事件数。

## 4. incidents.json

```json
{
  "schema": 1,
  "generated_at": "2026-11-29T15:30:00Z",
  "incidents": [
    {
      "id": "github:abc123",
      "platform": "github",
      "platform_name": "GitHub",
      "title": "Actions 运行延迟",
      "impact": "minor",
      "status": "resolved",
      "started_at": "2026-11-28T08:00:00Z",
      "updated_at": "2026-11-28T10:12:00Z",
      "resolved_at": "2026-11-28T10:12:00Z",
      "url": "https://www.githubstatus.com/incidents/abc123",
      "updates": [
        { "at": "2026-11-28T09:00:00Z", "status": "monitoring", "body": "已定位，正在观察" }
      ]
    }
  ]
}
```

- 事件按 `started_at` 降序。
- `impact` 枚举：`none` `minor` `major` `critical` `maintenance`。
- `status` 枚举：`investigating` `identified` `monitoring` `resolved` `scheduled` `in_progress` `completed`。

## 5. sources.json

```json
{
  "schema": 1,
  "generated_at": "...",
  "categories": [{ "id": "cloud", "name": "云平台" }],
  "sources": [
    {
      "id": "cloudflare",
      "name": "Cloudflare",
      "category": "cloud",
      "adapter": "statuspage",
      "official_url": "https://www.cloudflarestatus.com/",
      "regions_note": "组件覆盖全球各数据中心",
      "has_public_feed": true
    }
  ]
}
```

## 6. feeds

- `feeds/all.json`：`{schema, generated_at, revision, site, scope, items: [同 snapshot.feed_items]}`。
- RSS/Atom：标题、链接、guid、pubDate/updated 与 `feed_items` 对应；只放最近 30 天内的事件，最多 100 条。
- 未来的计划维护不进入订阅流（避免 pubDate 落到未来）。
- `feeds/index.json` 列出全部订阅范围（全部平台 + 各分类）。

## 7. 状态展示规范

| status | 中文 | 建议色（深色底） |
| --- | --- | --- |
| operational | 运行正常 | 绿 `#3fb950` |
| degraded | 性能降级 | 黄 `#d29922` |
| partial_outage | 部分中断 | 橙 `#db6d28` |
| major_outage | 大面积中断 | 红 `#f85149` |
| maintenance | 维护中 | 蓝 `#58a6ff` |
| blocked | 采集受阻 | 灰 `#8b949e`（虚线/斜纹，不可用红色） |
| unknown | 数据未知 | 灰蓝 `#6e7681` |

采集状态另有独立标记：`stale` 在卡片角标显示“沿用上次可信值”。

## 8. 前端功能清单

1. 首屏总览：21 家一张网格，按分类分组或可切换；顶部汇总条（正常/异常/维护/受阻）。
2. 全局搜索：匹配厂商名、组件名、地域；实时过滤。
3. 筛选：分类、状态（异常、维护、受阻、全部）。
4. 夜间模式：默认跟随系统，可手动切换并持久化到 localStorage；两套配色都要精修。
5. 详情视图：点卡片进入，展示状态、组件（按 group）、进行中事件与事件进展、采集元信息（最后成功时间、延迟、错误）、官方链接。
6. 30 天轨迹：每家一行 30 格；无覆盖显示“未知”而非正常；点某格打开当天事件与覆盖情况。
7. 订阅入口：JSON / RSS / Atom 链接。
8. 轮询：每 60 秒拉 `/data/index.json`，`revision` 变化才刷新首屏数据；页面隐藏时暂停。
9. 无数据兜底：文件缺失时给出明确提示，不白屏。
10. 响应式：桌面多列、平板两列、手机单列；可键盘操作（卡片可聚焦、Esc 关闭详情）。

## 9. 前端实现约束

- 纯原生 HTML/CSS/JS，无构建、无 CDN 依赖、无外部字体，离线可用。
- 只用相对路径（`data/...`），保证部署在仓库子路径或自定义域名下都能工作。
- 视图状态放进 URL hash（如 `#/platform/cloudflare`、`#/history`），刷新可还原。
- 可访问性：状态不只靠颜色，配合文字与图标；对比度达标。