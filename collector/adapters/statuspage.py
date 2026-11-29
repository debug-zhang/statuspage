# -*- coding: utf-8 -*-
"""Statuspage v2 summary.json 适配器。

覆盖 Cloudflare、GitHub、OpenAI、Anthropic、Vercel、npm、Atlassian、
Supabase、Discord、DigitalOcean、Netlify、Render、Sentry、MongoDB Atlas、
Twilio、CircleCI、Fly.io 等使用 Atlas Statuspage 托管的官方状态页。
"""

import datetime

from .. import model
from ..http import FetchError

# 超过该时长未更新的未关闭事件视为"僵尸记录"，不再计入进行中
ZOMBIE_DAYS = 14
# 只有最近这么久内有更新的事件，才允许在厂商 indicator 滞后时提升整体状态
RECENT_HOURS = 6

DESCRIPTION_ZH = {
    "all systems operational": "全部系统运行正常",
    "partially degraded service": "部分服务降级",
    "minor service outage": "少量服务中断",
    "significant service outage": "大面积服务中断",
    "major service outage": "重大服务中断",
    "maintenance in progress": "维护进行中",
    "degraded performance": "性能降级",
}


def _localize(description, indicator):
    if not description:
        return model.STATUS_LABELS.get(model.INDICATOR_STATUS.get(indicator, "unknown"), "")
    key = description.strip().lower()
    return DESCRIPTION_ZH.get(key, description.strip())


def _components(data):
    groups = {}
    for item in data.get("components") or []:
        if item.get("group"):
            groups[item.get("id")] = (item.get("name") or "").strip()[:60]

    leaves = []
    for item in data.get("components") or []:
        if item.get("group"):
            continue
        name = (item.get("name") or "").strip()
        if not name:
            continue
        group_name = groups.get(item.get("group_id")) or "核心服务"
        if item.get("only_show_if_degraded") and item.get("status") == "operational":
            continue
        leaves.append(
            {
                "name": name[:120],
                "status": model.component_status(item.get("status")),
                "group": group_name or "核心服务",
            }
        )
    return model.component_list(leaves)


def _incident(source_id, raw, is_maintenance=False):
    raw_updates = raw.get("incident_updates") or []
    updates = []
    for update in sorted(raw_updates, key=lambda u: u.get("created_at") or ""):
        updates.append(
            {
                "at": model.iso(model.parse_iso(update.get("created_at")) or model.now_utc()),
                "status": model.incident_status(update.get("status")),
                "body": (update.get("body") or "").strip()[:1200],
            }
        )
    impact = "maintenance" if is_maintenance else model.impact(raw.get("impact"))
    started = model.parse_iso(raw.get("created_at") or raw.get("updated_at"))
    resolved = model.parse_iso(raw.get("resolved_at"))
    if is_maintenance and raw.get("scheduled_for"):
        started = model.parse_iso(raw.get("scheduled_for"))
    status = model.incident_status(raw.get("status"))
    if is_maintenance and status not in ("in_progress", "completed"):
        status = "scheduled"
    if resolved and status != "completed":
        status = "resolved"
    return {
        "id": model.make_id(source_id, raw.get("id")),
        "title": (raw.get("name") or "未命名事件").strip()[:300],
        "impact": impact,
        "status": status,
        "started_at": model.iso(started) if started else None,
        "updated_at": model.iso(model.parse_iso(raw.get("updated_at")) or model.now_utc()),
        "resolved_at": model.iso(resolved) if resolved else None,
        "url": raw.get("shortlink") or raw.get("url") or "",
        "updates": updates[-8:],
    }


def collect(source, fetch):
    base = source["base"].rstrip("/")
    resp = fetch(base + "/api/v2/summary.json", accept="application/json")
    try:
        data = resp.json()
    except ValueError:
        raise FetchError("状态页响应不是合法 JSON（可能被 WAF 拦截）")

    if not isinstance(data, dict):
        raise FetchError("状态页响应结构异常")

    status_obj = data.get("status") or {}
    indicator = (status_obj.get("indicator") or "none").lower()
    description = _localize(status_obj.get("description"), indicator)

    components = _components(data)
    incidents = []
    for raw in data.get("incidents") or []:
        incidents.append(_incident(source["id"], raw))
    for raw in data.get("scheduled_maintenances") or []:
        incidents.append(_incident(source["id"], raw, is_maintenance=True))

    now = model.now_utc()
    unresolved = [
        i
        for i in incidents
        if i["status"] not in ("resolved", "completed", "scheduled") and not i["resolved_at"]
    ]
    active = [i for i in unresolved if _hours_since(i.get("updated_at"), now) <= ZOMBIE_DAYS * 24]

    overall = model.INDICATOR_STATUS.get(indicator, "unknown")
    recent = [i for i in active if _hours_since(i.get("updated_at"), now) <= RECENT_HOURS]
    if overall == "operational" and recent:
        # 厂商 indicator 有滞后时，用最近仍在更新的事件兜底；陈旧事件不参与推断
        active_impacts = [i["impact"] for i in recent]
        if "critical" in active_impacts or "major" in active_impacts:
            overall = "major_outage"
        elif any(i not in ("maintenance", "none") for i in active_impacts):
            overall = "degraded"

    updated = model.parse_iso((data.get("page") or {}).get("updated_at"))
    if not updated and incidents:
        stamps = [model.parse_iso(i["updated_at"]) for i in incidents if i["updated_at"]]
        stamps = [s for s in stamps if s]
        updated = max(stamps) if stamps else None

    return {
        "status": overall,
        "indicator": indicator,
        "description": description,
        "updated_at": model.iso(updated) if updated else None,
        "components": components,
        "active_incidents": _slim(active),
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }


def _hours_since(value, now):
    parsed = model.parse_iso(value)
    if not parsed:
        return float("inf")
    return max(0.0, (now - parsed).total_seconds() / 3600.0)


def _slim(incidents):
    return [
        {
            "id": i["id"],
            "title": i["title"],
            "impact": i["impact"],
            "status": i["status"],
            "started_at": i["started_at"],
            "updated_at": i["updated_at"],
            "url": i["url"],
        }
        for i in incidents[:10]
    ]