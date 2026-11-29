# -*- coding: utf-8 -*-
"""StatusPage 采集主流程。

一轮采集 = 并发抓取 → 归一化 → 与上轮可信状态合并 → 写观测/账本/历史/快照/订阅。
"""

import argparse
import datetime
import sys
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed

from . import adapters, feeds, http, model
from .config import CATEGORIES, SOURCES
from .store import Store

SITE_NAME = "StatusPage"
SITE_TAGLINE = "各家的 Status Page，一个链接就够了"
SITE_URL = "https://debug-zhang.github.io/statuspage"
SCHEMA = 1
POLL_INTERVAL_MINUTES = 10


def _log(message):
    print(message, flush=True)


def _collect_one(source):
    if source.get("adapter") == "unavailable":
        return None, None
    try:
        fn = adapters.get(source["adapter"])
        return fn(source, http.fetch), None
    except adapters.UnavailableAdapter as exc:
        return None, exc
    except Exception as exc:  # 单源失败不能拖垮整轮
        return None, exc


def collect_all(sources, workers=8):
    results = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(_collect_one, source): source for source in sources}
        for future in as_completed(futures):
            source = futures[future]
            try:
                result, error = future.result()
            except Exception as exc:  # pragma: no cover - 线程池兜底
                result, error = None, exc
            results[source["id"]] = (result, error)
    return results


def _blocked_platform(source, error_message, previous=None):
    previous = previous or {}
    collect_prev = previous.get("collect") or {}
    return {
        "id": source["id"],
        "name": source["name"],
        "category": source["category"],
        "adapter": source["adapter"],
        "official_url": source["official_url"],
        "status": "blocked",
        "indicator": "blocked",
        "description": error_message,
        "updated_at": previous.get("updated_at"),
        "collect": {
            "state": "blocked",
            "last_success_at": collect_prev.get("last_success_at"),
            "error": error_message,
            "latency_ms": None,
        },
        "components": [],
        "regions_note": source.get("regions_note"),
        "active_incidents": [],
    }


def _merge_platform(source, result, error, previous):
    """把本轮结果并进平台对象；失败时沿用上次可信状态并标记 stale。"""
    now = model.iso()
    previous = previous or {}
    collect_prev = previous.get("collect") or {}

    if source.get("adapter") == "unavailable":
        reason = source.get("blocked_reason") or "暂无公开数据源"
        return _blocked_platform(source, reason, previous)

    if result is None:
        message = str(error) if error else "未知错误"
        if previous.get("status") and previous.get("status") != "blocked" and collect_prev.get(
            "last_success_at"
        ):
            merged = dict(previous)
            merged["collect"] = {
                "state": "stale",
                "last_success_at": collect_prev.get("last_success_at"),
                "error": message,
                "latency_ms": None,
            }
            return merged
        return _blocked_platform(source, message, previous)

    return {
        "id": source["id"],
        "name": source["name"],
        "category": source["category"],
        "adapter": source["adapter"],
        "official_url": source["official_url"],
        "status": result["status"],
        "indicator": result.get("indicator") or "none",
        "description": result.get("description") or "",
        "updated_at": result.get("updated_at"),
        "collect": {
            "state": "ok",
            "last_success_at": now,
            "error": None,
            "latency_ms": result.get("latency_ms"),
        },
        "components": result.get("components") or [],
        "regions_note": source.get("regions_note"),
        "active_incidents": result.get("active_incidents") or [],
    }


