# -*- coding: utf-8 -*-
"""来源配置：StatusPage 聚合的全部厂商状态源。

每个来源字段：
    id          稳定标识，用于 URL、事件 id 前缀与历史索引
    name        展示名
    category    分类 id（见 CATEGORIES）
    adapter     采集适配器：statuspage / slack / azure_rss / gcloud / unavailable
    base        适配器使用的基础地址（statuspage）
    url         直接抓取地址
    official_url 官方状态页（前端一键跳转）
    regions_note 采集范围说明，接不到全国/全球数据时如实标注
    blocked_reason adapter=unavailable 时的固定说明
"""

CATEGORIES = [
    {"id": "cloud", "name": "云平台"},
    {"id": "ai", "name": "AI 服务"},
    {"id": "devtool", "name": "开发工具"},
    {"id": "communication", "name": "通信与协作"},
]

SOURCES = [
    # ---------- 云平台 ----------
    {
        "id": "cloudflare",
        "name": "Cloudflare",
        "category": "cloud",
        "adapter": "statuspage",
        "base": "https://www.cloudflarestatus.com",
        "official_url": "https://www.cloudflarestatus.com/",
        "regions_note": "组件覆盖全球各数据中心，状态取自官方 Statuspage API",
    },
    {
        "id": "digitalocean",
        "name": "DigitalOcean",
        "category": "cloud",
        "adapter": "statuspage",
        "base": "https://status.digitalocean.com",
        "official_url": "https://status.digitalocean.com/",
        "regions_note": None,
    },
    {
        "id": "flyio",
        "name": "Fly.io",
        "category": "cloud",
        "adapter": "statuspage",
        "base": "https://status.flyio.net",
        "official_url": "https://status.flyio.net/",
        "regions_note": None,
    },
    {
        "id": "azure",
        "name": "Microsoft Azure",
        "category": "cloud",
        "adapter": "azure_rss",
        "url": "https://azure.status.microsoft/en-us/status/feed/",
        "official_url": "https://azure.status.microsoft/en-us/status/",
        "regions_note": "官方 RSS 只发布进行中的全球事件，区域级细节请查看官方状态页",
    },
    {
        "id": "gcloud",
        "name": "Google Cloud",
        "category": "cloud",
        "adapter": "gcloud",
        "url": "https://status.cloud.google.com/incidents.json",
        "official_url": "https://status.cloud.google.com/",
        "regions_note": "来自官方 incidents 接口，未结束的事件计为进行中",
    },
    {
        "id": "aliyun",
        "name": "阿里云",
        "category": "cloud",
        "adapter": "unavailable",
        "official_url": "https://status.aliyun.com/",
        "regions_note": "官方状态页为前端动态渲染，暂无公开数据接口",
        "blocked_reason": "官方状态页无公开数据接口，请点官方链接查看",
    },
    {
        "id": "tencent",
        "name": "腾讯云",
        "category": "cloud",
        "adapter": "unavailable",
        "official_url": "https://status.cloud.tencent.com/",
        "regions_note": "官方状态页为前端动态渲染，暂无公开数据接口",
        "blocked_reason": "官方状态页无公开数据接口，请点官方链接查看",
    },
    # ---------- AI 服务 ----------
    {
        "id": "openai",
        "name": "OpenAI",
        "category": "ai",
        "adapter": "statuspage",
        "base": "https://status.openai.com",
        "official_url": "https://status.openai.com/",
        "regions_note": None,
    },
    {
        "id": "anthropic",
        "name": "Anthropic (Claude)",
        "category": "ai",
        "adapter": "statuspage",
        "base": "https://status.anthropic.com",
        "official_url": "https://status.anthropic.com/",
        "regions_note": None,
    },
    {
        "id": "deepseek",
        "name": "DeepSeek",
        "category": "ai",
        "adapter": "unavailable",
        "official_url": "https://www.deepseek.com/",
        "regions_note": "官方未提供公开 Status Page",
        "blocked_reason": "官方未提供公开 Status Page，只能从官方渠道确认",
    },
    {
        "id": "minimax",
        "name": "MiniMax",
        "category": "ai",
        "adapter": "unavailable",
        "official_url": "https://status.minimax.io/",
        "regions_note": "官方状态页由第三方托管，数据接口未公开",
        "blocked_reason": "官方状态页数据接口未公开，请点官方链接查看",
    },
    # ---------- 开发工具 ----------
    {
        "id": "github",
        "name": "GitHub",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://www.githubstatus.com",
        "official_url": "https://www.githubstatus.com/",
        "regions_note": None,
    },
    {
        "id": "npm",
        "name": "npm",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.npmjs.org",
        "official_url": "https://status.npmjs.org/",
        "regions_note": None,
    },
    {
        "id": "vercel",
        "name": "Vercel",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://www.vercel-status.com",
        "official_url": "https://www.vercel-status.com/",
        "regions_note": None,
    },
    {
        "id": "netlify",
        "name": "Netlify",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://www.netlifystatus.com",
        "official_url": "https://www.netlifystatus.com/",
        "regions_note": None,
    },
    {
        "id": "render",
        "name": "Render",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.render.com",
        "official_url": "https://status.render.com/",
        "regions_note": None,
    },
    {
        "id": "circleci",
        "name": "CircleCI",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.circleci.com",
        "official_url": "https://status.circleci.com/",
        "regions_note": None,
    },
    {
        "id": "sentry",
        "name": "Sentry",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.sentry.io",
        "official_url": "https://status.sentry.io/",
        "regions_note": None,
    },
    {
        "id": "atlassian",
        "name": "Atlassian",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.atlassian.com",
        "official_url": "https://status.atlassian.com/",
        "regions_note": None,
    },
    {
        "id": "supabase",
        "name": "Supabase",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.supabase.com",
        "official_url": "https://status.supabase.com/",
        "regions_note": None,
    },
    {
        "id": "mongodb",
        "name": "MongoDB Atlas",
        "category": "devtool",
        "adapter": "statuspage",
        "base": "https://status.cloud.mongodb.com",
        "official_url": "https://status.cloud.mongodb.com/",
        "regions_note": None,
    },
    # ---------- 通信与协作 ----------
    {
        "id": "twilio",
        "name": "Twilio",
        "category": "communication",
        "adapter": "statuspage",
        "base": "https://status.twilio.com",
        "official_url": "https://status.twilio.com/",
        "regions_note": None,
    },
    {
        "id": "slack",
        "name": "Slack",
        "category": "communication",
        "adapter": "slack",
        "url": "https://status.slack.com/api/v2.0.0/current",
        "official_url": "https://status.slack.com/",
        "regions_note": None,
    },
    {
        "id": "discord",
        "name": "Discord",
        "category": "communication",
        "adapter": "statuspage",
        "base": "https://discordstatus.com",
        "official_url": "https://discordstatus.com/",
        "regions_note": None,
    },
]

SOURCE_BY_ID = {s["id"]: s for s in SOURCES}