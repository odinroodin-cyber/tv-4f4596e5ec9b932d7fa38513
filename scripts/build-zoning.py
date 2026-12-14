#!/usr/bin/env python3
"""Download 臺北市土地使用分區 and write compact static JSON shards.

Source (free, 政府資料開放授權條款-第1版), updated about every 6 months:
  https://data.taipei/dataset/detail?id=a132a433-db7c-4387-8085-83e6a093b17f
  https://data.gov.tw/dataset/145623

The raw CSV is not committed. Re-run this script to refresh data/zoning/.

    python3 scripts/build-zoning.py

Optional: ZONING_CSV=/path/to/file.csv skips the download and still refreshes
the update date from the open-data page.
"""
from __future__ import annotations

import csv
import json
import os
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "zoning"
SHARD_DIR = OUT_DIR / "s"

DATASET_ID = "a132a433-db7c-4387-8085-83e6a093b17f"
GOV_API = "https://data.gov.tw/api/v2/rest/dataset/145623"
PAGE_URL = "https://data.taipei/dataset/detail?id=" + DATASET_ID
FALLBACK_CSV = (
    "https://data.taipei/api/dataset/"
    + DATASET_ID
    + "/resource/bed9a0d3-cb43-438e-825b-93810f8f2b9d/download"
)
UA = (
    "taipei-zoning-build/1.0 "
    "(static GitHub Pages refresh; +https://github.com/odinroodin-cyber/tv-4f4596e5ec9b932d7fa38513)"
)

DISTRICT_ORDER = [
    "中正區",
    "大同區",
    "中山區",
    "松山區",
    "大安區",
    "萬華區",
    "信義區",
    "士林區",
    "北投區",
    "內湖區",
    "南港區",
    "文山區",
]


def fetch(url: str, timeout: int = 180) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def csv_url() -> str:
    try:
        payload = json.loads(fetch(GOV_API, timeout=60).decode("utf-8"))
        dist = payload["result"]["distribution"]
        for item in dist:
            url = item.get("resourceDownloadUrl") or ""
            if url and item.get("resourceFormat", "").upper() == "CSV":
                return url
        for item in dist:
            url = item.get("resourceDownloadUrl") or ""
            if url:
                return url
    except Exception as exc:
        print("data.gov.tw lookup failed, using fallback CSV URL:", exc, file=sys.stderr)
    return FALLBACK_CSV


def updated_stamp(page_html: str) -> str:
    """File update time in the 臺北市資料大平臺 resource table (更新時間 column)."""
    labeled = re.search(
        r'data-th="更新時間"[\s\S]{0,240}?(20\d{2}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})',
        page_html,
    )
    if labeled:
        return labeled.group(1).replace("T", " ")
    near_csv = re.search(
        r"CSV[\s\S]{0,240}?(20\d{2}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})",
        page_html,
    )
    if near_csv:
        return near_csv.group(1).replace("T", " ")
    raise SystemExit("Could not find the CSV update time on the open-data page")


def pad4(value: str) -> str:
    number = int(value)
    if number < 0 or number > 9999:
        raise ValueError(value)
    return f"{number:04d}"


def sub_sort_key(sub: str):
    if sub.isdigit():
        return (0, int(sub), sub)
    return (1, 0, sub)


def main() -> None:
    page_html = fetch(PAGE_URL, timeout=60).decode("utf-8", "replace")
    updated = updated_stamp(page_html)
    csv_path = os.environ.get("ZONING_CSV")
    if csv_path:
        print("using local CSV", csv_path)
        raw_path = Path(csv_path)
    else:
        url = csv_url()
        print("downloading", url)
        raw = fetch(url)
        raw_path = Path(os.environ.get("TMPDIR", "/tmp")) / "taipei-zoning.csv"
        raw_path.write_bytes(raw)
        print("saved", raw_path, "bytes", len(raw))

    # (district, main, sub) -> parcel -> list of zone strings (stable, unique)
    sections: dict[tuple[str, str, str], dict[str, list[str]]] = defaultdict(dict)
    rows = 0
    skipped = 0
    with raw_path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        expected = {"行政區", "大段", "小段", "母號", "子號", "分區說明"}
        missing = expected - set(reader.fieldnames or [])
        if missing:
            raise SystemExit("CSV missing columns: " + ", ".join(sorted(missing)))
        for row in reader:
            rows += 1
            dist = (row.get("行政區") or "").strip()
            main = (row.get("大段") or "").strip()
            sub = (row.get("小段") or "").strip()
            mother = (row.get("母號") or "").strip()
            child = (row.get("子號") or "").strip()
            zone = (row.get("分區說明") or "").strip()
            if not (dist and main and sub and mother and child and zone):
                skipped += 1
                continue
            if not mother.isdigit() or not child.isdigit():
                skipped += 1
                continue
            key = pad4(mother) + "-" + pad4(child)
            bucket = sections[(dist, main, sub)].setdefault(key, [])
            if zone not in bucket:
                bucket.append(zone)

    SHARD_DIR.mkdir(parents=True, exist_ok=True)
    for old in SHARD_DIR.glob("*.json"):
        old.unlink()

    keys = sorted(sections, key=lambda item: (
        DISTRICT_ORDER.index(item[0]) if item[0] in DISTRICT_ORDER else 99,
        item[0],
        item[1],
        sub_sort_key(item[2]),
    ))
    districts: dict[str, dict[str, dict[str, str]]] = {}
    parcel_count = 0
    multi = 0
    for index, key in enumerate(keys, start=1):
        dist, main, sub = key
        parcels = sections[key]
        zones: list[str] = []
        zone_index: dict[str, int] = {}
        packed: dict[str, int | list[int]] = {}
        for parcel in sorted(parcels):
            ids = []
            for zone in parcels[parcel]:
                if zone not in zone_index:
                    zone_index[zone] = len(zones)
                    zones.append(zone)
                ids.append(zone_index[zone])
            packed[parcel] = ids[0] if len(ids) == 1 else ids
            if len(ids) > 1:
                multi += 1
            parcel_count += 1
        name = f"{index:04d}.json"
        payload = {"z": zones, "p": packed}
        (SHARD_DIR / name).write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        districts.setdefault(dist, {}).setdefault(main, {})[sub] = "s/" + name

    index_doc = {
        "updated": updated,
        "count": parcel_count,
        "sourceName": "臺北市土地使用分區",
        "sourceUrl": PAGE_URL,
        "govUrl": "https://data.gov.tw/dataset/145623",
        "officialUrl": "https://zone.udd.gov.taipei/",
        "license": "政府資料開放授權條款-第1版",
        "districts": districts,
    }
    (OUT_DIR / "index.json").write_text(
        json.dumps(index_doc, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    shard_bytes = sum(p.stat().st_size for p in SHARD_DIR.glob("*.json"))
    index_bytes = (OUT_DIR / "index.json").stat().st_size
    print(
        f"rows={rows} skipped={skipped} parcels={parcel_count} "
        f"sections={len(keys)} multi_zone={multi} updated={updated}"
    )
    print(f"index={index_bytes} shards={shard_bytes} files={len(keys)}")


if __name__ == "__main__":
    main()