def run(root, only=None, workers=8, dry_run=False):
    store = Store(root)
    sources = [s for s in SOURCES if not only or s["id"] in only]
    if not sources:
        _log("没有可采集的来源")
        return 1

    state = store.load_state()
    previous = state.get("platforms") or {}
    ledger = store.load_ledger()
    observations = store.load_observations()

    _log("开始采集 %d 个来源（并发 %d）" % (len(sources), workers))
    results = collect_all(sources, workers)

    platforms = []
    incoming_incidents = []
    ok_count = 0
    processed = set(s["id"] for s in sources)
    for source in SOURCES:
        if source["id"] not in processed:
            # --only 调试模式：未参与本轮的来源原样保留，不伪装成采集失败
            kept = previous.get(source["id"])
            platforms.append(
                kept if kept else _blocked_platform(source, "尚未采集")
            )
            continue
        result, error = results.get(source["id"], (None, RuntimeError("未执行")))
        platform = _merge_platform(source, result, error, previous.get(source["id"]))
        platforms.append(platform)
        if platform["collect"]["state"] == "ok":
            ok_count += 1
            _log(
                "  ✔ %-12s %-14s %sms"
                % (source["id"], platform["status"], platform["collect"]["latency_ms"])
            )
        elif platform["collect"]["state"] == "stale":
            _log("  ↺ %-12s 沿用上次可信值（本轮失败：%s）" % (source["id"], platform["collect"]["error"]))
        else:
            _log("  ✘ %-12s %s" % (source["id"], platform["collect"]["error"]))

        if result:
            for incident in result.get("incidents") or []:
                incident = dict(incident)
                incident["platform"] = source["id"]
                incident["platform_name"] = source["name"]
                incoming_incidents.append(incident)

    all_incidents = store.merge_incidents(ledger, incoming_incidents)
    store.save_ledger(ledger)
    store.record_observations(
        observations, [p for p in platforms if p["id"] in processed]
    )

    platform_meta = {s["id"]: {"name": s["name"]} for s in SOURCES}
    history = store.build_history(observations, all_incidents, platform_meta)

    generated_at = model.iso()
    snapshot = {
        "schema": SCHEMA,
        "revision": None,
        "generated_at": generated_at,
        "site": {"name": SITE_NAME, "tagline": SITE_TAGLINE, "url": SITE_URL},
        "platforms": sorted(platforms, key=_platform_sort_key),
        "feed_items": _feed_items(all_incidents),
    }
    revision = store.revision(snapshot)
    snapshot["revision"] = revision

    cards = [_card(p) for p in snapshot["platforms"]]
    summary = _summary(snapshot["platforms"])
    store.write_snapshot(snapshot, revision)
    store.write_json(store.path("history.json"), history)
    store.write_json(store.path("incidents.json"), {
        "schema": SCHEMA,
        "generated_at": generated_at,
        "incidents": all_incidents[:200],
    })
    store.write_sources({
        "schema": SCHEMA,
        "generated_at": generated_at,
        "categories": CATEGORIES,
        "sources": [
            {
                "id": s["id"],
                "name": s["name"],
                "category": s["category"],
                "adapter": s["adapter"],
                "official_url": s["official_url"],
                "regions_note": s.get("regions_note"),
                "has_public_feed": s["adapter"] != "unavailable",
            }
            for s in SOURCES
        ],
    })

    feed_index = feeds.write_all(
        store,
        snapshot,
        all_incidents,
        site_url=SITE_URL,
        site_name=SITE_NAME,
        categories=CATEGORIES,
        revision=revision,
        generated_at=generated_at,
    )

    index = {
        "schema": SCHEMA,
        "revision": revision,
        "generated_at": generated_at,
        "next_expected_at": model.iso(
            model.now_utc() + datetime.timedelta(minutes=POLL_INTERVAL_MINUTES)
        ),
        "snapshot": "snapshots/%s.json" % revision,
        "history": "history.json",
        "incidents": "incidents.json",
        "sources": "sources.json",
        "feeds": {
            "json": "feeds/all.json",
            "rss": "feeds/all.xml",
            "atom": "feeds/all.atom",
            "index": "feeds/index.json",
        },
        "site": {"name": SITE_NAME, "tagline": SITE_TAGLINE, "url": SITE_URL},
        "categories": CATEGORIES,
        "summary": summary,
        "platforms": cards,
        "feed_index": feed_index["feeds"],
    }
    store.write_index(index)

    state = {
        "schema": SCHEMA,
        "generated_at": generated_at,
        "platforms": {p["id"]: p for p in snapshot["platforms"]},
    }
    if not dry_run:
        store.save_state(state)

    _log(
        "完成：%d/%d 采集成功，%d 家异常，%d 家维护，%d 家受阻；revision=%s"
        % (
            ok_count,
            len(sources),
            summary["degraded"] + summary["outage"],
            summary["maintenance"],
            summary["blocked"],
            revision,
        )
    )
    return 0 if ok_count else 1


def _platform_sort_key(platform):
    order = {c["id"]: i for i, c in enumerate(CATEGORIES)}
    return (order.get(platform.get("category"), 99), platform.get("name") or "")


def _card(platform):
    return {
        "id": platform["id"],
        "name": platform["name"],
        "category": platform["category"],
        "official_url": platform["official_url"],
        "status": platform["status"],
        "status_label": model.status_label(platform["status"]),
        "collect_state": platform["collect"]["state"],
        "updated_at": platform["updated_at"],
        "summary_text": model.summarize(platform),
        "regions_note": platform.get("regions_note"),
        "components_total": len(platform.get("components") or []),
        "incidents_active": len(platform.get("active_incidents") or []),
    }


def _summary(platforms):
    summary = {
        "total": len(platforms),
        "operational": 0,
        "degraded": 0,
        "outage": 0,
        "maintenance": 0,
        "blocked": 0,
        "unknown": 0,
    }
    for platform in platforms:
        status = platform["status"]
        if status == "operational":
            summary["operational"] += 1
        elif status in ("degraded", "partial_outage"):
            summary["degraded"] += 1
        elif status == "major_outage":
            summary["outage"] += 1
        elif status == "maintenance":
            summary["maintenance"] += 1
        elif status == "blocked":
            summary["blocked"] += 1
        else:
            summary["unknown"] += 1
    return summary


def _feed_items(snapshot_incidents):
    items = []
    for incident in snapshot_incidents[:100]:
        items.append(
            {
                "id": incident["id"],
                "platform": incident["id"].split(":", 1)[0],
                "platform_name": incident.get("platform_name") or "",
                "title": incident.get("title"),
                "impact": incident.get("impact"),
                "status": incident.get("status"),
                "started_at": incident.get("started_at"),
                "updated_at": incident.get("updated_at"),
                "url": incident.get("url"),
            }
        )
    return items


def main(argv=None):
    parser = argparse.ArgumentParser(description="StatusPage 采集器")
    parser.add_argument("--root", default=".", help="仓库根目录（默认当前目录）")
    parser.add_argument("--only", default="", help="只采集指定来源，逗号分隔")
    parser.add_argument("--workers", type=int, default=8, help="并发抓取数")
    parser.add_argument("--dry-run", action="store_true", help="不写入 state.json")
    args = parser.parse_args(argv)

    only = [s.strip() for s in args.only.split(",") if s.strip()] or None
    try:
        return run(args.root, only=only, workers=args.workers, dry_run=args.dry_run)
    except Exception:
        traceback.print_exc()
        return 2


if __name__ == "__main__":
    sys.exit(main())