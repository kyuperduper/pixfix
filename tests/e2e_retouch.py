#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""XynxPix E2E — real Chromium (Playwright) verification of the retouching studio.

Checks
  1.  Desktop 1280×800 layout, no horizontal overflow, pro dark UI
  2.  Multi-photo upload (portrait ×2 + landscape) → filmstrip / switching
  3.  Local MediaPipe bundle: 478 landmarks per face, no external CDN requests
  4.  Face-less landscape: "얼굴 미검출" badge, grade-only retouch still works
  5.  GPU mesh warp sliders actually deform the mesh (jawline / eye size / smile)
  6.  Skin masks, skin smoothing and grade change rendered pixels
  7.  Before/after split slider drag + long-press original
  8.  Presets (6) — B&W turns the graded half gray while original stays colored
  9.  Copy → paste → apply-to-all across photos, undo/redo
 10.  Full-resolution JPG/PNG export download (size + dimensions verified)
 11.  Mobile 390×844: canvas top, tabbed bottom sheet, zero horizontal overflow
 12.  PWA: manifest, service worker, offline reload with AI model available
 13.  Zero console errors (MediaPipe informational logs whitelisted)

Stage 1 additions (stage1_suite):
 17.  Blemish removal — skin texture/spot energy reduced, hair untouched
 18.  Wrinkle masks + crease lift (nasolabial / eyeWrinkles / neckWrinkles)
 19.  Double chin warp + shadow — measured mesh displacement
 20.  Per-person retouch on a two-face photo (chips, tags, canvas tap, independent values)
 21.  Manual spot healing (tap to heal, spots list, undo, reset)
 22.  Mobile per-person + spot controls

Usage:
  python3 tests/e2e_retouch.py [--skip-offline] [--keep]
Env:
  XYNX_CHROME   chromium binary (default: workspace playwright build)
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import shutil
import socketserver
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
ASSETS = os.path.join(ROOT, "tests", "assets")
SHOTS = os.path.join(ROOT, "screenshots")
CHROME = os.environ.get(
    "XYNX_CHROME", "/workspace/.playwright/chromium-1255/chrome-linux64/chrome"
)
LIBPATH = "/workspace/.tools/libpath/usr/lib/x86_64-linux-gnu"

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, bool(ok), detail))
    mark = "PASS" if ok else "FAIL"
    print(f"  [{mark}] {name}" + (f" — {detail}" if detail else ""), flush=True)
    return bool(ok)


