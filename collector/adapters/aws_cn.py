# -*- coding: utf-8 -*-
"""AWS 中国区状态页适配器（health.amazonaws.cn）。

接口：
- /public/currentevents：当前进行中的事件（UTF-16 编码的 JSON 数组）
- /public/events：有限窗口的历史事件（同结构）
- 服务目录 services.json：service / service_name / region_id / event_type_code

事件的生命周期与严重度在 metadata.EVENT_LOG（JSON 字符串）里：
status 0=resolved，1=信息，2=降级，3=部分中断。
"""

import json

from .. import model
from ..http import FetchError

CURRENT_URL = "https://health.amazonaws.cn/public/currentevents"
CATALOG_URL = "https://servicedata-cn-north-1-prod.s3.cn-north-1.amazonaws.com.cn/services.json"
HISTORY_URL = "https://health.amazonaws.cn/public/events"

UPDATE_STATUS = {
    0: ("resolved", "operational"),
    1: ("investigating", "operational"),
    2: ("investigating", "degraded"),
    3: ("investigating", "partial_outage"),
}


def _decode_json(resp, label):
    body = resp.body
    for encoding in ("utf-16", "utf-8-sig", "utf-8"):
        try:
            text = body.decode(encoding)
        except (UnicodeDecodeError, LookupError):
            continue
        text = text.strip()
        if not text:
            continue
        try:
            return json.loads(text)
        except ValueError:
            continue
    raise FetchError("AWS 中国区 %s 不是合法 JSON" % label)


def _ts_iso(value):
    if not isinstance(value, (int, float)):
        return None
    import datetime

    return model.iso(datetime.datetime.fromtimestamp(float(value) / 1000.0, model.UTC))


def _event_log(raw):
    metadata = raw.get("metadata") or {}
    if not isinstance(metadata, dict):
        return []
    log = metadata.get("EVENT_LOG")
    if not log:
        return []
    try:
        parsed = json.loads(log) if isinstance(log, str) else log
    except ValueError:
        return []
    return parsed if isinstance(parsed, list) else []


def _event(source_id, raw):
    service = str(raw.get("service") or "").strip()
    region = str(raw.get("region") or "").strip()
    type_code = str(raw.get("typeCode") or "").strip()
    started = _ts_iso(raw.get("startTime"))
    ended = _ts_iso(raw.get("endTime"))
    updated = _ts_iso(raw.get("lastUpdatedTime"))

    updates = []
    for item in _event_log(raw):
        if not isinstance(item, dict):
            continue
        status = item.get("status")
        phase, _severity = UPDATE_STATUS.get(status, ("unknown", "operational"))
        at = _ts_iso((item.get("timestamp") or 0) * 1000)
        updates.append(
            {
                "at": at or model.iso(),
                "status": phase,
                "body": (item.get("message") or item.get("summary") or "").strip()[:1200],
            }
        )
    updates.sort(key=lambda entry: entry["at"] or "")

    last_status = None
    for item in _event_log(raw):
        if isinstance(item, dict) and item.get("status") in UPDATE_STATUS:
            last_status = item.get("status")
    resolved = ended is not None or last_status == 0
    impact = "minor"
    if not resolved and last_status == 2:
        impact = "degraded"
    elif not resolved and last_status == 3:
        impact = "partial_outage"

    summary = ""
    if updates:
        summary = updates[0]["body"] or ""
    title = summary or ("%s 事件" % (service or "AWS 中国区"))
    if region:
        title = "%s（%s）" % (title, region)

    return {
        "id": model.make_id(source_id, "%s:%s:%s" % (service, region, raw.get("startTime"))[:160]),
        "title": title[:300],
        "impact": impact,
        "status": "resolved" if resolved else "investigating",
        "started_at": started,
        "updated_at": updated or ended or started or model.iso(),
        "resolved_at": ended,
        "url": "",
        "updates": updates[-8:],
    }


def collect(source, fetch):
    catalog_resp = fetch(CATALOG_URL, accept="application/json")
    catalog = _decode_json(catalog_resp, "服务目录")
    if not isinstance(catalog, list) or not catalog:
        raise FetchError("AWS 中国区服务目录为空")

    current_resp = fetch(CURRENT_URL, accept="application/json")
    current = _decode_json(current_resp, "当前事件")
    if not isinstance(current, list):
        raise FetchError("AWS 中国区当前事件结构异常")

    history = []
    try:
        history_resp = fetch(HISTORY_URL, accept="application/json")
        decoded = _decode_json(history_resp, "历史事件")
        if isinstance(decoded, list):
            history = decoded
    except Exception:  # 历史缺失不影响当前状态
        history = []

    regions = {}
    components = {}
    for item in catalog:
        if not isinstance(item, dict):
            continue
        service = str(item.get("service") or "").strip()
        name = (item.get("service_name") or service).strip()
        region = str(item.get("region_id") or "").strip()
        region_name = (item.get("region_name") or region).strip()
        if not service or not name:
            continue
        regions[region] = region_name
        key = (service, region)
        if key not in components:
            components[key] = {
                "name": ("%s（%s）" % (name, region_name))[:120] if region else name[:120],
                "status": "operational",
                "group": (region_name or "AWS 中国区")[:60],
            }

    incidents = []
    for raw in current:
        if not isinstance(raw, dict):
            continue
        incident = _event(source["id"], raw)
        incidents.append(incident)
        if incident["status"] != "resolved":
            # 事件影响落到该区域的所有组件
            region = str(raw.get("region") or "").strip()
            for (service, comp_region), component in components.items():
                if comp_region == region:
                    component["status"] = model.worst(component["status"], incident["impact"])

    for raw in history:
        if not isinstance(raw, dict):
            continue
        incidents.append(_event(source["id"], raw))

    active = [item for item in incidents if item["status"] != "resolved"]
    overall = "operational"
    for item in active:
        overall = model.worst(overall, item["impact"])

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
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical"}.get(overall, "none"),
        "description": description,
        "updated_at": model.iso(latest) if latest else None,
        "components": model.component_list(list(components.values()), limit=160),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": current_resp.elapsed_ms,
    }
