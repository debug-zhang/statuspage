# -*- coding: utf-8 -*-
"""FlashDuty 托管状态页适配器（MiniMax / DeepSeek / StreamLake）。

页面是 Next.js RSC 渲染：当前组件目录与进行中事件都在
`self.__next_f.push([1,"..."])` 的 Flight 载荷里。这里只做 JSON 字面量解码，
不执行页面脚本。

页面数据里没有历史的完整窗口，事件从进行中的 change 里取；已关闭的事件由
上游的 /history 页面提供（可选），拿不到就只影响历史覆盖，不影响当前状态。
"""

import json
import re

from .. import model
from ..http import FetchError

PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)')
LINE_RE = re.compile(r"^([0-9a-f]+):", re.I)

STATUS_MAP = {
    "operational": "operational",
    "degraded": "degraded",
    "partial_outage": "partial_outage",
    "full_outage": "major_outage",
}

IMPACT_ORDER = {"operational": 0, "maintenance": 1, "degraded": 2, "partial_outage": 3, "major_outage": 4}


def _flight_properties(html):
    stream = []
    for raw in PUSH_RE.findall(html):
        try:
            stream.append(json.loads(raw))
        except ValueError:
            raise FetchError("FlashDuty 页面载荷解析失败")
    text = "".join(stream)
    if not text:
        raise FetchError("FlashDuty 页面没有内嵌状态数据")

    properties = []
    for line in text.split("\n"):
        match = LINE_RE.match(line)
        if not match:
            continue
        try:
            node = json.loads(line[match.end():])
        except ValueError:
            continue
        if isinstance(node, list) and len(node) > 3 and isinstance(node[3], dict):
            properties.append(node[3])
    return properties


def _find_initial_data(properties):
    candidates = []
    for entry in properties:
        data = entry.get("initialData")
        if isinstance(data, dict) and ("page" in data or "active_changes" in data):
            candidates.append(data)
    if not candidates:
        raise FetchError("FlashDuty 页面缺少当前状态快照")
    first = candidates[0]
    for other in candidates[1:]:
        if json.dumps(other, sort_keys=True) != json.dumps(first, sort_keys=True):
            raise FetchError("FlashDuty 页面存在冲突的状态快照")
    return first, candidates


def _find_updated_at(properties):
    for entry in properties:
        value = entry.get("initialDataUpdatedAt")
        if isinstance(value, (int, float)) and value > 0:
            return value
    return None


def _ms_iso(value):
    try:
        seconds = float(value) / 1000.0
    except (TypeError, ValueError):
        return None
    import datetime

    return model.iso(datetime.datetime.fromtimestamp(seconds, model.UTC))


def _section_names(page):
    names = {}
    for item in page.get("components") or []:
        if not isinstance(item, dict):
            continue
        cid = item.get("component_id")
        name = (item.get("name") or "").strip()
        if cid and name:
            names[str(cid)] = name
    return names


def _component_groups(page, source):
    configured = source.get("groups") or {}
    sections = _section_names(page)
    return configured, sections


def _change_state(raw):
    return (raw.get("status") or "").strip().lower()


def _active_change(change):
    state = _change_state(change)
    if state in ("resolved", "completed"):
        return False
    kind = (change.get("type") or "").strip().lower()
    if kind == "maintenance" and state != "in_progress":
        return False
    return True


def _change_components(change):
    result = []
    for raw in change.get("affected_components") or []:
        if not isinstance(raw, dict):
            continue
        cid = str(raw.get("component_id") or "").strip()
        status = STATUS_MAP.get(str(raw.get("status") or "").strip().lower())
        if cid and status:
            result.append((cid, status))
    return result


def _change_updates(change):
    updates = []
    for raw in change.get("updates") or []:
        if not isinstance(raw, dict):
            continue
        at = _ms_iso((raw.get("at_seconds") or 0) * 1000)
        state = (raw.get("status") or "unknown").strip().lower()
        updates.append(
            {
                "at": at or model.iso(),
                "status": model.INCIDENT_STATUS.get(state, state if state in model.INCIDENT_STATUS.values() else "unknown"),
                "body": (raw.get("description") or "").strip()[:1200],
            }
        )
    updates.sort(key=lambda item: item["at"] or "")
    return updates[-8:]


def _change_incident(source_id, change, is_active):
    cid = change.get("change_id") or change.get("id")
    kind = (change.get("type") or "").strip().lower()
    state = (change.get("status") or "").strip().lower()
    started = model.parse_iso(_ms_iso((change.get("start_at_seconds") or 0) * 1000))
    closed = change.get("close_at_seconds")
    resolved = model.parse_iso(_ms_iso((closed or 0) * 1000)) if closed else None
    updates = _change_updates(change)

    impact = "maintenance" if kind == "maintenance" else "minor"
    if kind != "maintenance":
        severities = [status for _, status in _change_components(change)]
        worst = model.worst(*severities)
        impact = worst if worst in ("degraded", "partial_outage", "major_outage") else "minor"

    if resolved:
        status = "resolved"
    elif kind == "maintenance":
        status = "in_progress" if state == "in_progress" else "scheduled"
    else:
        status = model.INCIDENT_STATUS.get(state, "investigating")

    updated = resolved or model.parse_iso((updates[-1]["at"] if updates else None)) or started or model.now_utc()
    title = (change.get("title") or "未命名事件").strip()[:300]
    return {
        "id": model.make_id(source_id, cid),
        "title": title,
        "impact": impact,
        "status": status,
        "started_at": model.iso(started) if started else None,
        "updated_at": model.iso(updated),
        "resolved_at": model.iso(resolved) if resolved else None,
        "url": "",
        "updates": updates,
    }


def _status_for(change_components, default="operational"):
    statuses = [status for _, status in change_components]
    if not statuses:
        return default
    return model.worst(*statuses)


def collect(source, fetch):
    url = source.get("url") or source["official_url"]
    resp = fetch(url, accept="text/html")
    properties = _flight_properties(resp.text)
    data, _ = _find_initial_data(properties)
    page = data.get("page") or {}
    if not isinstance(page, dict):
        raise FetchError("FlashDuty 页面缺少组件目录")

    updated_ms = _find_updated_at(properties)
    configured, sections = _component_groups(page, source)

    raw_components = [c for c in page.get("components") or [] if isinstance(c, dict)]
    if not raw_components:
        raise FetchError("FlashDuty 组件目录为空")

    # 组件默认正常；进行中的事件会把受影响组件覆盖成对应状态。
    component_state = {}
    active_changes = [c for c in data.get("active_changes") or [] if isinstance(c, dict)]
    active = []
    for change in active_changes:
        if not _active_change(change):
            continue
        active.append(change)
        for cid, status in _change_components(change):
            component_state[cid] = model.worst(component_state.get(cid, "operational"), status)

    components = []
    for item in raw_components:
        cid = str(item.get("component_id") or "").strip()
        name = (item.get("name") or "").strip()
        if not cid or not name:
            continue
        section = str(item.get("section_id") or "").strip()
        group = configured.get(section) or sections.get(section) or "核心服务"
        status = component_state.get(cid, "operational")
        components.append({"name": name[:120], "status": status, "group": group[:60]})

    overall = "operational"
    for change in active:
        kind = (change.get("type") or "").strip().lower()
        if kind == "maintenance":
            overall = model.worst(overall, "maintenance")
        else:
            overall = model.worst(overall, _status_for(_change_components(change), "degraded"))
    for status in component_state.values():
        overall = model.worst(overall, status)

    incidents = [_change_incident(source["id"], change, True) for change in active]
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
        for item in incidents[:10]
    ]

    if incidents:
        description = "有 %d 起进行中事件" % len(incidents)
    elif overall == "maintenance":
        description = "维护进行中"
    elif overall == "operational":
        description = "全部服务运行正常"
    else:
        description = "部分服务降级"

    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical", "maintenance": "maintenance"}.get(overall, "none"),
        "description": description,
        "updated_at": _ms_iso(updated_ms) if updated_ms else None,
        "components": model.component_list(components, limit=120),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": resp.elapsed_ms,
    }
