# -*- coding: utf-8 -*-
"""Microsoft Azure 状态页 RSS 适配器。

官方 RSS 只发布进行中的全球事件；没有条目即视为无公开异常事件。
"""

import xml.etree.ElementTree as ET

from .. import model
from ..http import FetchError


def _text(item, tag):
    el = item.find(tag)
    return (el.text or "").strip() if el is not None and el.text else ""


def collect(source, fetch):
    resp = fetch(source["url"], accept="application/rss+xml, application/xml, text/xml")
    try:
        root = ET.fromstring(resp.body)
    except ET.ParseError:
        raise FetchError("Azure 状态 RSS 解析失败")

    channel = root.find("channel")
    if channel is None:
        raise FetchError("Azure 状态 RSS 缺少 channel")

    items = channel.findall("item")
    incidents = []
    for item in items:
        title = _text(item, "title")
        description = _text(item, "description")
        link = _text(item, "link") or source["official_url"]
        pub = model.parse_iso(_text(item, "pubDate"))
        blob = (title + " " + description).lower()
        if "resolved" in blob:
            status = "resolved"
        elif "monitoring" in blob:
            status = "monitoring"
        elif "investigating" in blob:
            status = "investigating"
        else:
            status = "monitoring"
        impact = "major" if ("outage" in blob or "中断" in blob) else "minor"
        incidents.append(
            {
                "id": model.make_id(source["id"], _text(item, "guid") or title),
                "title": (title or "Azure 事件")[:300],
                "impact": impact,
                "status": status,
                "started_at": model.iso(pub) if pub else None,
                "updated_at": model.iso(pub) if pub else model.iso(),
                "resolved_at": model.iso(pub) if status == "resolved" else None,
                "url": link,
                "updates": [
                    {
                        "at": model.iso(pub) if pub else model.iso(),
                        "status": status,
                        "body": description[:1200],
                    }
                ]
                if description
                else [],
            }
        )

    active = [i for i in incidents if i["status"] != "resolved"]
    if active:
        status = "major_outage" if any(i["impact"] == "major" for i in active) else "degraded"
    else:
        status = "operational"

    build = channel.find("lastBuildDate")
    updated = model.parse_iso(build.text) if build is not None else None

    return {
        "status": status,
        "indicator": {"operational": "none", "degraded": "minor", "major_outage": "major"}[status],
        "description": "官方 RSS 有进行中事件" if active else "官方 RSS 无进行中事件",
        "updated_at": model.iso(updated) if updated else None,
        "components": [
            {"name": "%s（全球）" % (i["title"][:60]), "status": "degraded", "group": "进行中事件"}
            for i in active
        ][:20],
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