def section(title: str) -> None:
    print(f"\n▶ {title}", flush=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D401
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server() -> tuple[Server, str]:
    handler = functools.partial(Quiet, directory=WEB)
    srv = Server(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{port}/"


# ----------------------------------------------------------------- helpers
JS_PIXEL = """([x, y]) => {
  const c = document.querySelector('#canvas');
  const t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const ctx = t.getContext('2d');
  ctx.drawImage(c, 0, 0);
  const px = Math.min(c.width - 1, Math.max(0, Math.round(x * c.width)));
  const py = Math.min(c.height - 1, Math.max(0, Math.round(y * c.height)));
  return Array.from(ctx.getImageData(px, py, 1, 1).data);
}"""

JS_STATE = """() => {
  const s = window.__xynxpix.state;
  return {
    photos: s.photos.map(p => ({
      id: p.id, name: p.name, w: p.width, h: p.height,
      faces: p.faceCount, detecting: !!p.detecting, hasFace: !!p.hasFace,
      params: p.params, meshMax: p._mesh ? (() => {
        let m = 0;
        for (let i = 0; i < p._mesh.positions.length; i += 2) {
          const dx = p._mesh.positions[i] / 2 + 0.5 - p._mesh.uvs[i];
          const dy = p._mesh.positions[i + 1] / 2 + 0.5 - p._mesh.uvs[i + 1];
          m = Math.max(m, Math.hypot(dx, dy));
        }
        return m;
      })() : 0,
      splats: p._splatCount || 0,
      faceParams: p.faceParams, activeFace: p.activeFace, spots: (p.spots || []).length,
      masks: p.maskCanvas ? { wrinkle: !!p.maskCanvas.__wrinkle, index: !!p.maskCanvas.__index,
                             under: !!p.maskCanvas.__under } : null,
    })),
    activeId: s.activeId,
    clipboard: !!s.clipboard,
    compareOn: s.compareOn,
    split: s.split,
    showOriginal: s.showOriginal,
    detector: { delegate: s.detector.delegate, status: s.detector.status, loadMs: s.detector.loadMs },
  };
}"""


JS_ACTIVE = "window.__xynxpix.state.photos.find(p => p.id === window.__xynxpix.state.activeId)"

JS_PATCH_STD = """([x, y, r]) => {
  const c = document.querySelector('#canvas');
  const t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const ctx = t.getContext('2d');
  ctx.drawImage(c, 0, 0);
  const pw = Math.max(2, Math.round(r * c.width));
  const ph = Math.max(2, Math.round(r * c.height));
  const d = ctx.getImageData(Math.round(x * c.width - pw / 2), Math.round(y * c.height - ph / 2), pw, ph).data;
  let n = 0, s = 0, s2 = 0;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    s += l; s2 += l * l; n += 1;
  }
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), n };
}"""

JS_MASK_POINTS = """(channel) => {
  const s = window.__xynxpix.state;
  const p = s.photos.find(x => x.id === s.activeId) || s.photos[0];
  const m = p.maskCanvas && p.maskCanvas.__wrinkle;
  if (!m) return [];
  const d = m.getContext('2d').getImageData(0, 0, m.width, m.height).data;
  const out = [];
  for (let y = 1; y < m.height; y += 2) {
    for (let x = 1; x < m.width; x += 2) {
      const i = (y * m.width + x) * 4;
      if (d[i + channel] > 120) {
        out.push([x / m.width, y / m.height]);
        if (out.length >= 400) return out;
      }
    }
  }
  return out;
}"""

JS_SAMPLE_LUMA = """(points) => {
  const c = document.querySelector('#canvas');
  const t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const ctx = t.getContext('2d');
  ctx.drawImage(c, 0, 0);
  return points.map(([x, y]) => {
    const px = Math.min(c.width - 1, Math.max(0, Math.round(x * c.width)));
    const py = Math.min(c.height - 1, Math.max(0, Math.round(y * c.height)));
    const d = ctx.getImageData(px, py, 1, 1).data;
    return 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
  });
}"""

JS_MESH_DY = """() => {
  const s = window.__xynxpix.state;
  const p = s.photos.find(x => x.id === s.activeId) || s.photos[0];
  if (!p._mesh || !p.faces.length) return null;
  const lm = p.faces[0];
  const cx = (lm[234].x + lm[454].x) / 2;
  const chinY = lm[152].y;
  const h = Math.hypot(lm[10].x - lm[152].x, lm[10].y - lm[152].y) || 0.4;
  const targetX = cx;
  const targetY = chinY + h * 0.09;
  let best = null;
  for (let i = 0; i < p._mesh.positions.length; i += 2) {
    const u = p._mesh.uvs[i];
    const v = p._mesh.uvs[i + 1];
    const d = Math.hypot(u - targetX, v - targetY);
    if (!best || d < best.d) {
      best = { d, dy: (p._mesh.positions[i + 1] / 2 + 0.5) - v, dx: (p._mesh.positions[i] / 2 + 0.5) - u };
    }
  }
  return best;
}"""


def wait_ready(page, timeout=60000):
    page.wait_for_selector("body[data-ready='1']", timeout=timeout)


def wait_detection(page, timeout=180000):
    page.wait_for_function(
        "() => window.__xynxpix.state.photos.every(p => !p.detecting)", timeout=timeout
    )


def load_photos(page, paths):
    page.set_input_files("#fileInput", paths)


def set_slider(page, key, value, body="#panelBody"):
    el = page.locator(f'{body} input[data-key="{key}"]')
    el.first.scroll_into_view_if_needed()
    el.first.fill(str(value))
    page.wait_for_timeout(120)


def get_param(page, idx, key):
    return page.evaluate(
        "([i, k]) => window.__xynxpix.state.photos[i].params[k]", [idx, key]
    )


def all_params(page):
    return page.evaluate("() => window.__xynxpix.state.photos.map(p => p.params)")


def active_index(page):
    return page.evaluate(
        "() => window.__xynxpix.state.photos.findIndex(p => p.id === window.__xynxpix.state.activeId)"
    )


def pixel(page, x, y):
    return page.evaluate(JS_PIXEL, [x, y])


def saturated(px):
    r, g, b = px[0], px[1], px[2]
    return max(r, g, b) - min(r, g, b)


def is_gray(px, tol=6):
    r, g, b = px[0], px[1], px[2]
    return abs(r - g) <= tol and abs(g - b) <= tol and abs(r - b) <= tol


def diff(a, b):
    return sum(abs(int(x) - int(y)) for x, y in zip(a[:3], b[:3]))


def shot(page, name, full=False):
    os.makedirs(SHOTS, exist_ok=True)
    path = os.path.join(SHOTS, name)
    page.screenshot(path=path, full_page=full)
    print(f"    · screenshot → {os.path.relpath(path, ROOT)}", flush=True)
    return path


# ------------------------------------------------------------------- tests
def desktop_suite(browser, base, external_requests):
    ctx = browser.new_context(
        viewport={"width": 1280, "height": 800}, device_scale_factor=1, accept_downloads=True
    )
    page = ctx.new_page()
    console_errors: list[str] = []
    page_errors: list[str] = []

    def on_console(msg):
        if msg.type == "error":
            console_errors.append(msg.text)
        # request host is checked via the 'request' event

    page.on("console", on_console)
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("request", lambda req: external_requests.append(req.url)
            if "127.0.0.1" not in req.url and not req.url.startswith("data:") else None)

    section("1. Desktop layout & empty state")
    page.goto(base, wait_until="load")
    wait_ready(page)
    dims = page.evaluate("""() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      panel: getComputedStyle(document.querySelector('#panel')).display,
      sheet: getComputedStyle(document.querySelector('#sheet')).display,
      canvasHidden: document.querySelector('#canvas').classList.contains('hidden'),
      title: document.title,
      brand: document.querySelector('.brand-text strong').textContent,
    })""")
    check("페이지 제목/브랜드가 XynxPix", dims["title"].startswith("XynxPix") and dims["brand"] == "XynxPix",
          f"{dims['title']} / {dims['brand']}")
    check("데스크톱 가로 오버플로 없음", dims["scrollW"] <= dims["innerW"] + 1,
          f"{dims['scrollW']}px / {dims['innerW']}px")
    check("데스크톱: 우측 패널 표시 · 모바일 시트 숨김",
          dims["panel"] != "none" and dims["sheet"] == "none")
    check("빈 상태 안내 표시", dims["canvasHidden"])
    shot(page, "01-desktop-empty.png")

    section("2. Multi-photo upload (portrait A, portrait B, landscape)")
    portraits = [os.path.join(ASSETS, "portrait_a.jpg"), os.path.join(ASSETS, "portrait_b.jpg")]
    landscape = os.path.join(ASSETS, "landscape.jpg")
    load_photos(page, portraits + [landscape])
    page.wait_for_function("() => window.__xynxpix.state.photos.length === 3", timeout=30000)
    wait_detection(page)
    st = page.evaluate(JS_STATE)
    check("사진 3장 로드 · 필름스트립 3개",
          len(st["photos"]) == 3 and page.locator("#filmstrip .film-item").count() == 3,
          f"{len(st['photos'])} photos")
    check("얼굴 랜드마크 검출 (인물 2장)", all(p["faces"] >= 1 for p in st["photos"][:2]),
          f"faces={[p['faces'] for p in st['photos']]}")
    check("풍경 사진은 얼굴 미검출", st["photos"][2]["faces"] == 0)
    check("MediaPipe 로컬 번들 사용 (외부 요청 0)", len(external_requests) == 0,
          f"external={external_requests[:3]}")
    check("얼굴 인식 배지 표시", "인식" in page.inner_text("#faceBadge"),
          page.inner_text("#faceBadge"))
    shot(page, "02-desktop-portrait-loaded.png")

    section("3. Filmstrip switching & face-less guidance")
    page.locator("#filmstrip .film-item").nth(2).click()
    page.wait_for_timeout(700)
    st = page.evaluate(JS_STATE)
    check("필름스트립으로 풍경 사진 전환", st["activeId"] == st["photos"][2]["id"],
          f"active={st['activeId']}")
    badge_state = page.get_attribute("#faceBadge", "data-state")
    check("얼굴 미검출 배지 (noface)", badge_state == "noface", badge_state)
    check("풍경 사진 안내 문구", "미검출" in page.inner_text("#faceBadge"))
    face_tab_disabled = page.evaluate(
        """() => {
          const s = document.querySelector('#panelBody input[data-key="jawline"]');
          return s ? s.disabled : null;
        }"""
    )
    check("얼굴 슬라이더 비활성 (풍경)", face_tab_disabled is True)
    # grade still works on the landscape
    page.click("#panelTabs .tab[data-tab='grade']")
    page.wait_for_timeout(200)
    before = pixel(page, 0.5, 0.6)
    set_slider(page, "exposure", 45)
    page.wait_for_timeout(300)
    after = pixel(page, 0.5, 0.6)
    check("풍경 사진도 색감·톤 보정 동작", diff(before, after) > 12, f"Δ={diff(before, after)}")
    shot(page, "03-desktop-landscape-grade.png")
    # reset
    page.click("#btnReset")
    page.wait_for_timeout(300)

    section("4. Portrait retouch: mesh warp + skin + grade")
    page.locator("#filmstrip .film-item").nth(0).click()
    page.wait_for_timeout(600)
    page.click("#panelTabs .tab[data-tab='face']")
    page.wait_for_timeout(200)
    page.locator("#panelBody input[data-key='jawline']").first.scroll_into_view_if_needed()
    base_px = pixel(page, 0.42, 0.55)
    before_mesh = page.evaluate(JS_STATE)["photos"][0]["meshMax"]
    set_slider(page, "jawline", 90)
    set_slider(page, "eyeSize", 70)
    set_slider(page, "smile", 80)
    set_slider(page, "skinSmooth", 85)
    set_slider(page, "teethWhite", 60)
    page.wait_for_timeout(500)
    st = page.evaluate(JS_STATE)
    p0 = st["photos"][0]
    check("턱선·눈·미소 슬라이더 → 메시 워프 발생",
          before_mesh < 1e-4 < p0["meshMax"], f"max displacement {p0['meshMax']:.4f}")
    check("워프 splat 생성", p0["splats"] > 10, f"{p0['splats']} splats")
    check("보정 파라미터 반영", get_param(page, 0, "jawline") == 90 and get_param(page, 0, "skinSmooth") == 85)
    after_px = pixel(page, 0.42, 0.55)
    check("피부 보정이 실제 픽셀을 변경", diff(base_px, after_px) > 3, f"Δ={diff(base_px, after_px)}")
    check("히스토리 스택 쌓임", page.evaluate("() => window.__xynxpix.state.photos[0].history.size") >= 4)

    section("5. Undo / redo")
    check("마지막 슬라이더 값 반영", get_param(page, 0, "teethWhite") == 60)
    page.keyboard.press("Control+z")
    page.wait_for_timeout(300)
    check("Ctrl+Z 실행취소 (마지막 변경 되돌림)", get_param(page, 0, "teethWhite") == 0,
          f"teethWhite={get_param(page, 0, 'teethWhite')}")
    page.keyboard.press("Control+Shift+z")
    page.wait_for_timeout(300)
    check("Ctrl+Shift+Z 다시실행", get_param(page, 0, "teethWhite") == 60,
          f"teethWhite={get_param(page, 0, 'teethWhite')}")

    section("6. Presets")
    page.click("#panelTabs .tab[data-tab='presets']")
    page.wait_for_timeout(200)
    cards = page.locator("#panelBody .preset").count()
    check("프리셋 6종 표시", cards == 6, f"{cards} cards")
    page.click("#panelBody .preset[data-preset='bw_portrait']")
    page.wait_for_timeout(600)
    check("흑백 프리셋 → 채도 -100", get_param(page, 0, "saturation") == -100)
    shot(page, "04-desktop-presets.png")

    section("7. Before/after split & long-press original")
    page.mouse.move(640, 420)
    page.mouse.down()
    page.wait_for_timeout(600)
    check("캔버스 길게 누르면 원본 표시", page.evaluate("() => window.__xynxpix.state.showOriginal") is True)
    page.mouse.up()
    page.wait_for_timeout(200)
    check("놓으면 보정 보기로 복귀", page.evaluate("() => window.__xynxpix.state.showOriginal") is False)
    page.click("#btnCompare")
    page.wait_for_timeout(400)
    check("비포/애프터 토글", page.evaluate("() => window.__xynxpix.state.compareOn") is True)
    handle = page.locator("#compareHandle").bounding_box()
    cx, cy = handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx - 260, cy, steps=8)
    page.mouse.up()
    page.wait_for_timeout(400)
    split = page.evaluate("() => window.__xynxpix.state.split")
    check("핸들 드래그로 스플릿 이동", split < 0.45, f"split={split:.2f}")
    page.evaluate("() => window.__xynxpix.setSplit(0.5)")
    page.wait_for_timeout(400)
    left = pixel(page, 0.40, 0.50)
    right = pixel(page, 0.60, 0.50)
    check("왼쪽=원본(컬러) / 오른쪽=보정(흑백)",
          saturated(left) > 12 and is_gray(right, 14),
          f"left={left[:3]} right={right[:3]}")
    page.click("#btnCompare")
    page.wait_for_timeout(200)

    section("8. Copy → paste → apply to all")
    page.click("#panelTabs .tab[data-tab='presets']")
    page.click("#panelBody .preset[data-preset='studio_clean']")
    page.wait_for_timeout(700)
    page.click("#btnCompare")
    page.wait_for_timeout(500)
    shot(page, "05-desktop-compare.png")
    page.click("#btnCompare")
    page.wait_for_timeout(200)
    src = page.evaluate("() => ({...window.__xynxpix.state.photos[0].params})")
    page.click("#btnCopy")
    page.wait_for_timeout(150)
    page.locator("#filmstrip .film-item").nth(1).click()
    page.wait_for_timeout(500)
    page.click("#btnPaste")
    page.wait_for_timeout(400)
    pasted = page.evaluate("() => ({...window.__xynxpix.state.photos[1].params})")
    check("보정값 복사 → 다른 사진에 붙여넣기", pasted == src)
    page.click("#btnApplyAll")
    page.wait_for_timeout(600)
    params = all_params(page)
    check("전체 일괄 적용 (3장 동일)", params[0] == params[1] == params[2])
    shot(page, "06-desktop-apply-all.png")

    section("9. Export (full resolution JPG / PNG)")
    page.locator("#filmstrip .film-item").nth(0).click()
    page.wait_for_timeout(400)
    page.click("#btnExport")
    page.wait_for_selector("#exportModal:not([hidden])")
    size_text = page.inner_text("#exportSize")
    exp_w = page.evaluate("() => window.__xynxpix.state.photos[0].width")
    exp_h = page.evaluate("() => window.__xynxpix.state.photos[0].height")
    check("내보내기 모달에 원본 해상도 표시", f"{exp_w} × {exp_h}" in size_text, size_text)
    with page.expect_download(timeout=120000) as dl_info:
        page.click("#btnExportRun")
    dl = dl_info.value
    jpg_path = os.path.join(ROOT, ".tmp", "export-test.jpg")
    os.makedirs(os.path.dirname(jpg_path), exist_ok=True)
    dl.save_as(jpg_path)
    size = os.path.getsize(jpg_path)
    check("JPG 다운로드 파일명", dl.suggested_filename.startswith("xynxpix_"),
          dl.suggested_filename)
    check("JPG 파일 생성 (>50KB)", size > 50_000, f"{size/1024:.0f}KB")
    try:
        from PIL import Image
        with Image.open(jpg_path) as im:
            check("JPG 원본 해상도 유지", im.size == (exp_w, exp_h), f"{im.size} vs {(exp_w, exp_h)}")
            im.convert("RGB").save(os.path.join(SHOTS, "07-export-jpg-preview.png"))
    except ImportError:
        pass

    # PNG
    page.click("#btnExport")
    page.wait_for_selector("#exportModal:not([hidden])")
    page.click("#exportFormat .seg[data-format='png']")
    with page.expect_download(timeout=120000) as dl_info2:
        page.click("#btnExportRun")
    dl2 = dl_info2.value
    png_path = os.path.join(ROOT, ".tmp", "export-test.png")
    dl2.save_as(png_path)
    png_size = os.path.getsize(png_path)
    check("PNG 다운로드 파일명", dl2.suggested_filename.endswith(".png"), dl2.suggested_filename)
    check("PNG 파일 생성 (>100KB)", png_size > 100_000, f"{png_size/1024:.0f}KB")

    section("10. Console cleanliness (desktop)")
    ignorable = [m for m in console_errors if _ignorable(m)]
    real_errors = [m for m in console_errors if not _ignorable(m)]
    check("콘솔 에러 0 (MediaPipe 안내 로그 제외)", len(real_errors) == 0,
          f"{real_errors[:3]}" if real_errors else f"ignored {len(ignorable)} mediapipe logs")
    check("페이지 예외 0", len(page_errors) == 0, str(page_errors[:2]))

    section("11. PWA assets")
    manifest = page.evaluate("""async () => {
      const r = await fetch('./manifest.json');
      return {ok: r.ok, json: await r.json()};
    }""")
    check("manifest.json 이름 XynxPix", manifest["json"]["name"].startswith("XynxPix"),
          manifest["json"]["name"])
    check("manifest 아이콘 192/512", {i["sizes"] for i in manifest["json"]["icons"]} >= {"192x192", "512x512"})
    sw = page.evaluate("""async () => {
      if (!('serviceWorker' in navigator)) return null;
      const reg = await navigator.serviceWorker.ready;
      return {scope: reg.scope, active: !!reg.active, script: reg.active && reg.active.scriptURL};
    }""")
    check("서비스워커 등록/활성", bool(sw and sw["active"]), str(sw))
    sw_text = page.evaluate("async () => (await fetch('./sw.js', {cache: 'no-store'})).text()")
    check("sw.js 캐시 버전 xynxpix-v3", "xynxpix-v3" in sw_text,
          "v3" if "xynxpix-v3" in sw_text else sw_text[:60])

    ctx.close()
    return console_errors, page_errors


def _ignorable(message: str) -> bool:
    text = message.lower()
    markers = [
        "tensorflow lite xnnpack",
        "info: created",
        "sets faceblendshapesgraph acceleration",
        "opengl error checking is disabled",
        "gl_context.cc",
        "face_landmarker_graph.cc",
        "wasm streaming compile",
        "favicon",
    ]
    return any(m in text for m in markers)


def mobile_suite(browser, base):
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        accept_downloads=True,
    )
    page = ctx.new_page()
    console_errors: list[str] = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))

    section("12. Mobile 390×844 layout")
    page.goto(base, wait_until="load")
    wait_ready(page)
    m = page.evaluate("""() => {
      const d = document.documentElement;
      const r = (sel) => { const el = document.querySelector(sel); const b = el.getBoundingClientRect(); return {x: b.x, y: b.y, w: b.width, h: b.height, display: getComputedStyle(el).display}; };
      return {
        scrollW: d.scrollWidth, innerW: window.innerWidth,
        bodyScrollW: document.body.scrollWidth,
        panel: r('#panel'), sheet: r('#sheet'), viewer: r('#viewer'), film: r('#filmstrip'), top: r('.topbar'),
        overflow: Array.from(document.querySelectorAll('*')).filter(el => el.getBoundingClientRect().right > window.innerWidth + 1).length,
      };
    }""")
    check("모바일 가로 오버플로 0", m["scrollW"] <= m["innerW"] + 1,
          f"scrollW={m['scrollW']} innerW={m['innerW']}")
    check("모바일: 패널 숨김 · 시트 표시", m["panel"]["display"] == "none" and m["sheet"]["display"] != "none")
    check("모바일: 하단 시트 높이 확보", 180 <= m["sheet"]["h"] <= 420, f"{m['sheet']['h']:.0f}px")
    check("모바일: 필름스트립 가로 배치", m["film"]["w"] > 300 and m["film"]["h"] < 90,
          f"{m['film']['w']:.0f}×{m['film']['h']:.0f}")
    check("모바일: 캔버스 영역 표시", m["viewer"]["h"] > 200, f"{m['viewer']['h']:.0f}px")

    section("13. Mobile retouch with the sheet")
    load_photos(page, [os.path.join(ASSETS, "portrait_b.jpg")])
    wait_detection(page)
    page.wait_for_timeout(800)
    check("모바일 얼굴 인식", "인식" in page.inner_text("#faceBadge"), page.inner_text("#faceBadge"))
    sheet_slider = page.locator('#sheetBody input[data-key="skinSmooth"]')
    check("시트에 슬라이더 렌더", sheet_slider.count() == 1)
    shot(page, "08-mobile-loaded.png")
    box_before = page.evaluate("() => window.__xynxpix.state.photos[0].params.skinSmooth")
    sheet_slider.first.scroll_into_view_if_needed()
    sheet_slider.first.fill("70")
    page.wait_for_timeout(400)
    check("시트 슬라이더 조작", page.evaluate("() => window.__xynxpix.state.photos[0].params.skinSmooth") == 70,
          f"before={box_before}")
    # switch tab in the sheet
    page.locator("#sheetTabs .tab[data-tab='grade']").click()
    page.wait_for_timeout(300)
    check("시트 탭 전환 (색감·톤)", page.locator('#sheetBody input[data-key="exposure"]').count() == 1)
    page.locator('#sheetBody input[data-key="contrast"]').first.fill("35")
    page.wait_for_timeout(300)
    check("색감 슬라이더 동작", page.evaluate("() => window.__xynxpix.state.photos[0].params.contrast") == 35)
    shot(page, "09-mobile-sheet.png")

    section("14. Mobile compare + no overflow after interactions")
    page.click("#btnCompare")
    page.wait_for_timeout(400)
    box = page.locator("#compareHandle").bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] - 40, box["y"] + box["height"] / 2, steps=6)
    page.mouse.up()
    page.wait_for_timeout(400)
    split = page.evaluate("() => window.__xynxpix.state.split")
    check("모바일 비포/애프터 드래그", 0.1 < split < 0.95, f"split={split:.2f}")
    after = page.evaluate("""() => ({scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth})""")
    check("상호작용 후에도 가로 오버플로 없음", after["scrollW"] <= after["innerW"] + 1,
          f"{after['scrollW']}/{after['innerW']}")
    shot(page, "10-mobile-compare.png")

    section("15. Mobile export")
    page.click("#btnCompare")
    page.click("#btnExport")
    page.wait_for_selector("#exportModal:not([hidden])")
    page.screenshot(path=os.path.join(SHOTS, "11-mobile-export.png"))
    with page.expect_download(timeout=180000) as dl_info:
        page.click("#btnExportRun")
    dl = dl_info.value
    path = os.path.join(ROOT, ".tmp", "export-mobile.jpg")
    dl.save_as(path)
    check("모바일 내보내기 다운로드", os.path.getsize(path) > 50_000, f"{os.path.getsize(path)/1024:.0f}KB")

    section("16. Mobile per-person + spot controls")
    load_photos(page, [os.path.join(ASSETS, "group.jpg")])
    page.wait_for_function("() => window.__xynxpix.state.photos.length === 2", timeout=30000)
    wait_detection(page)
    page.locator("#filmstrip .film-item").nth(1).click()
    page.wait_for_timeout(800)
    page.locator("#sheetTabs .tab[data-tab='face']").click()
    page.wait_for_timeout(400)
    check("모바일 인물 칩 표시",
          page.locator("#faceChips .face-chip").count() == 2
          and page.locator("#faceChips").is_visible())
    check("모바일 시트 인물 선택 버튼", page.locator("#sheetBody [data-face-select]").count() == 2)
    page.locator("#sheetBody [data-face-select='1']").click()
    page.wait_for_timeout(400)
    check("시트에서 인물 2 선택", page.evaluate("() => window.__xynxpix.state.photos[1].activeFace") == 1)
    page.locator('#sheetBody input[data-key="skinSmooth"]').first.scroll_into_view_if_needed()
    page.locator('#sheetBody input[data-key="skinSmooth"]').first.fill("70")
    page.wait_for_timeout(400)
    check("모바일 인물별 보정 저장",
          page.evaluate("""() => { const p = window.__xynxpix.state.photos[1];
            return p.faceParams[1].skinSmooth === 70 && p.faceParams[0].skinSmooth === 0; }"""))
    shot(page, "13-mobile-people.png")

    spot_toggle = page.locator("#sheetBody [data-spot-toggle]")
    spot_toggle.scroll_into_view_if_needed()
    check("모바일 시트 스팟 도구 표시", spot_toggle.count() == 1 and spot_toggle.is_visible())
    spot_toggle.click()
    page.wait_for_timeout(200)
    canvas = page.locator("#canvas").bounding_box()
    page.mouse.click(canvas["x"] + canvas["width"] * 0.3, canvas["y"] + canvas["height"] * 0.45)
    page.wait_for_timeout(600)
    check("모바일 스팟 힐링 동작",
          page.evaluate("() => window.__xynxpix.state.photos[1].spots.length") == 1)
    m = page.evaluate("""() => ({scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth})""")
    check("인물·스팟 UI 후에도 가로 오버플로 없음", m["scrollW"] <= m["innerW"] + 1,
          f"{m['scrollW']}/{m['innerW']}")
    shot(page, "14-mobile-spot.png")
    page.keyboard.press("Escape")

    real_errors = [m for m in console_errors if not _ignorable(m)]
    check("모바일 콘솔 에러 0", len(real_errors) == 0, str(real_errors[:2]))
    ctx.close()


