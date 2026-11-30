# -*- coding: utf-8 -*-
"""Apple 中国状态页适配器。

官方页面消费一个静态 JS 数据文件（system_status_zh_CN.js），内容是 JSON
或 JSONP 包装。服务目录有 50 多项，事件带状态类型（Outage/Issue/Maintenance）
和生命周期（ongoing/resolved）。
"""

import re

from .. import model
from ..http import FetchError

URL = "https://www.apple.com/support/systemstatus/data/system_status_zh_CN.js"
JSONP_RE = re.compile(r"^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\(([\s\S]*)\)\s*;?\s*$")

IMPACT_MAP = {
    "outage": "major_outage",
    "issue": "degraded",
    "maintenance": "maintenance",
}


def _payload(text):
    stripped = text.strip()
    match = JSONP_RE.match(stripped)
    body = match.group(1) if match else stripped
    try:
        import json

        return json.loads(body)
    except ValueError:
        raise FetchError("Apple 状态数据不是合法 JSON")


def _parse_event(source_id, service_name, raw):
    type_raw = (raw.get("statusType") or "").strip()
    impact = IMPACT_MAP.get(type_raw.lower(), "degraded")
    lifecycle = (raw.get("eventStatus") or "").strip().lower()
    started = model.parse_iso(_ms(raw.get("epochStartDate")))
    ended = model.parse_iso(_ms(raw.get("epochEndDate")))
    message = (raw.get("message") or "").strip()
    title = message or ("%s 状态更新" % service_name)
    updates = []
    if message:
        updates.append(
            {
                "at": model.iso(started) if started else model.iso(),
                "status": "resolved" if lifecycle == "resolved" else "investigating",
                "body": message[:1200],
            }
        )
    if lifecycle == "resolved" and ended:
        updates.append(
            {
                "at": model.iso(ended),
                "status": "resolved",
                "body": "已恢复",
            }
        )
    return {
        "id": model.make_id(source_id, "%s-%s" % (service_name, raw.get("messageId"))[:120]),
        "title": title[:300],
        "impact": impact,
        "status": "resolved" if lifecycle == "resolved" else "investigating",
        "started_at": model.iso(started) if started else None,
        "updated_at": model.iso(ended or started or model.now_utc()),
        "resolved_at": model.iso(ended) if ended else None,
        "url": "",
        "updates": updates[-8:],
    }


def _ms(value):
    if not isinstance(value, (int, float)) or value <= 0:
        return None
    import datetime

    return model.iso(datetime.datetime.fromtimestamp(float(value) / 1000.0, model.UTC))


def collect(source, fetch):
    resp = fetch(URL, accept="application/javascript, application/json, text/javascript")
    data = _payload(resp.text)
    if not isinstance(data, dict):
        raise FetchError("Apple 状态数据结构异常")
    services = data.get("services") or []
    if not isinstance(services, list) or not services:
        raise FetchError("Apple 服务目录为空")

    components = []
    incidents = []
    active = []
    overall = "operational"
    for item in services:
        if not isinstance(item, dict):
            continue
        name = (item.get("serviceName") or "").strip()
        if not name:
            continue
        service_status = "operational"
        for raw in item.get("events") or []:
            if not isinstance(raw, dict):
                continue
            incident = _parse_event(source["id"], name, raw)
            incidents.append(incident)
            if incident["status"] != "resolved":
                active.append(incident)
                service_status = model.worst(service_status, incident["impact"])
                overall = model.worst(overall, incident["impact"])
        components.append({"name": name[:120], "status": service_status, "group": "Apple 服务"})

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

    if active:
        description = "有 %d 起进行中事件" % len(active)
    else:
        description = "全部服务运行正常"

    latest = None
    for item in incidents:
        stamp = model.parse_iso(item["updated_at"])
        if stamp and (latest is None or stamp > latest):
            latest = stamp

    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical", "maintenance": "maintenance"}.get(overall, "none"),
        "description": description,
        "updated_at": model.iso(latest) if latest else None,
        "components": model.component_list(components, limit=120),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }
