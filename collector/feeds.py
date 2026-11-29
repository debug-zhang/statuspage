# -*- coding: utf-8 -*-
"""JSON / RSS / Atom 订阅输出。"""

import datetime
from xml.sax.saxutils import escape

from . import model

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

FEED_WINDOW_DAYS = 30
FEED_LIMIT = 100


def _rfc822(value):
    dt = model.parse_iso(value) or model.now_utc()
    return "%s, %02d %s %04d %02d:%02d:%02d +0000" % (
        ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][dt.weekday()],
        dt.day,
        MONTHS[dt.month - 1],
        dt.year,
        dt.hour,
        dt.minute,
        dt.second,
    )


def _items(incidents, platform_names, days=FEED_WINDOW_DAYS, limit=FEED_LIMIT):
    cutoff = model.now_utc() - datetime.timedelta(days=days)
    result = []
    now = model.now_utc()
    for incident in incidents:
        if incident.get("status") == "scheduled":
            started = model.parse_iso(incident.get("started_at"))
            if started and started > now:
                continue
        updated = model.parse_iso(incident.get("updated_at") or incident.get("started_at"))
        if updated and updated < cutoff:
            continue
        body = ""
        updates = incident.get("updates") or []
        if updates:
            body = updates[-1].get("body") or ""
        result.append(
            {
                "id": incident.get("id"),
                "platform": incident["id"].split(":", 1)[0],
                "platform_name": platform_names.get(incident["id"].split(":", 1)[0], ""),
                "title": incident.get("title") or "",
                "impact": incident.get("impact") or "minor",
                "status": incident.get("status") or "investigating",
                "started_at": incident.get("started_at"),
                "updated_at": incident.get("updated_at"),
                "url": incident.get("url") or "",
                "summary": body[:500] or (incident.get("title") or "")[:500],
            }
        )
    result.sort(key=lambda i: i.get("updated_at") or "", reverse=True)
    return result[:limit]


def _write(store, name, text):
    store.write_text(store.path("feeds", name), text)


def write_all(store, snapshot, incidents, site_url, site_name="StatusPage", categories=None,
              revision=None, generated_at=None):
    platform_names = {p["id"]: p["name"] for p in snapshot.get("platforms", [])}
    categories = categories or []
    category_names = {c["id"]: c["name"] for c in categories}
    platform_categories = {p["id"]: p.get("category") for p in snapshot.get("platforms", [])}
    generated_at = generated_at or model.iso()
    revision = revision or ""

    all_items = _items(incidents, platform_names)

    groups = {"all": ("全部平台", all_items)}
    for category in categories:
        cid = category["id"]
        filtered = [
            item for item in all_items if platform_categories.get(item["platform"]) == cid
        ]
        groups["category-" + cid] = (category["name"], filtered)

    for slug, (title, items) in groups.items():
        _write(
            store,
            slug + ".json",
            _json_dump(
                {
                    "schema": 1,
                    "generated_at": generated_at,
                    "revision": revision,
                    "site": site_name,
                    "scope": title,
                    "items": items,
                }
            ),
        )
        _write(store, slug + ".xml", _rss(title, items, site_url, site_name))
        _write(store, slug + ".atom", _atom(title, items, site_url, site_name, generated_at))

    feed_index = {
        "schema": 1,
        "generated_at": generated_at,
        "revision": revision,
        "feeds": [
            {
                "scope": title,
                "slug": slug,
                "json": "feeds/%s.json" % slug,
                "rss": "feeds/%s.xml" % slug,
                "atom": "feeds/%s.atom" % slug,
            }
            for slug, (title, _items_) in groups.items()
        ],
    }
    store.write_json(store.path("feeds", "index.json"), feed_index)
    return feed_index


def _json_dump(payload):
    import json

    return json.dumps(payload, ensure_ascii=False, indent=2) + "\n"


def _rss(title, items, site_url, site_name):
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0">',
        "  <channel>",
        "    <title>%s · %s</title>" % (escape(site_name), escape(title)),
        "    <link>%s</link>" % escape(site_url),
        "    <description>%s</description>" % escape("各厂商官方 Status Page 事件聚合"),
        "    <language>zh-cn</language>",
        "    <lastBuildDate>%s</lastBuildDate>" % _rfc822(model.iso()),
    ]
    for item in items:
        lines.append("    <item>")
        lines.append("      <title>%s</title>" % escape(item["title"]))
        lines.append("      <link>%s</link>" % escape(item["url"] or site_url))
        lines.append(
            '      <guid isPermaLink="false">%s</guid>' % escape(str(item["id"]))
        )
        lines.append("      <pubDate>%s</pubDate>" % _rfc822(item.get("started_at")))
        lines.append(
            "      <category>%s</category>" % escape(item.get("platform_name") or "")
        )
        lines.append(
            "      <description>%s</description>"
            % escape("[%s] %s · %s" % (item.get("platform_name", ""), item["status"], item["summary"]))
        )
        lines.append("    </item>")
    lines.extend(["  </channel>", "</rss>", ""])
    return "\n".join(lines)


def _atom(title, items, site_url, site_name, generated_at):
    updated = items[0]["updated_at"] if items else generated_at
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom">',
        "  <title>%s · %s</title>" % (escape(site_name), escape(title)),
        "  <id>%s</id>" % escape(site_url + "/" + title),
        "  <updated>%s</updated>" % (updated or generated_at),
        '  <link rel="alternate" href="%s"/>' % escape(site_url),
        "  <author><name>%s</name></author>" % escape(site_name),
    ]
    for item in items:
        lines.extend(
            [
                "  <entry>",
                "    <title>%s</title>" % escape(item["title"]),
                "    <id>%s</id>" % escape(str(item["id"])),
                "    <updated>%s</updated>" % (item.get("updated_at") or generated_at),
                '    <link rel="alternate" href="%s"/>'
                % escape(item["url"] or site_url),
                "    <category term=\"%s\"/>" % escape(item.get("platform_name") or ""),
                "    <summary>%s</summary>"
                % escape("[%s] %s · %s" % (item.get("platform_name", ""), item["status"], item["summary"])),
                "  </entry>",
            ]
        )
    lines.extend(["</feed>", ""])
    return "\n".join(lines)