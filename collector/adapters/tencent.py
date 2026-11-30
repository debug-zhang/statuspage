# -*- coding: utf-8 -*-
"""腾讯云状态页适配器（status.cloud.tencent.com 的公开 JSON 接口）。

官方状态页由三个公开接口驱动：
- /v1/api/status/DescribeRegions
- /v1/api/status/DescribeProductsByRegion?RegionId=<region>
- /v1/api/status/DescribeProductEventForRegionInPeriod?RegionId=<region>&EndDate=<date>&NumOfDay=7

只采集配置里列出的地域，避免把某个地域的正常状态当成全国结论。
"""

import datetime

from .. import model
from ..http import FetchError

DEFAULT_REGIONS = ["ap-beijing", "ap-shanghai"]

STATUS_MAP = {
    "NORMAL": "operational",
    "NOTIFY": "degraded",
    "ABNORMAL": "partial_outage",
}

CHINA_OFFSET = datetime.timedelta(hours=8)


def _data(payload, label):
    if not isinstance(payload, dict):
        raise FetchError("腾讯云 %s 返回结构异常" % label)
    response = payload.get("Response") or {}
    if not isinstance(response, dict):
        raise FetchError("腾讯云 %s 返回结构异常" % label)
    if response.get("Error"):
        raise FetchError("腾讯云 %s 请求被拒绝" % label)
    data = response.get("Data")
    if not isinstance(data, dict):
        raise FetchError("腾讯云 %s 缺少数据" % label)
    return data


def _region_directory(fetch, base):
    payload = fetch(base + "/v1/api/status/DescribeRegions", accept="application/json").json()
    data = _data(payload, "地域目录")
    regions = {}
    for area in data.get("AreaDetailList") or []:
        if not isinstance(area, dict):
            continue
        for region in area.get("RegionList") or []:
            if not isinstance(region, dict):
                continue
            rid = str(region.get("RegionId") or "").strip()
            rname = (region.get("RegionName") or "").strip()
            if rid:
                regions[rid] = rname or rid
    return regions


def _china_date():
    return (model.now_utc() + CHINA_OFFSET).strftime("%Y-%m-%d")


def _product_status(raw):
    return STATUS_MAP.get((raw or "").strip().upper(), "unknown")


def _zone_updates(event):
    updates = []
    for zone in event.get("ZoneEventList") or []:
        if not isinstance(zone, dict):
            continue
        status = (zone.get("Status") or "").strip().upper()
        at = model.parse_iso(zone.get("EventTime"))
        body = (zone.get("Content") or "").strip()
        updates.append(
            {
                "at": model.iso(at) if at else model.iso(),
                "status": "resolved" if status == "NORMAL" else "unknown",
                "body": body[:1200],
            }
        )
    updates.sort(key=lambda item: item["at"] or "")
    return updates


def _current_events(region, region_name, product, severity, source_id):
    event = product.get("CurrentEvent")
    if not isinstance(event, dict):
        return []
    incidents = []
    for item in event.get("EventItemList") or []:
        if not isinstance(item, dict):
            continue
        updates = _zone_updates(item)
        started = model.parse_iso(updates[0]["at"]) if updates else None
        title = (item.get("Title") or product.get("ProductName") or "腾讯云事件").strip()
        incidents.append(
            {
                "id": model.make_id(source_id, "%s-%s-%s" % (region, product.get("ProductId"), item.get("EventId") or title)[:80]),
                "title": ("%s（%s）" % (title, region_name))[:300],
                "impact": "degraded" if severity == "degraded" else "partial_outage",
                "status": "investigating",
                "started_at": model.iso(started) if started else None,
                "updated_at": model.iso(updates[-1]["at"]) if updates else model.iso(),
                "resolved_at": None,
                "url": "",
                "updates": updates[-8:],
            }
        )
    return incidents


def collect(source, fetch):
    base = (source.get("base") or source["official_url"]).rstrip("/")
    regions = source.get("regions") or DEFAULT_REGIONS
    directory = _region_directory(fetch, base)

    selected = []
    for region in regions:
        if region in directory:
            selected.append(region)
    if not selected:
        raise FetchError("腾讯云地域目录里没有配置的地域")

    end_date = _china_date()
    components = []
    incidents = []
    overall = "operational"

    for region in selected:
        region_name = directory.get(region, region)
        catalog_resp = fetch(
            base + "/v1/api/status/DescribeProductsByRegion?RegionId=" + region,
            accept="application/json",
        )
        catalog = _data(catalog_resp.json(), "%s 产品目录" % region_name)
        catalog_ids = {}
        for product in catalog.get("List") or []:
            if not isinstance(product, dict):
                continue
            pid = str(product.get("ProductId") or "").strip()
            if pid:
                catalog_ids[pid] = (product.get("ProductName") or pid).strip()

        current_resp = fetch(
            base
            + "/v1/api/status/DescribeProductEventForRegionInPeriod?RegionId="
            + region
            + "&EndDate="
            + end_date
            + "&NumOfDay=7",
            accept="application/json",
        )
        current = _data(current_resp.json(), "%s 当前状态" % region_name)

        seen = set()
        for category in current.get("CategoryList") or []:
            if not isinstance(category, dict):
                continue
            for product in category.get("ProductList") or []:
                if not isinstance(product, dict):
                    continue
                pid = str(product.get("ProductId") or "").strip()
                if not pid or pid not in catalog_ids or pid in seen:
                    continue
                seen.add(pid)
                severity = _product_status(product.get("CurrentStatus"))
                overall = model.worst(overall, severity)
                components.append(
                    {
                        "name": catalog_ids[pid][:120],
                        "status": severity,
                        "group": region_name[:60],
                    }
                )
                if severity != "operational":
                    incidents.extend(
                        _current_events(region, region_name, product, severity, source["id"])
                    )

    active = [item for item in incidents if item["status"] != "resolved"]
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
    abnormal = sum(1 for c in components if c["status"] != "operational")
    description = (
        "有 %d 个产品异常" % abnormal
        if abnormal
        else "所选地域产品运行正常（%d 个）" % len(components)
    )
    return {
        "status": overall,
        "indicator": {"operational": "none", "degraded": "minor", "partial_outage": "major", "major_outage": "critical"}.get(overall, "none"),
        "description": description,
        "updated_at": model.iso(),
        "components": model.component_list(components, limit=160),
        "active_incidents": slim,
        "incidents": incidents,
        "latency_ms": catalog_resp.elapsed_ms,
    }