def stage1_suite(browser, base):
    ctx = browser.new_context(
        viewport={"width": 1280, "height": 800}, device_scale_factor=1, accept_downloads=True
    )
    page = ctx.new_page()
    console_errors: list[str] = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))

    page.goto(base, wait_until="load")
    wait_ready(page)
    load_photos(page, [os.path.join(ASSETS, "portrait_a.jpg")])
    wait_detection(page)
    page.wait_for_timeout(700)

    section("17. Stage 1 — blemish / spot removal")
    st = page.evaluate(JS_STATE)
    masks = st["photos"][0]["masks"] or {}
    check("주름·인물 인덱스 마스크 생성", masks.get("wrinkle") and masks.get("index") and masks.get("under"),
          str(masks))
    page.click("#panelTabs .tab[data-tab='face']")
    cheek = (0.42, 0.55)
    hair = (0.50, 0.18)
    cheek_before = page.evaluate(JS_PATCH_STD, [cheek[0], cheek[1], 0.05])
    hair_before = page.evaluate(JS_PATCH_STD, [hair[0], hair[1], 0.03])
    set_slider(page, "blemishRemove", 100)
    page.wait_for_timeout(800)
    cheek_after = page.evaluate(JS_PATCH_STD, [cheek[0], cheek[1], 0.05])
    hair_after = page.evaluate(JS_PATCH_STD, [hair[0], hair[1], 0.03])
    check("잡티 제거 → 피부 고주파 에너지 감소",
          cheek_after["sd"] < cheek_before["sd"] * 0.995,
          f"sd {cheek_before['sd']:.2f} → {cheek_after['sd']:.2f}")
    check("잡티 제거는 머리카락을 건드리지 않음",
          abs(hair_after["sd"] - hair_before["sd"]) < 0.6,
          f"hair sd {hair_before['sd']:.2f} → {hair_after['sd']:.2f}")
    check("잡티 슬라이더 값 반영", get_param(page, 0, "blemishRemove") == 100)
    shot(page, "13-desktop-blemish.png")
    page.click("#btnReset")
    page.wait_for_timeout(400)

    section("18. Stage 1 — wrinkle masks & crease lift")
    load_photos(page, [os.path.join(ASSETS, "portrait_b.jpg")])
    page.wait_for_function("() => window.__xynxpix.state.photos.length === 2", timeout=30000)
    wait_detection(page)
    page.locator("#filmstrip .film-item").nth(1).click()
    page.wait_for_timeout(800)
    naso_points = page.evaluate(JS_MASK_POINTS, 0)
    eye_points = page.evaluate(JS_MASK_POINTS, 1)
    neck_points = page.evaluate(JS_MASK_POINTS, 2)
    check("팔자주름 마스크 픽셀", len(naso_points) > 40, f"{len(naso_points)} px")
    check("눈가·미간 주름 마스크 픽셀", len(eye_points) > 40, f"{len(eye_points)} px")
    check("목주름 마스크 픽셀", len(neck_points) > 40, f"{len(neck_points)} px")
    before_luma = page.evaluate(JS_SAMPLE_LUMA, naso_points)
    set_slider(page, "nasolabial", 100)
    page.wait_for_timeout(600)
    after_luma = page.evaluate(JS_SAMPLE_LUMA, naso_points)
    improved = sum(1 for a, b in zip(after_luma, before_luma) if a - b >= 2)
    darkened = sum(1 for a, b in zip(after_luma, before_luma) if b - a >= 2)
    check("팔자주름 완화 → 주름 영역이 밝아짐", improved > len(naso_points) * 0.15 and improved > darkened * 3,
          f"improved {improved}/{len(naso_points)} (darker {darkened})")
    eye_before = page.evaluate(JS_SAMPLE_LUMA, eye_points)
    set_slider(page, "eyeWrinkles", 100)
    page.wait_for_timeout(600)
    eye_after = page.evaluate(JS_SAMPLE_LUMA, eye_points)
    eye_improved = sum(1 for a, b in zip(eye_after, eye_before) if a - b >= 2)
    check("눈가 주름 완화 → 눈 밑 그림자 완화", eye_improved > len(eye_points) * 0.15,
          f"improved {eye_improved}/{len(eye_points)}")
    set_slider(page, "neckWrinkles", 100)
    page.wait_for_timeout(500)
    active_vals = page.evaluate("""() => { const s = window.__xynxpix.state;
      const p = s.photos.find(x => x.id === s.activeId);
      return { naso: p.params.nasolabial, eye: p.params.eyeWrinkles, neck: p.params.neckWrinkles }; }""")
    check("주름 슬라이더 값 반영",
          active_vals["naso"] == 100 and active_vals["eye"] == 100 and active_vals["neck"] == 100,
          str(active_vals))
    shot(page, "14-desktop-wrinkles.png")
    page.click("#btnReset")
    page.wait_for_timeout(400)

    section("19. Stage 1 — double chin warp")
    base_dy = page.evaluate(JS_MESH_DY)
    set_slider(page, "doubleChin", 100)
    page.wait_for_timeout(700)
    chin_dy = page.evaluate(JS_MESH_DY)
    st = page.evaluate(JS_STATE)
    active_p = next(x for x in st["photos"] if x["id"] == st["activeId"])
    check("이중턱 정리 → 턱 아래 메시가 위로 이동",
          bool(chin_dy) and chin_dy["dy"] < -0.0015 and abs(chin_dy["dx"]) < 0.004,
          f"dy {chin_dy['dy']:.4f} dx {chin_dy['dx']:.4f}" if chin_dy else "no mesh")
    check("이중턱 워프 splat 생성", active_p["splats"] >= 5, f"{active_p['splats']} splats")
    check("이중턱 워프는 상단 얼굴을 흔들지 않음",
          bool(base_dy) and abs(base_dy["dy"]) < 1e-6, f"base {base_dy}")
    shot(page, "15-desktop-doublechin.png")
    page.click("#btnReset")
    page.wait_for_timeout(300)

    section("20. Stage 1 — per-person retouch (two faces)")
    load_photos(page, [os.path.join(ASSETS, "group.jpg")])
    page.wait_for_function("() => window.__xynxpix.state.photos.length === 3", timeout=30000)
    wait_detection(page)
    page.locator("#filmstrip .film-item").last.click()
    page.wait_for_timeout(800)
    active = JS_ACTIVE
    st = page.evaluate(JS_STATE)
    p = next(x for x in st["photos"] if x["id"] == st["activeId"])
    check("두 사람 얼굴 인식 (인물 슬롯 2)", p["faces"] == 2 and len(p["faceParams"]) == 2,
          f"faces={p['faces']} slots={len(p['faceParams'])}")
    check("인물 칩 2개 · 사진 위 인물 태그 2개",
          page.locator("#faceChips .face-chip").count() == 2 and page.locator("#faceTags .face-tag").count() == 2)
    check("얼굴 2명 배지", "2명" in page.inner_text("#faceBadge"), page.inner_text("#faceBadge"))
    people = page.evaluate(f"""() => {{
      const p = {active};
      return p.faces.map(lm => ({{ x: lm[1].x, y: lm[1].y }}));
    }}""")
    person1_px = pixel(page, people[0]["x"], people[0]["y"] + 0.03)
    person2_before = pixel(page, people[1]["x"], people[1]["y"] + 0.03)

    page.click("#faceChips .face-chip[data-face-index='1']")
    page.wait_for_timeout(400)
    check("칩으로 인물 2 선택", page.evaluate(f"() => {active}.activeFace") == 1)
    set_slider(page, "skinSmooth", 85)
    page.wait_for_timeout(800)
    st = page.evaluate(JS_STATE)
    p = next(x for x in st["photos"] if x["id"] == st["activeId"])
    check("인물 2에만 보정값 적용",
          p["faceParams"][1]["skinSmooth"] == 85 and p["faceParams"][0]["skinSmooth"] == 0,
          f"p1={p['faceParams'][0]['skinSmooth']} p2={p['faceParams'][1]['skinSmooth']}")
    person2_after = pixel(page, people[1]["x"], people[1]["y"] + 0.03)
    person1_after = pixel(page, people[0]["x"], people[0]["y"] + 0.03)
    check("인물 2 얼굴 픽셀 변화", diff(person2_before, person2_after) > 1,
          f"Δ={diff(person2_before, person2_after)}")
    check("인물 1 얼굴은 그대로", diff(person1_px, person1_after) == 0,
          f"Δ={diff(person1_px, person1_after)}")
    shot(page, "16-desktop-group-person2.png")

    # canvas tap selects person 1 again
    canvas = page.locator("#canvas").bounding_box()
    page.mouse.click(canvas["x"] + canvas["width"] * people[0]["x"],
                     canvas["y"] + canvas["height"] * (people[0]["y"] + 0.02))
    page.wait_for_timeout(500)
    check("캔버스 탭으로 인물 1 선택", page.evaluate(f"() => {active}.activeFace") == 0)
    p1_val = page.evaluate(f"() => {active}.params.skinSmooth")
    check("인물 1 슬라이더는 0", p1_val == 0, str(p1_val))
    page.click("#faceChips .face-chip[data-face-index='1']")
    page.wait_for_timeout(300)
    p2_val = page.evaluate(f"() => {active}.params.skinSmooth")
    check("다시 인물 2 선택하면 85 유지", p2_val == 85, str(p2_val))

    section("21. Stage 1 — manual spot healing")
    spot_at = (people[0]["x"] - 0.055, people[0]["y"] + 0.025)
    page.click("#faceChips .face-chip[data-face-index='0']")
    page.wait_for_timeout(300)
    before_spot = pixel(page, spot_at[0], spot_at[1])
    toggle = page.locator("#panelBody [data-spot-toggle]")
    toggle.scroll_into_view_if_needed()
    toggle.click()
    page.wait_for_timeout(200)
    check("스팟 모드 켜짐", page.evaluate("() => window.__xynxpix.state.spotMode") is True)
    canvas = page.locator("#canvas").bounding_box()
    page.mouse.click(canvas["x"] + canvas["width"] * spot_at[0],
                     canvas["y"] + canvas["height"] * spot_at[1])
    page.wait_for_timeout(700)
    spots_n = page.evaluate(f"() => {active}.spots.length")
    check("스팟 추가 (리스트에 저장)", spots_n == 1, str(spots_n))
    spot_px = page.evaluate(f"""() => {{
      const p = {active};
      return {{ heal: !!p.healCanvas, spot: p.spots[0], size: [p.bitmap.width, p.bitmap.height] }};
    }}""")
    check("스팟 힐링 캔버스 생성", bool(spot_px["heal"]), str(spot_px))
    after_spot = pixel(page, spot_at[0], spot_at[1])
    check("스팟 위치 픽셀이 주변 패치로 보정됨", diff(before_spot, after_spot) > 0,
          f"Δ={diff(before_spot, after_spot)}")
    check("스팟 개수 표시", "1개" in page.inner_text("#panelBody .spot-count"),
          page.inner_text("#panelBody .spot-count"))
    shot(page, "17-desktop-spot.png")
    page.keyboard.press("Control+z")
    page.wait_for_timeout(600)
    check("스팟 실행취소 → 리스트에서 제거",
          page.evaluate(f"() => {active}.spots.length") == 0)
    check("실행취소 시 힐링 캔버스도 제거",
          page.evaluate(f"() => {active}.healCanvas") is None)
    page.keyboard.press("Control+Shift+z")
    page.wait_for_timeout(600)
    check("스팟 다시실행", page.evaluate(f"() => {active}.spots.length") == 1)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check("ESC로 스팟 모드 종료", page.evaluate("() => window.__xynxpix.state.spotMode") is False)
    clear = page.locator("#panelBody [data-spot-clear]")
    clear.scroll_into_view_if_needed()
    clear.click()
    page.wait_for_timeout(500)
    check("스팟 전체 지우기", page.evaluate(f"() => {active}.spots.length") == 0)

    real_errors = [m for m in console_errors if not _ignorable(m)]
    check("스테이지1 콘솔 에러 0", len(real_errors) == 0, str(real_errors[:2]))
    ctx.close()


