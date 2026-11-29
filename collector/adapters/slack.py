# -*- coding: utf-8 -*-
"""Slack 状态接口（api/v2.0.0/current）适配器。"""

from .. import model
from ..http import FetchError


def collect(source, fetch):
    resp = fetch(source["url"], accept="application/json")
    try:
        data = resp.json()
    except ValueError:
        raise FetchError("Slack 状态接口返回非 JSON")

    raw_status = (data.get("status") or "").strip().lower()
    active = data.get("active_incidents") or []
    incidents = []
    for raw in active:
        started = model.parse_iso(raw.get("date_created"))
        incidents.append(
            {
                "id": model.make_id(source["id"], raw.get("id") or raw.get("date_created")),
                "title": (raw.get("title") or raw.get("note") or "Slack 事件").strip()[:300],
                "impact": "major" if raw_status in ("incident", "outage") else "minor",
                "status": "monitoring",
                "started_at": model.iso(started) if started else None,
                "updated_at": model.iso(
                    model.parse_iso(data.get("date_updated")) or model.now_utc()
                ),
                "resolved_at": None,
                "url": source["official_url"],
                "updates": [
                    {
                        "at": model.iso(started) if started else model.iso(),
                        "status": "monitoring",
                        "body": (raw.get("note") or "").strip()[:1200],
                    }
                ]
                if raw.get("note")
                else [],
            }
        )

    if raw_status in ("ok", ""):
        status = "operational"
        description = "全部系统运行正常"
    elif raw_status in ("incident", "outage", "major"):
        status = "major_outage"
        description = "Slack 正在处理故障"
    else:
        status = "degraded"
        description = "Slack 服务异常"

    if not active and status != "operational":
        status = "operational"
        description = "全部系统运行正常"

    updated = model.parse_iso(data.get("date_updated"))
    return {
        "status": status,
        "indicator": {"operational": "none", "degraded": "minor", "major_outage": "major"}[status],
        "description": description,
        "updated_at": model.iso(updated) if updated else None,
        "components": [
            {"name": "Messaging / API", "status": status, "group": "核心服务"}
        ],
        "active_incidents": [
            {
                "id": i["id"],
                "title": i["title"],
                "impact": i["impact"],
                "status": i["status"],
                "started_at": i["started_at"],
                "updated_at": i["updated_at"],
                "url": i["url"],
            }
            for i in incidents
        ],
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }