# -*- coding: utf-8 -*-
"""状态归一化与共享数据结构。"""

import datetime
import hashlib

UTC = datetime.timezone.utc

# 服务状态，按严重度从低到高排列（blocked/unknown 不参与"更严重"比较，单列）
STATUS_ORDER = [
    "operational",
    "maintenance",
    "degraded",
    "partial_outage",
    "major_outage",
]

STATUS_LABELS = {
    "operational": "运行正常",
    "maintenance": "维护中",
    "degraded": "性能降级",
    "partial_outage": "部分中断",
    "major_outage": "大面积中断",
    "blocked": "采集受阻",
    "unknown": "数据未知",
}

# 只有这些状态算"异常"，用于汇总条
ABNORMAL = {"degraded", "partial_outage", "major_outage"}

COMPONENT_STATUS = {
    "operational": "operational",
    "degraded_performance": "degraded",
    "partial_outage": "partial_outage",
    "major_outage": "major_outage",
    "under_maintenance": "maintenance",
    "maintenance": "maintenance",
}

INDICATOR_STATUS = {
    "none": "operational",
    "minor": "degraded",
    "major": "major_outage",
    "critical": "major_outage",
    "maintenance": "maintenance",
}

INCIDENT_STATUS = {
    "investigating": "investigating",
    "identified": "identified",
    "monitoring": "monitoring",
    "resolved": "resolved",
    "postmortem": "resolved",
    "scheduled": "scheduled",
    "in_progress": "in_progress",
    "completed": "completed",
    "verifying": "monitoring",
}

IMPACTS = {"none", "minor", "major", "critical", "maintenance"}


def now_utc():
    return datetime.datetime.now(UTC)


def iso(dt=None):
    dt = dt or now_utc()
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value):
    """宽松解析 ISO8601 / RFC822，失败返回 None。"""
    if not value:
        return None
    value = str(value).strip()
    if not value:
        return None
    # RFC 822（RSS）：Sun, 29 Nov 2026 15:23:00 Z
    for fmt in (
        "%a, %d %b %Y %H:%M:%S %z",
        "%a, %d %b %Y %H:%M:%S %Z",
        "%Y-%m-%dT%H:%M:%S%z",
        "%Y-%m-%dT%H:%M:%S.%f%z",
        "%Y-%m-%dT%H:%M:%SZ",
        "%Y-%m-%dT%H:%M:%S.%fZ",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d",
    ):
        try:
            dt = datetime.datetime.strptime(value, fmt)
        except ValueError:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    try:
        cleaned = value.replace("Z", "+00:00")
        dt = datetime.datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    except ValueError:
        return None


def worst(*statuses):
    """返回最严重的服务状态；不把 blocked/unknown 当作故障。"""
    ranked = [s for s in statuses if s in STATUS_ORDER]
    if not ranked:
        for s in statuses:
            if s == "blocked":
                return "blocked"
        return "unknown"
    return max(ranked, key=lambda s: STATUS_ORDER.index(s))


def status_label(status):
    return STATUS_LABELS.get(status, "数据未知")


def component_status(raw):
    key = (raw or "").strip().lower()
    return COMPONENT_STATUS.get(key, "unknown")


def incident_status(raw):
    key = (raw or "").strip().lower()
    return INCIDENT_STATUS.get(key, "investigating")


def impact(raw):
    key = (raw or "").strip().lower()
    return key if key in IMPACTS else "minor"


def make_id(platform_id, raw_id):
    raw_id = str(raw_id or "").strip()
    if not raw_id:
        raw_id = hashlib.sha1(
            ("%s:%s" % (platform_id, now_utc().isoformat())).encode("utf-8")
        ).hexdigest()[:12]
    return "%s:%s" % (platform_id, raw_id)


def fingerprint(*parts):
    joined = "\x1f".join("" if p is None else str(p) for p in parts)
    return hashlib.sha1(joined.encode("utf-8")).hexdigest()[:16]


def component_list(items, limit=80):
    """统一组件结构并限量。异常组件优先保留，避免快照过大。"""
    normalized = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        name = (item.get("name") or "").strip()
        if not name:
            continue
        status = item.get("status")
        if status not in STATUS_ORDER:
            status = component_status(status)
        normalized.append(
            {
                "name": name[:120],
                "status": status,
                "group": (item.get("group") or "").strip()[:60] or "其他",
            }
        )
    if len(normalized) <= limit:
        return normalized
    abnormal = [c for c in normalized if c["status"] != "operational"]
    normal = [c for c in normalized if c["status"] == "operational"]
    return abnormal[:limit] if len(abnormal) > limit else abnormal + normal[: limit - len(abnormal)]


def summarize(platform):
    """给卡片一行摘要。"""
    components = platform.get("components", [])
    abnormal_components = [
        c for c in components if c.get("status") not in ("operational", "maintenance")
    ]
    maintenance_components = [c for c in components if c.get("status") == "maintenance"]
    active = platform.get("active_incidents") or []
    parts = []
    if abnormal_components:
        parts.append("%d 个组件异常" % len(abnormal_components))
    if maintenance_components:
        parts.append("%d 个组件维护中" % len(maintenance_components))
    if active:
        parts.append("%d 起进行中事件" % len(active))
    if not parts:
        if platform.get("collect", {}).get("state") == "blocked":
            return platform.get("collect", {}).get("error") or "暂无公开数据源"
        if platform.get("status") == "maintenance":
            return "计划维护中"
        return "全部组件正常"
    return " · ".join(parts)