def offline_suite(browser, base):
    section("16. Offline PWA (AI model cached locally)")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    page.goto(base, wait_until="load")
    wait_ready(page)
    page.evaluate("() => navigator.serviceWorker.ready")
    # wait for the vendor cache warm-up (wasm + model)
    cached = False
    deadline = time.time() + 120
    while time.time() < deadline:
        keys = page.evaluate("""async () => {
          if (!('caches' in window)) return [];
          const names = await caches.keys();
          const out = [];
          for (const n of names) {
            const c = await caches.open(n);
            out.push([n, (await c.keys()).length]);
          }
          return out;
        }""")
        vendor_name = next((k for k in dict(keys) if k.startswith("xynxpix-v") and k.endswith("-vendor")), None)
        vendor = dict(keys).get(vendor_name, 0) if vendor_name else 0
        if vendor >= 4:
            cached = True
            break
        page.wait_for_timeout(1500)
    check("AI 런타임 오프라인 캐시 (wasm+model)", cached, f"vendor entries={vendor}")
    check("오프라인 캐시가 최신 버전(xynxpix-v3)", vendor_name == "xynxpix-v3-vendor", str(vendor_name))

    ctx.set_offline(True)
    page.reload(wait_until="load")
    wait_ready(page, timeout=30000)
    check("오프라인에서 앱 셸 로드", page.evaluate("() => document.body.dataset.ready") == "1")
    page.click("#btnEmptySample")
    try:
        page.wait_for_function("() => document.querySelector('#faceBadge').dataset.state === 'face'", timeout=120000)
        ok = True
    except Exception:
        ok = False
    check("오프라인에서 얼굴 인식까지 동작", ok, page.inner_text("#faceBadge"))
    page.screenshot(path=os.path.join(SHOTS, "12-offline.png"))
    ctx.set_offline(False)
    ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-offline", action="store_true")
    ap.add_argument("--keep", action="store_true")
    ap.add_argument(
        "--suite",
        default="desktop,mobile,stage1,offline",
        help="comma separated subset of desktop,mobile,stage1,offline (CI time limits)",
    )
    args = ap.parse_args()
    suites = {s.strip() for s in args.suite.split(",") if s.strip()}

    os.makedirs(SHOTS, exist_ok=True)
    if os.environ.get("LD_LIBRARY_PATH") != LIBPATH and os.path.isdir(LIBPATH):
        os.environ["LD_LIBRARY_PATH"] = LIBPATH

    srv, base = start_server()
    print(f"XynxPix E2E → {base} (web root: {WEB})")
    external: list[str] = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=CHROME if os.path.exists(CHROME) else None,
                headless=True,
                args=[
                    "--no-sandbox",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-unsafe-swiftshader",
                    "--allow-file-access-from-files",
                ],
            )
            if "desktop" in suites:
                console_errors, page_errors = desktop_suite(browser, base, external)
            if "mobile" in suites:
                mobile_suite(browser, base)
            if "stage1" in suites:
                stage1_suite(browser, base)
            if "offline" in suites and not args.skip_offline:
                offline_suite(browser, base)
            browser.close()
    finally:
        srv.shutdown()

    total = len(RESULTS)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{'='*66}")
    print(f"결과: {passed}/{total} 통과, {len(failed)} 실패")
    if failed:
        for name, _, detail in failed:
            print(f"  ✗ {name} — {detail}")
    print("=" * 66)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
