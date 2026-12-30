#!/usr/bin/env python3
"""
Portfolio sync script for Crepitus Studio.

Sources:
1. Official Pinterest API v5 (when OAuth credentials & board IDs are configured in env/GitHub Secrets)
2. Official public Pinterest board RSS feeds (fallback when Pinterest API v5 tokens are not configured)
3. Official public Sketchfab Data API v3 (keyless public models endpoint)

Safety guarantees:
- Never logs secrets or tokens.
- Preserves previously synced works if an external service is temporarily unavailable.
- Downloads local fallback thumbnails into assets/portfolio/ so the site stays resilient offline.
- Produces unified data/portfolio.json and data/featured.json.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
ASSETS_PORTFOLIO = ROOT / "assets" / "portfolio"
BOARDS_FILE = DATA_DIR / "boards.json"
PORTFOLIO_FILE = DATA_DIR / "portfolio.json"
FEATURED_FILE = DATA_DIR / "featured.json"
BUNDLE_JS_FILE = DATA_DIR / "portfolio-data.js"
HERO_FILE = DATA_DIR / "hero.json"

USER_AGENT = "CrepitusStudioPortfolioSync/1.0 (+https://bindyshker.github.io/crepitus-studio/)"
TIMEOUT = 20

PROMO_TITLE_RE = re.compile(r"(patreon\.com|boosty\.to)", re.IGNORECASE)

# Keyword heuristics for categorizing public Sketchfab models into our sections
OTHER_KEYWORDS = (
    "furniture",
    "gun",
    "rifle",
    "motorbike",
    "bike",
    "mech",
    "trac",
    "machine",
    "triden",
    "sword",
    "axe",
    "prop",
    "set",
    "weapon",
    "car",
    "tank",
    "vehicle",
    "bomb",
)

ARMOR_KEYWORDS = (
    "armor",
    "armour",
    "helmet",
    "броня",
    "шлем",
    "knight",
    "paladin",
)


def http_get(url: str, headers: dict[str, str] | None = None) -> bytes:
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.read()


def http_post_form(url: str, data: dict[str, str], headers: dict[str, str] | None = None) -> bytes:
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req_headers = {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=encoded, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.read()


def safe_slug(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", text).strip("-").lower()
    return slug[:48] or "item"


def short_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:10]


def clean_pin_title(raw_title: str, board_title: str = "", index: int = 0) -> str:
    """Return the real pin title if present, or empty string when untitled."""
    cleaned = re.sub(r"\s+", " ", (raw_title or "")).strip()
    if not cleaned or PROMO_TITLE_RE.search(cleaned):
        return ""
    return cleaned[:90]


def clean_pin_description(raw_desc: str) -> str:
    text = re.sub(r"<[^>]+>", " ", raw_desc or "")
    text = re.sub(r"\s+", " ", text).strip()
    if not text or PROMO_TITLE_RE.search(text):
        return ""
    return text[:200]


def download_thumbnail(remote_url: str, item_id: str, prefer_high_res: bool = True) -> tuple[str, str]:
    """
    Download thumbnail to assets/portfolio/<id>.<ext> and return (local_rel_path, resolved_remote_url).
    For Pinterest 236x URLs, tries 736x first and falls back to the original URL.
    """
    ASSETS_PORTFOLIO.mkdir(parents=True, exist_ok=True)
    candidates = [remote_url]
    if prefer_high_res and "i.pinimg.com/236x/" in remote_url:
        candidates = [
            remote_url.replace("i.pinimg.com/236x/", "i.pinimg.com/736x/", 1),
            remote_url,
        ]

    for url in candidates:
        ext = ".jpg"
        parsed_path = urllib.parse.urlparse(url).path.lower()
        if parsed_path.endswith(".png"):
            ext = ".png"
        elif parsed_path.endswith(".webp"):
            ext = ".webp"
        elif parsed_path.endswith(".jpeg"):
            ext = ".jpg"

        local_name = f"{safe_slug(item_id)}{ext}"
        local_path = ASSETS_PORTFOLIO / local_name
        rel_path = f"assets/portfolio/{local_name}"

        if local_path.exists() and local_path.stat().st_size > 1024:
            return rel_path, url

        try:
            blob = http_get(url)
            if len(blob) > 1024:
                local_path.write_bytes(blob)
                return rel_path, url
        except Exception:
            continue

    return "", remote_url


def obtain_pinterest_api_token() -> str:
    """
    Obtain an official Pinterest API v5 access token from environment variables.
    Supports either a direct PINTEREST_ACCESS_TOKEN or refreshing via PINTEREST_REFRESH_TOKEN.
    """
    direct = os.environ.get("PINTEREST_ACCESS_TOKEN", "").strip()
    if direct:
        return direct

    refresh = os.environ.get("PINTEREST_REFRESH_TOKEN", "").strip()
    app_id = os.environ.get("PINTEREST_APP_ID", "").strip()
    app_secret = os.environ.get("PINTEREST_APP_SECRET", "").strip()
    if not (refresh and app_id and app_secret):
        return ""

    basic = base64.b64encode(f"{app_id}:{app_secret}".encode("utf-8")).decode("ascii")
    try:
        raw = http_post_form(
            "https://api.pinterest.com/v5/oauth/token",
            {"grant_type": "refresh_token", "refresh_token": refresh},
            headers={"Authorization": f"Basic {basic}"},
        )
        payload = json.loads(raw.decode("utf-8"))
        return str(payload.get("access_token") or "").strip()
    except Exception as exc:
        print(f"[warn] Pinterest OAuth refresh failed: {type(exc).__name__}", file=sys.stderr)
        return ""


def fetch_pinterest_board_api(board_cfg: dict, token: str) -> list[dict]:
    board_id = os.environ.get(board_cfg.get("pinterestBoardIdEnv", ""), "").strip()
    if not (token and board_id):
        return []

    items: list[dict] = []
    bookmark: str | None = None
    headers = {"Authorization": f"Bearer {token}"}

    for _ in range(4):  # up to 4 pages (up to ~100 pins per board)
        params = {"page_size": "25"}
        if bookmark:
            params["bookmark"] = bookmark
        url = f"https://api.pinterest.com/v5/boards/{urllib.parse.quote(board_id)}/pins?{urllib.parse.urlencode(params)}"
        raw = http_get(url, headers=headers)
        data = json.loads(raw.decode("utf-8"))

        for pin in data.get("items", []):
            pin_id = str(pin.get("id") or "").strip()
            media = pin.get("media") or {}
            images = media.get("images") or {}
            img_url = ""
            for key in ("1200x", "600x", "400x300", "150x150"):
                if isinstance(images.get(key), dict) and images[key].get("url"):
                    img_url = images[key]["url"]
                    break
            if not img_url:
                continue

            idx = len(items) + 1
            item_id = f"pin-{board_cfg['key']}-{pin_id or short_hash(img_url)}"
            local_thumb, resolved_remote = download_thumbnail(img_url, item_id)
            pin_url = f"https://www.pinterest.com/pin/{pin_id}/" if pin_id else board_cfg.get("pinterestUrl", "")

            items.append(
                {
                    "id": item_id,
                    "title": clean_pin_title(pin.get("title") or pin.get("description") or "", board_cfg["title"], idx),
                    "category": board_cfg["key"],
                    "board": board_cfg.get("pinterestBoardName") or board_cfg["title"],
                    "description": clean_pin_description(pin.get("description") or ""),
                    "thumbnail": local_thumb or resolved_remote,
                    "remoteThumbnail": resolved_remote,
                    "source": "pinterest",
                    "sourceUrl": pin_url,
                    "sketchfabUid": "",
                    "featured": False,
                }
            )

        bookmark = data.get("bookmark")
        if not bookmark:
            break

    return items


def fetch_pinterest_board_rss(username: str, board_cfg: dict) -> list[dict]:
    slug = (board_cfg.get("pinterestSlug") or "").strip()
    if not (username and slug):
        return []

    rss_url = f"https://www.pinterest.com/{urllib.parse.quote(username)}/{urllib.parse.quote(slug)}.rss"
    raw = http_get(rss_url)
    root = ET.fromstring(raw)

    items: list[dict] = []
    seen_imgs: set[str] = set()

    for node in root.findall("./channel/item"):
        link = (node.findtext("link") or "").strip()
        raw_title = (node.findtext("title") or "").strip()
        raw_desc = (node.findtext("description") or "").strip()
        pub_date = (node.findtext("pubDate") or "").strip()

        img_match = re.search(r'src="([^"]+)"', raw_desc)
        if not img_match:
            continue
        img_url = img_match.group(1).strip()
        if not img_url or img_url in seen_imgs:
            continue
        seen_imgs.add(img_url)

        idx = len(items) + 1
        item_id = f"pin-{board_cfg['key']}-{short_hash(img_url)}"
        local_thumb, resolved_remote = download_thumbnail(img_url, item_id, prefer_high_res=True)

        items.append(
            {
                "id": item_id,
                "title": clean_pin_title(raw_title, board_cfg["title"], idx),
                "category": board_cfg["key"],
                "board": board_cfg.get("pinterestBoardName") or board_cfg["title"],
                "description": clean_pin_description(raw_desc),
                "thumbnail": local_thumb or resolved_remote,
                "remoteThumbnail": resolved_remote,
                "source": "pinterest",
                "sourceUrl": link or board_cfg.get("pinterestUrl", ""),
                "publishedAt": pub_date,
                "sketchfabUid": "",
                "featured": False,
            }
        )

    return items


def classify_sketchfab_model(name: str) -> str:
    lower = name.lower()
    if any(k in lower for k in ARMOR_KEYWORDS):
        return "armor"
    if any(k in lower for k in OTHER_KEYWORDS):
        return "other"
    return "characters"


def fetch_sketchfab_models(username: str, max_items: int = 24) -> list[dict]:
    if not username:
        return []

    url = f"https://api.sketchfab.com/v3/models?user={urllib.parse.quote(username)}"
    raw = http_get(url)
    payload = json.loads(raw.decode("utf-8"))

    items: list[dict] = []
    for model in payload.get("results", [])[:max_items]:
        uid = str(model.get("uid") or "").strip()
        name = str(model.get("name") or "").strip()
        if not (uid and name):
            continue

        thumbs = sorted(
            (model.get("thumbnails") or {}).get("images") or [],
            key=lambda x: x.get("width", 0),
            reverse=True,
        )
        remote_thumb = ""
        for t in thumbs:
            w = t.get("width", 0)
            if 640 <= w <= 1280 and t.get("url"):
                remote_thumb = t["url"]
                break
        if not remote_thumb and thumbs:
            remote_thumb = thumbs[0].get("url", "")
        if not remote_thumb:
            continue

        item_id = f"sf-{uid[:12]}"
        local_thumb, resolved_remote = download_thumbnail(remote_thumb, item_id, prefer_high_res=False)
        anim_count = int(model.get("animationCount") or 0)
        desc_parts = ["3D-модель (Blockbench / Sketchfab)"]
        if anim_count > 0:
            desc_parts.append(f"анимаций: {anim_count}")

        items.append(
            {
                "id": item_id,
                "title": name,
                "category": classify_sketchfab_model(name),
                "board": "Sketchfab",
                "description": " · ".join(desc_parts),
                "thumbnail": local_thumb or resolved_remote,
                "remoteThumbnail": resolved_remote,
                "source": "sketchfab",
                "sourceUrl": f"https://sketchfab.com/3d-models/{uid}",
                "sketchfabUid": uid,
                "animationCount": anim_count,
                "likeCount": int(model.get("likeCount") or 0),
                "featured": False,
            }
        )

    return items


def load_existing_portfolio() -> dict:
    if PORTFOLIO_FILE.exists():
        try:
            return json.loads(PORTFOLIO_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"items": []}


def deduplicate(items: list[dict]) -> list[dict]:
    seen_ids: set[str] = set()
    seen_urls: set[str] = set()
    unique: list[dict] = []
    for item in items:
        key_id = item.get("id", "")
        key_url = item.get("remoteThumbnail") or item.get("thumbnail") or ""
        if key_id in seen_ids or (key_url and key_url in seen_urls):
            continue
        seen_ids.add(key_id)
        if key_url:
            seen_urls.add(key_url)
        unique.append(item)
    return unique


def mark_featured(items: list[dict]) -> list[dict]:
    """Select up to 10 diverse real works as local featured fallback."""
    picked_ids: set[str] = set()

    def pick(filter_fn, limit: int) -> None:
        count = 0
        for it in items:
            if count >= limit:
                break
            if it["id"] in picked_ids:
                continue
            if filter_fn(it):
                it["featured"] = True
                picked_ids.add(it["id"])
                count += 1

    # 6 Pinterest characters + 4 Pinterest armor (up to 10 local reserve works)
    pick(lambda x: x["source"] == "pinterest" and x["category"] == "characters", 6)
    pick(lambda x: x["source"] == "pinterest" and x["category"] == "armor", 4)

    # If fewer than 8 total and other sources exist, fill remaining
    if len(picked_ids) < 8:
        pick(lambda x: True, 10 - len(picked_ids))

    return [it for it in items if it.get("featured")]


def write_js_bundle(portfolio_doc: dict, featured_doc: dict) -> None:
    hero_doc = {"autoplayMs": 6000, "slides": []}
    if HERO_FILE.exists():
        try:
            hero_doc = json.loads(HERO_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    js = (
        "/* Auto-generated by scripts/sync_portfolio.py — offline/file:// fallback bundle */\n"
        f"window.CREPITUS_HERO = {json.dumps(hero_doc, ensure_ascii=False)};\n"
        f"window.CREPITUS_PORTFOLIO = {json.dumps(portfolio_doc, ensure_ascii=False)};\n"
        f"window.CREPITUS_FEATURED = {json.dumps(featured_doc, ensure_ascii=False)};\n"
    )
    BUNDLE_JS_FILE.write_text(js, encoding="utf-8")


def main() -> int:
    if "--bundle-only" in sys.argv:
        p_doc = load_existing_portfolio()
        f_doc = json.loads(FEATURED_FILE.read_text(encoding="utf-8")) if FEATURED_FILE.exists() else {"items": []}
        write_js_bundle(p_doc, f_doc)
        print(f"Rebuilt {BUNDLE_JS_FILE.relative_to(ROOT)} from cached JSON.")
        return 0

    boards_cfg = json.loads(BOARDS_FILE.read_text(encoding="utf-8"))
    existing = load_existing_portfolio()
    existing_items = existing.get("items", [])

    username = boards_cfg.get("pinterestUsername", "")
    sf_username = boards_cfg.get("sketchfabUsername", "")
    pinterest_token = obtain_pinterest_api_token()

    synced_items: list[dict] = []
    sync_report: dict[str, str] = {}

    for board in boards_cfg.get("boards", []):
        b_key = board["key"]
        fetched: list[dict] = []
        method = "none"

        if pinterest_token and os.environ.get(board.get("pinterestBoardIdEnv", ""), "").strip():
            try:
                fetched = fetch_pinterest_board_api(board, pinterest_token)
                method = "pinterest_api_v5"
            except Exception as exc:
                print(f"[warn] Pinterest API v5 failed for {b_key}: {type(exc).__name__}", file=sys.stderr)

        if not fetched and board.get("pinterestSlug"):
            try:
                fetched = fetch_pinterest_board_rss(username, board)
                method = "pinterest_rss"
            except Exception as exc:
                print(f"[warn] Pinterest RSS failed for {b_key}: {type(exc).__name__}", file=sys.stderr)

        if fetched:
            synced_items.extend(fetched)
            sync_report[f"pinterest:{b_key}"] = f"ok ({method}, {len(fetched)} items)"
        else:
            # Keep previous Pinterest items for this board so errors never blank the portfolio
            prev_board = [
                it for it in existing_items if it.get("source") == "pinterest" and it.get("category") == b_key
            ]
            synced_items.extend(prev_board)
            sync_report[f"pinterest:{b_key}"] = (
                "not_configured" if not board.get("pinterestSlug") else f"preserved ({len(prev_board)} cached)"
            )

    # Fetch Sketchfab public models only when explicitly enabled in data/boards.json
    if boards_cfg.get("sketchfabSyncEnabled", False):
        try:
            sf_items = fetch_sketchfab_models(sf_username, max_items=24)
            if sf_items:
                synced_items.extend(sf_items)
                sync_report["sketchfab"] = f"ok (api_v3, {len(sf_items)} items)"
            else:
                prev_sf = [it for it in existing_items if it.get("source") == "sketchfab"]
                synced_items.extend(prev_sf)
                sync_report["sketchfab"] = f"preserved ({len(prev_sf)} cached)"
        except Exception as exc:
            print(f"[warn] Sketchfab API v3 failed: {type(exc).__name__}", file=sys.stderr)
            prev_sf = [it for it in existing_items if it.get("source") == "sketchfab"]
            synced_items.extend(prev_sf)
            sync_report["sketchfab"] = f"error_preserved ({len(prev_sf)} cached)"
    else:
        sync_report["sketchfab"] = "disabled (link-only mode)"

    final_items = deduplicate(synced_items)
    if not final_items and existing_items:
        print("[warn] No new items retrieved; keeping existing portfolio.json untouched.", file=sys.stderr)
        return 0

    featured_items = mark_featured(final_items)

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    portfolio_doc = {
        "updatedAt": now_iso,
        "syncReport": sync_report,
        "boards": boards_cfg.get("boards", []),
        "items": final_items,
    }
    featured_doc = {
        "updatedAt": now_iso,
        "items": featured_items,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PORTFOLIO_FILE.write_text(json.dumps(portfolio_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    FEATURED_FILE.write_text(json.dumps(featured_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_js_bundle(portfolio_doc, featured_doc)

    print(f"Synced {len(final_items)} portfolio items ({len(featured_items)} featured).")
    for k, v in sync_report.items():
        print(f"  - {k}: {v}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
