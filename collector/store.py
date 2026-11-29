# -*- coding: utf-8 -*-
"""数据落盘：版本化快照、观测记录、日统计、事件账本。

设计原则（沿用 StatusGrid 的思路）：
- index.json 是唯一的小入口，60 秒轮询只读它；
- 完整数据放在带 revision 的快照里，避免读到不同轮次拼接的数据；
- 观测与事件账本分开存，历史没覆盖到的日期保留为"未知"。
"""

import datetime
import json
import os

from . import model

TZ_OFFSET = datetime.timedelta(hours=8)  # 看板以 UTC+8 切日
OBSERVATION_KEEP_DAYS = 90
INCIDENT_KEEP_DAYS = 120
HISTORY_DAYS = 30
SNAPSHOT_KEEP = 48


def local_date(dt=None):
    dt = dt or model.now_utc()
    return (dt.astimezone(model.UTC) + TZ_OFFSET).date()


def date_str(dt=None):
    return local_date(dt).isoformat()


def last_dates(count=HISTORY_DAYS):
    today = local_date()
    return [(today - datetime.timedelta(days=i)).isoformat() for i in range(count - 1, -1, -1)]


class Store(object):
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.data = os.path.join(self.root, "data")
        self.snapshots = os.path.join(self.data, "snapshots")
        self.feeds = os.path.join(self.data, "feeds")
        for path in (self.data, self.snapshots, self.feeds):
            os.makedirs(path, exist_ok=True)

    # ---------- 基础 IO ----------
    def path(self, *parts):
        return os.path.join(self.data, *parts)

    @staticmethod
    def read_json(path, default):
        try:
            with open(path, "r", encoding="utf-8") as handle:
                return json.load(handle)
        except (IOError, OSError, ValueError):
            return default

    @staticmethod
    def write_json(path, payload):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(tmp, path)

    @staticmethod
    def write_text(path, text):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(tmp, path)

    # ---------- 状态 ----------
    def load_state(self):
        return self.read_json(self.path("state.json"), {"schema": 1, "platforms": {}})

    def save_state(self, state):
        self.write_json(self.path("state.json"), state)

    # ---------- 账本 ----------
    def load_ledger(self):
        return self.read_json(
            self.path("ledger.json"), {"schema": 1, "entries": {}, "updated_at": None}
        )

    def save_ledger(self, ledger):
        self.write_json(self.path("ledger.json"), ledger)

    # ---------- 观测 ----------
    def load_observations(self):
        return self.read_json(
            self.path("observations.json"), {"schema": 1, "days": {}, "updated_at": None}
        )

    def record_observations(self, observations, platforms, at=None):
        at = at or model.now_utc()
        day = date_str(at)
        bucket = observations.setdefault("days", {}).setdefault(day, {})
        for platform in platforms:
            entry = bucket.setdefault(
                platform["id"], {"samples": 0, "counts": {}, "first_at": None, "last_at": None}
            )
            entry["samples"] += 1
            status = platform.get("status") or "unknown"
            entry["counts"][status] = entry["counts"].get(status, 0) + 1
            entry["last_at"] = model.iso(at)
            if not entry["first_at"]:
                entry["first_at"] = model.iso(at)
        observations["updated_at"] = model.iso(at)
        observations["days"] = self._prune_days(observations["days"], OBSERVATION_KEEP_DAYS)
        self.write_json(self.path("observations.json"), observations)

    @staticmethod
    def _prune_days(days, keep):
        if len(days) <= keep:
            return days
        keep_keys = sorted(days.keys())[-keep:]
        return {key: days[key] for key in keep_keys}

    # ---------- 事件账本 ----------
    def merge_incidents(self, ledger, incoming, at=None):
        """把本轮采集到的事件并入账本，返回去重后的完整事件列表。"""
        at = at or model.now_utc()
        now = model.iso(at)
        entries = ledger.setdefault("entries", {})
        store = {}
        for incident in incoming:
            key = incident["id"]
            fingerprint = model.fingerprint(
                incident.get("title"),
                incident.get("status"),
                incident.get("impact"),
                incident.get("resolved_at"),
                len(incident.get("updates") or []),
            )
            existing = entries.get(key)
            if existing:
                merged = dict(existing.get("snapshot") or {})
                merged.update(incident)
                merged["updates"] = _merge_updates(
                    existing.get("snapshot", {}).get("updates"), incident.get("updates")
                )
                if existing.get("fingerprint") != fingerprint:
                    existing["last_seen"] = now
                    existing["fingerprint"] = fingerprint
            else:
                merged = incident
                entries[key] = {
                    "first_seen": now,
                    "last_seen": now,
                    "fingerprint": fingerprint,
                }
            entries[key]["snapshot"] = merged
            entries[key]["platform"] = incident["id"].split(":", 1)[0]
            store[key] = merged

        # 保留账本里最近出现、但本轮没抓到的历史事件（仍要能查询）
        for key, entry in entries.items():
            if key in store:
                continue
            snapshot = entry.get("snapshot")
            if not snapshot:
                continue
            started = model.parse_iso(snapshot.get("started_at"))
            if started and (at - started).days > INCIDENT_KEEP_DAYS:
                continue
            store[key] = snapshot

        ledger["entries"] = {
            key: entry for key, entry in entries.items() if _keep_entry(entry, at)
        }
        ledger["updated_at"] = now
        return sorted(store.values(), key=_incident_sort_key, reverse=True)

    # ---------- 历史 ----------
    def build_history(self, observations, incidents, platform_meta=None, days=None):
        days = days or last_dates(HISTORY_DAYS)
        days_set = set(days)
        incident_days = {}
        for incident in incidents:
            started = model.parse_iso(incident.get("started_at"))
            if not started:
                continue
            day = date_str(started)
            if day in days_set:
                bucket = incident_days.setdefault(day, {})
                platform_key = incident["id"].split(":", 1)[0]
                bucket[platform_key] = bucket.get(platform_key, 0) + 1

        meta = platform_meta or {}
        platforms = _by_platform(observations, days, meta.keys())
        for platform_id in meta.keys():
            platforms.setdefault(platform_id, {"days": {}})
            platforms[platform_id]["name"] = meta[platform_id].get("name", platform_id)
            for day in days:
                platforms[platform_id]["days"].setdefault(
                    day, {"worst": "unknown", "samples": 0, "coverage": "none", "incidents": 0}
                )
        for day, per_platform in incident_days.items():
            for platform_id, count in per_platform.items():
                if platform_id in platforms:
                    platforms[platform_id]["days"][day]["incidents"] = count

        return {
            "schema": 1,
            "generated_at": model.iso(),
            "days": days,
            "platforms": platforms,
        }

    # ---------- 快照 ----------
    def revision(self, payload):
        stamp = datetime.datetime.strptime(payload["generated_at"], "%Y-%m-%dT%H:%M:%SZ")
        token = model.fingerprint(
            payload["generated_at"],
            json.dumps(payload.get("summary"), sort_keys=True),
            ",".join(p["id"] + p["status"] for p in payload.get("platforms", [])),
        )
        return stamp.strftime("%Y%m%dT%H%M%SZ") + "-" + token

    def write_snapshot(self, payload, revision):
        self.write_json(self.path("snapshots", revision + ".json"), payload)
        self._prune_snapshots()

    def _prune_snapshots(self):
        try:
            files = [
                os.path.join(self.snapshots, name)
                for name in os.listdir(self.snapshots)
                if name.endswith(".json") and not name.endswith(".tmp")
            ]
        except OSError:
            return
        if len(files) <= SNAPSHOT_KEEP:
            return
        files.sort(key=lambda p: os.path.getmtime(p))
        for path in files[:-SNAPSHOT_KEEP]:
            try:
                os.remove(path)
            except OSError:
                pass

    def write_index(self, index):
        self.write_json(self.path("index.json"), index)

    # ---------- 来源清单 ----------
    def write_sources(self, sources):
        self.write_json(self.path("sources.json"), sources)


