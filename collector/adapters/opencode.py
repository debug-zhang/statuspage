# -*- coding: utf-8 -*-
"""OpenCode 状态页适配器（status.opencode.ai/api/status）。

官方页面自己消费同一份 JSON：组件目录、进行中事件、事件更新说明。
快照带 `stale` 标记与 updatedAt；超过 3 分钟未更新视为监测断档，不拿旧数据冒充新鲜。
"""

import datetime

from .. import model
from ..http import FetchError

STALE_SECONDS = 180

SERVICES = {
    "console": ("Console API", "Console"),
    "logs": ("Request logs", "Console"),
    "inference": ("Inference API", "Inference"),
    "go": ("Go", "Inference"),
    "payg": ("Pay-as-you-go", "Inference"),
    "free": ("Free inference", "Inference"),
}

STATUS_MAP = {
    "operational": "operational",
    "degraded": "degraded",
    "outage": "major_outage",
}

REASON_TITLE = {
    "errors": "错误率升高",
    "upstream": "上游服务异常",
    "latency": "响应变慢",
    "availability": "服务可用性下降",
    "none": "服务异常",
}


def _service_name(service_id):
    return SERVICES.get(service_id, (service_id, None))[0]


def _service_group(service_id):
    return SERVICES.get(service_id, (None, "核心服务"))[1]


def _ms_iso(value):
    if not isinstance(value, (int, float)) or value <= 0:
        return None
    return model.iso(datetime.datetime.fromtimestamp(float(value) / 1000.0, model.UTC))


def _status(raw):
    key = (raw or "").strip().lower()
    if key == "unknown":
        raise FetchError("OpenCode 组件没有监测数据")
    return STATUS_MAP.get(key, "operational")


def _event_title(reason, severity):
    base = REASON_TITLE.get((reason or "").strip().lower(), "服务异常")
    return base if severity != "major_outage" else base + "（中断）"


def collect(source, fetch):
    url = source.get("url") or (source["official_url"].rstrip("/") + "/api/status")
    resp = fetch(url, accept="application/json")
    try:
        data = resp.json()
    except ValueError:
        raise FetchError("OpenCode 状态接口返回非 JSON")
    if not isinstance(data, dict):
        raise FetchError("OpenCode 状态接口结构异常")

    updated_at = _ms_iso(data.get("updatedAt"))
    stale = data.get("stale")
    now = model.now_utc()
    if stale is True:
        raise FetchError("OpenCode 监测快照已标记过期")
    if updated_at:
        age = (now - model.parse_iso(updated_at)).total_seconds()
        if age > STALE_SECONDS:
            raise FetchError("OpenCode 监测快照超过 %d 秒未更新" % STALE_SECONDS)

    overall = _status(data.get("status"))
    raw_components = data.get("components") or []
    if not isinstance(raw_components, list) or not raw_components:
        raise FetchError("OpenCode 组件目录为空")

    components = []
    component_status = {}
    for raw in raw_components:
        if not isinstance(raw, dict):
            continue
        service = str(raw.get("service") or "").strip()
        if not service:
            continue
        status = _status(raw.get("status"))
        for model_info in raw.get("breakdown") or []:
            if isinstance(model_info, dict):
                try:
                    status = model.worst(status, _status(model_info.get("status")))
                except FetchError:
                    continue
        component_status[service] = status
        if status != "operational":
            overall = model.worst(overall, status)
        components.append(
            {
                "name": _service_name(service)[:120],
                "status": status,
                "group": (_service_group(service) or "核心服务")[:60],
            }
        )

    notes_by_event = {}
    for note in data.get("notes") or []:
        if not isinstance(note, dict):
            continue
        event_id = str(note.get("event") or "").strip()
        if event_id:
            notes_by_event.setdefault(event_id, []).append(note)

    incidents = []
    active = []
    for raw in data.get("incidents") or []:
        if not isinstance(raw, dict):
            continue
        incident_id = raw.get("id")
        event_id = str(raw.get("event") or "").strip()
        service = str(raw.get("service") or "").strip()
        started = _ms_iso(raw.get("startedAt"))
        resolved = _ms_iso(raw.get("resolvedAt"))
        severity = _status(raw.get("status"))
        reason = (raw.get("reason") or "").strip().lower()
        title = _event_title(reason, severity)
        if service:
            title += " · " + _service_name(service)
        models = [str(m.get("id")) for m in (raw.get("models") or []) if isinstance(m, dict) and m.get("id")]
        if models:
            title += "（" + ", ".join(models[:4]) + "）"
        updates = []
        for note in notes_by_event.get(event_id, []):
            updates.append(
                {
                    "at": _ms_iso(note.get("at")) or model.iso(),
                    "status": "unknown",
                    "body": (note.get("body") or "").strip()[:1200],
                }
            )
        updates.sort(key=lambda item: item["at"] or "")
        state = "resolved"
        if not resolved:
            own = component_status.get(service, "operational")
            state = "monitoring" if own == "operational" else "in_progress"
        incident = {
            "id": model.make_id(source["id"], incident_id),
            "title": title[:300],
            "impact": severity if severity != "operational" else "minor",
            "status": state,
            "started_at": started,
            "updated_at": resolved or (updates[-1]["at"] if updates else started) or model.iso(),
            "resolved_at": resolved,
            "url": (source["official_url"].rstrip("/") + "#incident-" + event_id) if event_id else "",
            "updates": updates[-8:],
        }
        incidents.append(incident)
        if not resolved:
            active.append(incident)
            overall = model.worst(overall, severity)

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
    elif overall == "operational":
        description = "全部服务运行正常"
    else:
        description = "部分服务降级"

    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical"}.get(overall, "none"),
        "description": description,
        "updated_at": updated_at,
        "components": model.component_list(components, limit=120),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }
