# -*- coding: utf-8 -*-
"""Google Cloud 官方 incidents.json 适配器。

未结束（end 为空）的事件视为进行中；事件文本为英文原文，不做机器翻译。
"""

from .. import model
from ..http import FetchError

IMPACT_BY_STATUS = {
    "SERVICE_OUTAGE": "major_outage",
    "SERVICE_DISRUPTION": "degraded",
    "SERVICE_INFORMATION": "operational",
    "SERVICE_MAINTENANCE": "maintenance",
}

SEVERITY_IMPACT = {"high": "major", "medium": "minor", "low": "none"}


def collect(source, fetch):
    resp = fetch(source["url"], accept="application/json")
    try:
        data = resp.json()
    except ValueError:
        raise FetchError("Google Cloud incidents 接口返回非 JSON")

    if not isinstance(data, list):
        raise FetchError("Google Cloud incidents 结构异常")

    incidents = []
    active = []
    affected = []
    for raw in data:
        end = raw.get("end")
        if end:
            continue
        status_impact = (raw.get("status_impact") or "").upper()
        severity = (raw.get("severity") or "").lower()
        inc_status = "monitoring"
        recent = raw.get("most_recent_update") or {}
        recent_status = (recent.get("status") or "").upper()
        if recent_status in ("RESOLVED",):
            continue
        elif recent_status in ("ONGOING", "SERVICE_DISRUPTION", "SERVICE_OUTAGE"):
            inc_status = "investigating"
        elif recent_status == "MONITORING":
            inc_status = "monitoring"

        began = model.parse_iso(raw.get("begin")) or model.parse_iso(raw.get("created"))
        modified = model.parse_iso(raw.get("modified"))

        updates = []
        for update in raw.get("updates") or []:
            when = model.parse_iso(update.get("when") or update.get("created"))
            updates.append(
                {
                    "at": model.iso(when) if when else model.iso(),
                    "status": "monitoring"
                    if (update.get("status") or "").upper() == "MONITORING"
                    else "investigating",
                    "body": (update.get("text") or "").strip()[:1200],
                }
            )

        incident = {
            "id": model.make_id(source["id"], raw.get("id") or raw.get("number")),
            "title": (raw.get("external_desc") or "Google Cloud 事件").strip()[:300],
            "impact": SEVERITY_IMPACT.get(severity, "minor"),
            "status": inc_status,
            "started_at": model.iso(began) if began else None,
            "updated_at": model.iso(modified) if modified else model.iso(),
            "resolved_at": None,
            "url": "https://status.cloud.google.com/incidents/%s" % (raw.get("id") or ""),
            "updates": updates[-8:],
        }
        incidents.append(incident)
        active.append(incident)
        for product in raw.get("affected_products") or []:
            title = (product.get("title") or "").strip()
            if title:
                affected.append(
                    {
                        "name": title[:120],
                        "status": IMPACT_BY_STATUS.get(status_impact, "degraded") or "degraded",
                        "group": "受影响产品",
                    }
                )

    overall = "operational"
    for item in active:
        IMPACT_ORDER = {"degraded": 1, "partial_outage": 2, "major_outage": 3}
        if IMPACT_ORDER.get(item["impact"], 1) >= 3:
            overall = "major_outage"
        elif overall == "operational":
            overall = "degraded"

    modified_stamps = [model.parse_iso(raw.get("modified")) for raw in data]
    modified_stamps = [s for s in modified_stamps if s]

    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "major_outage": "major"}[overall],
        "description": "有 %d 起进行中事件" % len(active) if active else "无进行中事件",
        "updated_at": model.iso(max(modified_stamps)) if modified_stamps else None,
        "components": model.component_list(affected, limit=40),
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
            for i in active[:10]
        ],
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }