# -*- coding: utf-8 -*-
"""xAI 状态页适配器（status.x.ai）。

官方提供两个 JSON 接口：
- /api/status：产品与组件目录 + 聚合状态
- /api/incidents?status=active：进行中的事件

`info` 是信息标记，不当作服务影响；组件的可用状态以 available/degraded/unavailable 为准。
"""

from .. import model
from ..http import FetchError

STATUS_MAP = {
    "available": "operational",
    "degraded": "degraded",
    "unavailable": "major_outage",
    "outage": "major_outage",
    "maintenance": "maintenance",
    "info": None,
}

IMPACT_MAP = {
    "none": "none",
    "minor": "degraded",
    "major": "major_outage",
    "critical": "major_outage",
}


def _service_status(raw):
    return STATUS_MAP.get((raw or "").strip().lower())


def _incident(source_id, raw):
    impact_raw = (raw.get("impact") or "minor").strip().lower()
    impact = IMPACT_MAP.get(impact_raw, "degraded")
    updates = []
    for update in raw.get("updates") or []:
        if not isinstance(update, dict):
            continue
        updates.append(
            {
                "at": model.iso(model.parse_iso(update.get("created_at")) or model.now_utc()),
                "status": model.incident_status(update.get("status")),
                "body": (update.get("body") or "").strip()[:1200],
            }
        )
    updates.sort(key=lambda item: item["at"] or "")
    started = model.parse_iso(raw.get("started_at"))
    resolved = model.parse_iso(raw.get("resolved_at"))
    state = model.incident_status(raw.get("status"))
    if resolved:
        state = "resolved"
    return {
        "id": model.make_id(source_id, raw.get("id")),
        "title": (raw.get("title") or "未命名事件").strip()[:300],
        "impact": impact,
        "status": state,
        "started_at": model.iso(started) if started else None,
        "updated_at": model.iso(model.parse_iso(raw.get("updated_at")) or model.now_utc()),
        "resolved_at": model.iso(resolved) if resolved else None,
        "url": (raw.get("url") or "").strip(),
        "updates": updates[-8:],
    }


def collect(source, fetch):
    base = (source.get("base") or source["official_url"]).rstrip("/")
    status_resp = fetch(base + "/api/status", accept="application/json")
    try:
        current = status_resp.json()
    except ValueError:
        raise FetchError("xAI 状态接口返回非 JSON")
    if not isinstance(current, dict):
        raise FetchError("xAI 状态接口结构异常")

    overall_raw = ((current.get("overall") or {}).get("status") or "").strip().lower()
    overall = _service_status(overall_raw)
    if overall is None:
        raise FetchError("xAI 聚合状态不是可用性信号")

    components = []
    product_groups = {}
    abnormal = False
    for product in current.get("products") or []:
        if not isinstance(product, dict):
            continue
        product_name = (product.get("name") or "").strip()
        product_id = str(product.get("id") or "").strip()
        product_groups[product_id] = product_name
        product_status = _service_status(product.get("status"))
        if product_status is not None:
            overall = model.worst(overall, product_status)
        for item in product.get("components") or []:
            if not isinstance(item, dict):
                continue
            name = (item.get("name") or "").strip()
            status = _service_status(item.get("status"))
            if not name:
                continue
            if status is None:
                continue
            if status != "operational":
                abnormal = True
            components.append({"name": name[:120], "status": status, "group": (product_name or "核心服务")[:60]})
            overall = model.worst(overall, status)

    try:
        active_resp = fetch(base + "/api/incidents?status=active", accept="application/json")
        active_data = active_resp.json()
    except ValueError:
        raise FetchError("xAI 进行中事件接口返回非 JSON")

    active = []
    incidents = []
    for raw in (active_data or {}).get("incidents") or []:
        if not isinstance(raw, dict):
            continue
        incident = _incident(source["id"], raw)
        if incident["status"] == "resolved":
            continue
        incidents.append(incident)
        active.append(incident)
        if incident["impact"] in ("degraded", "partial_outage", "major_outage"):
            overall = model.worst(overall, incident["impact"])

    slim = [
        {
            "id": item["id"],
            "title": item["title"],
            "impact": item["impact"],
            "status": item["status"],
            "started_at": item["started_at"],
            "updated_at": item["updated_at"],
            "url": item["url"],
        }
        for item in active[:10]
    ]

    if incidents:
        description = "有 %d 起进行中事件" % len(incidents)
    elif abnormal:
        description = "部分组件降级"
    else:
        description = "全部服务运行正常"

    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical", "maintenance": "maintenance"}.get(overall, "none"),
        "description": description,
        "updated_at": model.iso(model.parse_iso(current.get("updated_at"))) if current.get("updated_at") else None,
        "components": model.component_list(components, limit=160),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": status_resp.elapsed_ms,
    }