def _merge_updates(old, new):
    merged = {}
    for update in (old or []) + (new or []):
        if not isinstance(update, dict):
            continue
        key = (update.get("at") or "", (update.get("body") or "")[:80])
        merged[key] = update
    return sorted(merged.values(), key=lambda u: u.get("at") or "")


def _incident_sort_key(incident):
    started = model.parse_iso(incident.get("started_at"))
    future = bool(started and started > model.now_utc())
    return (0 if future else 1, incident.get("updated_at") or incident.get("started_at") or "")


def _keep_entry(entry, at):
    started = model.parse_iso((entry.get("snapshot") or {}).get("started_at"))
    if not started:
        return True
    return (at - started).days <= INCIDENT_KEEP_DAYS


def _by_platform(observations, days, platform_ids=None):
    """把按天的观测转成按平台的 30 天窗口统计。"""
    result = {}
    buckets = observations.get("days") or {}
    ids = set(platform_ids or [])
    for day in days:
        ids.update((buckets.get(day) or {}).keys())
    for platform_id in sorted(ids):
        per_day = {}
        for day in days:
            entry = (buckets.get(day) or {}).get(platform_id)
            if not entry or not entry.get("samples"):
                per_day[day] = {"worst": "unknown", "samples": 0, "coverage": "none", "incidents": 0}
                continue
            counts = entry.get("counts") or {}
            statuses = [s for s in counts.keys() if s != "unknown"]
            worst = model.worst(*statuses) if statuses else "unknown"
            per_day[day] = {
                "worst": worst,
                "samples": entry.get("samples", 0),
                "coverage": "full" if entry.get("samples", 0) >= 24 else "partial",
                "incidents": 0,
            }
        result[platform_id] = {"days": per_day}
    return result