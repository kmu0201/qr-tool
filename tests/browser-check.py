#!/usr/bin/env python3
"""로컬 HTTP 서버 + Playwright(Chromium) + OpenCV(cv2)로 QR 툴 전체 동작을 검증한다.

- URL/텍스트 · Wi-Fi(한글 SSID·특수문자 이스케이프·숨김) · vCard 3.0 · 이메일/전화/SMS
- 생성한 QR PNG를 cv2.QRCodeDetector로 다시 읽어 원문 일치(디코딩 역검증)
- Wi-Fi 안내 카드 PNG(1200×1600) 안의 QR도 디코딩 검증
- 저대비·반전·여백 경고, PNG/SVG 다운로드, 클립보드 복사
- 데스크톱 1280px · 모바일 390px 가로 넘침 0

실행:
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
  LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
  python3 tests/browser-check.py

스크린샷은 /workspace/modudot-verify 에 저장됩니다(VERIFY_DIR 환경변수로 변경 가능).
"""
import io
import os
import pathlib
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile

import cv2
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.mkdtemp(prefix="qrtool-test-"))
VERIFY = pathlib.Path(os.environ.get("VERIFY_DIR", "/workspace/modudot-verify"))
VERIFY.mkdir(parents=True, exist_ok=True)

errors = []
console_errors = []
blocked_external = []
checks = 0


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


# ------------------------------------------------------------------ helpers

def start_server():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                break
        except OSError:
            time.sleep(0.1)
    return proc, f"http://127.0.0.1:{port}"


def attach(page, tag):
    page.on("pageerror", lambda exc: console_errors.append(f"[{tag}] pageerror: {exc}"))
    page.on("console", lambda msg: console_errors.append(f"[{tag}] console.{msg.type}: {msg.text}")
            if msg.type == "error" and "ERR_FAILED" not in msg.text and "status of 404" not in msg.text else None)


def make_router(base):
    def route(r):
        url = r.request.url
        if url.startswith(base):
            r.continue_()
        else:
            blocked_external.append(url)
            r.abort()
    return route


def render_seq(page):
    return page.evaluate("() => Number(document.documentElement.dataset.qrRender || '0')")


def wait_render(page, prev=None, timeout=8000):
    if prev is None:
        prev = render_seq(page)
    page.wait_for_function(
        "p => { const d = document.documentElement.dataset; return Number(d.qrRender || '0') > p && d.qrPending !== '1'; }",
        arg=prev, timeout=timeout)


def act(page, fn, timeout=8000):
    prev = render_seq(page)
    fn()
    wait_render(page, prev, timeout)


def payload_text(page):
    return page.locator("#payload-out").text_content()


def qr_info(page):
    return page.locator("#qr-info").inner_text()


def warnings_text(page):
    return page.locator("#qr-warnings").inner_text()


def set_color(page, selector, value):
    page.evaluate(
        """([sel, v]) => {
            const el = document.querySelector(sel);
            el.value = v;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }""",
        [selector, value],
    )


def click_download(page, selector, tag):
    with page.expect_download(timeout=15000) as dl:
        page.click(selector)
    item = dl.value
    name = item.suggested_filename
    path = TMP / f"{tag}-{name}"
    item.save_as(str(path))
    return name, path


def decode_qr(path, crop=None):
    """cv2 QRCodeDetector(및 Aruco 변형)로 QR을 다시 읽는다. crop=(x1,y1,x2,y2)."""
    img = cv2.imread(str(path))
    if img is None:
        return ""
    images = []
    if crop:
        x1, y1, x2, y2 = crop
        images.append(img[y1:y2, x1:x2])
    images.append(img)
    detectors = []
    for name in ("QRCodeDetector", "QRCodeDetectorAruco"):
        if hasattr(cv2, name):
            try:
                detectors.append(getattr(cv2, name)())
            except Exception:
                pass
    for det in detectors:
        for im in images:
            try:
                data, pts, _ = det.detectAndDecode(im)
            except Exception:
                data = ""
            if data:
                return data
    return ""


def png_size(path):
    with Image.open(path) as im:
        return im.size


def js_quote(s):
    return urllib.parse.quote(s, safe="-_.~")


def norm_nl(s):
    return s.replace("\r\n", "\n").replace("\r", "\n")


# ------------------------------------------------------------------ main

def main():
    proc, base = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox"])

            # ================= 데스크톱 1280×900 =================
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR",
                                      accept_downloads=True,
                                      permissions=["clipboard-read", "clipboard-write"])
            page = ctx.new_page()
            attach(page, "desktop")
            page.route("**/*", make_router(base))
            page.goto(f"{base}/index.html", wait_until="load")
            page.wait_for_function("() => document.documentElement.dataset.qrPending === '0' && !!document.documentElement.dataset.qrState")

            print("== 1. 첫 화면 · modudot 메뉴 · 신뢰 배지 · 기본 QR ==")
            check("QR 코드 생성기" in page.title() and "QR" in page.title(), "title에 QR 코드 생성기 포함")
            check("100% 기기 내부 생성 — 입력한 Wi-Fi 비밀번호·연락처가 서버로 전송되지 않습니다"
                  in page.locator(".trust-badge").inner_text(), "상단 기기 내부 생성 배지 문구")
            check(page.locator("#modudot-menu-life a").all_text_contents() ==
                  ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"],
                  "모두닷 서비스 메뉴 3그룹 9개 순서")
            check(page.locator("#modudot-menu-life .modudot-menu-title").all_text_contents() ==
                  ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"], "서비스 메뉴 3그룹 제목")
            check(page.locator("#modudot-menu-life .modudot-menu-group").count() == 3, "서비스 메뉴 그룹 3개")
            check(page.locator('#modudot-menu-life a[aria-current="page"]').text_content() == "QR 생성기", "현재 페이지 QR 생성기 표시")
            check(page.locator("header .nav-tools").count() == 1 and page.locator(".modudot-bar").count() == 0, "통일 헤더: 전체 도구 드롭다운 1개 · 옛 2단 바 없음")
            same_menu = page.locator("#modudot-menu-life a").evaluate_all(
                "els => els.map(e => e.getAttribute('href'))")
            check(same_menu == ["https://calculator.modudot.com/", "https://doccheck.modudot.com/",
                                "https://exchange.modudot.com/", "https://imagetool.modudot.com/",
                                "https://pdftool.modudot.com/", "https://sheettool.modudot.com/",
                                "https://qrtool.modudot.com/", "https://seotool.modudot.com/",
                                "https://networktool.modudot.com/"], "서비스 링크 URL 9개 순서(네트워크·보안 도구 맨 끝)")
            hdr = page.evaluate("""() => {
                const h = document.querySelector('.site-header');
                const cs = getComputedStyle(h);
                const r = h.getBoundingClientRect();
                const nav = document.querySelector('.site-nav');
                const seq = [];
                Array.from(nav.children).forEach(el => {
                    if (el.classList.contains('pwa-install-btn')) seq.push('설치');
                    else if (el.classList.contains('nav-tools')) seq.push('전체 도구');
                    else if (el.classList.contains('nav-link')) seq.push(el.textContent.trim());
                });
                const links = Array.from(nav.querySelectorAll('a.nav-link'));
                return {
                    height: Math.round(r.height), bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter,
                    border: cs.borderBottomWidth + ' ' + cs.borderBottomColor, seq,
                    brand: document.querySelector('header .brand').getAttribute('href'),
                    brandText: document.querySelector('header .brand').innerText.replace(/\s+/g, ''),
                    guideHref: links[0] ? links[0].getAttribute('href') : '', aboutHref: links[1] ? links[1].getAttribute('href') : '',
                    installHref: document.querySelector('header .pwa-install-btn').getAttribute('href'),
                    installVisible: document.querySelector('header .pwa-install-btn').offsetParent !== null,
                    installBox: (() => { const b = document.querySelector('header .pwa-install-btn').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
                    oldInstallBtn: !!document.getElementById('pwaInstallBtn') || !!document.getElementById('pwaInstallTip'),
                    oneLine: Array.from(nav.children).filter(e => e.offsetParent !== null).every(e => { const b = e.getBoundingClientRect(); return Math.abs((b.top + b.height / 2) - (r.top + r.height / 2)) < 2; }),
                };
            }""")
            check(hdr["height"] <= 61 and hdr["oneLine"], f"데스크톱 헤더 1줄 60px ({hdr['height']})")
            check(hdr["bg"] == "rgba(11, 37, 69, 0.92)" and "blur(14px)" in hdr["blur"] and hdr["border"].startswith("1px"), f"유리 네이비 헤더 토큰 {hdr['bg']} · {hdr['blur']} · {hdr['border']}")
            check(hdr["seq"] == ["설치", "전체 도구", "가이드", "소개"], f"헤더 순서 설치 → 전체 도구 ▾ → 가이드 → 소개 {hdr['seq']}")
            check(hdr["brand"] == "https://modudot.com/" and hdr["brandText"] == "m모두닷" and hdr["guideHref"] == "./guide-wifi-qr.html" and hdr["aboutHref"] == "https://modudot.com/about", "헤더 브랜드 m 모두닷·가이드·소개 링크")
            check(hdr["installHref"] == "https://modudot.com/install" and hdr["installVisible"] and not hdr["oldInstallBtn"] and hdr["installBox"][1] == 32,
                  f"항상 보이는 설치 링크 → https://modudot.com/install 32px {hdr['installBox']} (옛 숨김 버튼 잔존 {hdr['oldInstallBtn']})")
            toggle = page.locator(".nav-tools > summary")
            toggle.click()
            check(page.locator("#modudot-menu-life").is_visible(), "모두닷 서비스 드롭다운 열림")
            check(page.locator("#modudot-menu-life a:visible").count() == 9, "열린 드롭다운에 9개 항목 표시")
            menu_geom = page.evaluate(
                """() => {
                    const m = document.getElementById('modudot-menu-life');
                    const mr = m.getBoundingClientRect();
                    const items = Array.from(m.querySelectorAll('a'));
                    const oneLine = items.every(a => {
                        const r = a.getBoundingClientRect();
                        const lh = parseFloat(getComputedStyle(a).lineHeight) || 20;
                        return r.height <= lh * 1.8 + 14;
                    });
                    return { oneLine, noClip: m.scrollHeight <= m.clientHeight + 1,
                             fitsX: mr.left >= -1 && mr.right <= window.innerWidth + 1 };
                }"""
            )
            check(menu_geom["oneLine"] and menu_geom["noClip"] and menu_geom["fitsX"], f"드롭다운 9개 항목 한 줄·잘림 없음·화면 안 {menu_geom}")
            page.keyboard.press("Escape")
            check(not page.locator("#modudot-menu-life").is_visible(), "Escape로 드롭다운 닫힘")

            faq_total = page.locator("#faq .faq-item").count()
            check(faq_total == 10, f"FAQ 10개 DOM 유지 ({faq_total})")
            check(page.locator("#faq details.faq-more").count() == 1 and
                  not page.locator("#faq details.faq-more").evaluate("el => el.open"), "FAQ '질문 더 보기' 기본 닫힘")
            visible_faq = page.evaluate("() => Array.from(document.querySelectorAll('#faq .faq-item')).filter(d => { const m = d.closest('details.faq-more'); return !m || m.open; }).length")
            check(visible_faq == 4, f"처음 4개 FAQ만 바로 노출 ({visible_faq})")
            check("질문 더 보기 (6개)" in page.locator("#faq details.faq-more > summary").inner_text(), "더보기 요약 '질문 더 보기 (6개)'")
            page.locator("#faq details.faq-more > summary").click()
            check(page.locator("#faq details.faq-more .faq-item").first.is_visible(), "더보기 펼치면 접힌 FAQ 표시")
            page.evaluate("() => { document.querySelector('#faq details.faq-more').open = false; }")
            check(not re.search(r"[A-Za-z0-9._%+-]+@naver\.com", page.content()), "개인 이메일(@naver.com) 0건")

            tabs = page.locator(".tab-btn")
            check(tabs.count() == 4, "QR 유형 탭 4개")
            check(page.locator('.tab-btn[aria-selected="true"]').inner_text().strip().endswith("URL / 텍스트"),
                  "기본 활성 탭 URL / 텍스트")
            check(page.locator("#panel-url").is_visible() and not page.locator("#panel-wifi").is_visible(), "URL 패널만 표시")
            check(page.locator("#url-text").input_value() == "", "URL 입력칸 기본 공백 (샘플 URL 미리 채움 없음)")
            check(page.locator("#url-text").get_attribute("placeholder") == "https://modudot.com/ 또는 원하는 문구", "URL 입력칸 placeholder 유지")
            check(page.locator("#qr-empty").is_visible() and "링크(URL)나 텍스트를 입력해 주세요" in page.locator("#qr-empty").inner_text(),
                  f"빈 URL 입력칸 깔끔한 빈 상태 안내 {page.locator('#qr-empty').inner_text()!r}")
            check(page.locator("#qr-preview").is_hidden() and page.locator("#wifi-card-block").is_hidden(), "빈 상태 미리보기 숨김·Wi-Fi 카드 숨김")
            check(page.locator("#dl-png").is_disabled() and page.locator("#dl-svg").is_disabled() and page.locator("#copy-img").is_disabled(), "빈 상태 저장·복사 버튼 비활성")
            check(page.locator("#qr-info").inner_text().strip() == "" and page.locator("#payload-details").is_hidden(), "빈 상태 QR 정보·원문 숨김")
            check(page.evaluate("() => document.documentElement.dataset.qrState") == "empty", "빈 상태 qrState=empty")
            act(page, lambda: page.fill("#url-text", "https://modudot.com/"))
            check(page.locator("#qr-preview").is_visible(), "URL을 입력하면 QR 미리보기 표시")
            check("QR 버전" in qr_info(page) and "출력" in qr_info(page), "QR 정보(버전·출력 크기) 표시")
            check(payload_text(page) == "https://modudot.com/", f"입력한 URL 페이로드 {payload_text(page)!r}")
            check(not page.locator("#dl-png").is_disabled(), "PNG 저장 버튼 활성")
            check(page.locator("#wifi-card-block").is_hidden(), "URL 탭에서는 Wi-Fi 카드 숨김")

            overflow = page.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
            check(overflow["doc"] <= overflow["w"] and overflow["body"] <= overflow["w"], f"데스크톱 1280px 가로 넘침 0 ({overflow})")

            page.screenshot(path=str(VERIFY / "qrtool-desktop.png"))

            print("== 2. 순수 함수 코어 (이스케이프 · 페이로드 · 대비 · 파일명 · 인코더) ==")
            core = page.evaluate(
                """() => {
                    const C = window.QRCore;
                    const r = {};
                    r.esc = C.escapeWifi('A;B:C,D\\\\E"F');
                    r.wifi1 = C.buildWifiPayload({ssid: '우리집 5G', password: 'p@ss;1:2', security: 'WPA', hidden: true});
                    r.wifi2 = C.buildWifiPayload({ssid: 'Cafe Open', password: 'ignored', security: 'nopass', hidden: false});
                    r.wifi3 = C.buildWifiPayload({ssid: 'OldNet', password: 'abc', security: 'WEP'});
                    r.wifiEmpty = C.buildWifiPayload({ssid: '   ', password: 'x', security: 'WPA'});
                    r.vcard = C.buildVCard({name: '홍길동', org: '예시주식회사', title: '기획팀, 팀장',
                        tel: '010-1234-5678', email: 'hong.gildong@example.com', url: 'modudot.com'});
                    r.vcardEmpty = C.buildVCard({name: ''});
                    r.vcardBadMail = C.buildVCard({name: '홍길동', email: 'not-an-email'});
                    r.mail = C.buildEmailPayload({to: 'test@example.com', subject: '안녕 & 문의', body: '첫 줄\\n둘째 줄'});
                    r.mailBad = C.buildEmailPayload({to: 'nope'});
                    r.tel = C.buildTelPayload({phone: '010-1234-5678'});
                    r.telPlus = C.buildTelPayload({phone: '+82 10-1234-5678'});
                    r.sms = C.buildSmsPayload({phone: '010-1234-5678', message: '문의드립니다: 감사합니다'});
                    r.textBare = C.buildTextPayload('modudot.com', {autoHttps: true});
                    r.textBareOff = C.buildTextPayload('modudot.com', {autoHttps: false});
                    r.textUrl = C.buildTextPayload('https://modudot.com/a?b=1', {autoHttps: true});
                    r.textKo = C.buildTextPayload('안녕하세요 👋', {autoHttps: true});
                    r.crBW = C.contrastRatio('#000000', '#ffffff');
                    r.crLow = C.analyzeColors('#dddddd', '#ffffff');
                    r.crMid = C.analyzeColors('#888888', '#ffffff');
                    r.inv = C.analyzeColors('#ffffff', '#000000');
                    r.okColors = C.analyzeColors('#0b2545', '#ffffff');
                    r.qw0 = C.quietZoneWarning(0);
                    r.qw2 = C.quietZoneWarning(2);
                    r.qw4 = C.quietZoneWarning(4);
                    r.san1 = C.sanitizeFilename('../../etc/<img src=x>\\u202e.png');
                    r.san2 = C.sanitizeFilename('', 'fallback');
                    r.dlName = C.buildDownloadName('wifi', 'png', 512);
                    r.cardName = C.buildCardFilename('우리집 Wi-Fi;5G');
                    r.cardNameBad = C.buildCardFilename('../../..');
                    r.long = C.encodeQR('A'.repeat(300), 'M');
                    r.long2 = C.encodeQR('A'.repeat(600), 'M');
                    r.overflow = C.encodeQR('A'.repeat(1300), 'H');
                    r.ko = C.encodeQR('안녕', 'M');
                    r.layout = C.computePixelLayout(29, 4, 512);
                    r.fold = C.foldVCardLine('ORG:' + '가나다라마바사'.repeat(6));
                    r.maxBytes = [C.maxBytesFor('L'), C.maxBytesFor('M'), C.maxBytesFor('Q'), C.maxBytesFor('H')];
                    return r;
                }"""
            )
            check(core["esc"] == 'A\\;B\\:C\\,D\\\\E\\"F', f"Wi-Fi 특수문자 이스케이프 ({core['esc']})")
            check(core["wifi1"]["payload"] == "WIFI:T:WPA;S:우리집 5G;P:p@ss\\;1\\:2;H:true;;", f"Wi-Fi WPA·숨김 페이로드 ({core['wifi1']['payload']})")
            check(core["wifi2"]["payload"] == "WIFI:T:nopass;S:Cafe Open;;", f"Wi-Fi 개방(비밀번호 없음) 페이로드 ({core['wifi2']['payload']})")
            check(core["wifi3"]["payload"] == "WIFI:T:WEP;S:OldNet;P:abc;;", f"Wi-Fi WEP 페이로드 ({core['wifi3']['payload']})")
            check(core["wifiEmpty"]["ok"] is False and core["wifiEmpty"]["code"] == "empty", "Wi-Fi SSID 공백만 있으면 거부")
            expected_vcard = (
                "BEGIN:VCARD\r\nVERSION:3.0\r\nN:;홍길동;;;\r\nFN:홍길동\r\nORG:예시주식회사\r\n"
                "TITLE:기획팀\\, 팀장\r\nTEL;TYPE=CELL:010-1234-5678\r\nEMAIL;TYPE=INTERNET:hong.gildong@example.com\r\n"
                "URL:https://modudot.com\r\nEND:VCARD\r\n"
            )
            check(core["vcard"]["payload"] == expected_vcard, "vCard 3.0 페이로드(CRLF·ORG·TITLE 이스케이프·URL 보정)")
            check(core["vcardEmpty"]["ok"] is False, "vCard 이름 없으면 거부")
            check(core["vcardBadMail"]["ok"] is False and core["vcardBadMail"]["code"] == "invalid", "vCard 이메일 형식 오류 안내")
            expected_mail = "mailto:test@example.com?subject=" + js_quote("안녕 & 문의") + "&body=" + js_quote("첫 줄\n둘째 줄")
            check(core["mail"]["payload"] == expected_mail, f"mailto 페이로드 UTF-8 인코딩 ({core['mail']['payload'][:60]}…)")
            check(core["mailBad"]["ok"] is False and core["mailBad"]["code"] == "invalid", "이메일 형식 오류 거부")
            check(core["tel"]["payload"] == "tel:01012345678", f"tel 페이로드 ({core['tel']['payload']})")
            check(core["telPlus"]["payload"] == "tel:+821012345678", f"tel + 국제번호 유지 ({core['telPlus']['payload']})")
            check(core["sms"]["payload"] == "SMSTO:01012345678:문의드립니다: 감사합니다", "SMSTO 페이로드 (콜론 포함 메시지 보존)")
            check(core["textBare"]["payload"] == "https://modudot.com" and core["textBare"]["kind"] == "url", "스킴 없는 주소 https:// 자동")
            check(core["textBareOff"]["payload"] == "modudot.com", "자동 https 옵션 끄면 원문 유지")
            check(core["textUrl"]["payload"] == "https://modudot.com/a?b=1", "이미 https:// 주소는 그대로")
            check(core["textKo"]["kind"] == "text" and core["textKo"]["payload"] == "안녕하세요 👋", "일반 텍스트(한글·이모지) 유지")
            check(abs(core["crBW"] - 21) < 0.01, f"흑백 대비 21:1 ({core['crBW']})")
            check(core["crLow"]["level"] == "danger" and any(x["code"] == "low_contrast" for x in core["crLow"]["problems"]), "저대비(#ddd/흰색) danger 경고")
            check(core["crMid"]["level"] == "warn" and any(x["code"] == "mid_contrast" for x in core["crMid"]["problems"]), "중간 대비(#888/흰색) warn 경고")
            check(core["inv"]["inverted"] is True and any(x["code"] == "inverted" for x in core["inv"]["problems"]), "반전 색상(inverted) 경고")
            check(core["okColors"]["level"] == "ok" and core["okColors"]["problems"] == [], "네이비/흰색은 경고 없음")
            check(core["qw0"] and core["qw0"]["code"] == "quiet_zone" and core["qw2"] and core["qw4"] is None, "여백 0·2칸 경고, 4칸 정상")
            s = core["san1"]
            check(s and "/" not in s and "<" not in s and ">" not in s and "\u202e" not in s and ".." not in s, f"파일명 sanitizer ({s})")
            check(core["san2"] == "fallback", "빈 파일명 fallback")
            check(core["dlName"] == "qr-wifi-512px.png", f"다운로드 파일명 ({core['dlName']})")
            check(core["cardName"].startswith("wifi-card-") and core["cardName"].endswith(".png") and "/" not in core["cardName"], f"카드 파일명 ({core['cardName']})")
            check(core["cardNameBad"] == "wifi-card-network.png" or "/" not in core["cardNameBad"], f"위험 SSID 카드 파일명 ({core['cardNameBad']})")
            check(core["long"]["ok"] and core["long2"]["ok"] and core["long2"]["version"] > core["long"]["version"] >= 8,
                  f"긴 URL 자동 버전 확장 (v{core['long']['version']} → v{core['long2']['version']})")
            check(core["long2"]["count"] == 17 + 4 * core["long2"]["version"], "모듈 수 = 17 + 4×버전")
            check(core["overflow"]["ok"] is False and core["overflow"]["code"] == "overflow", "최대 용량 초과 시 overflow 안내")
            check(core["ko"]["ok"] and core["ko"]["bytes"] == 6, "한글 UTF-8 바이트 수 계산 (안녕=6)")
            check(core["layout"]["size"] == 481 and core["layout"]["cell"] == 13 and core["layout"]["total"] == 37,
                  f"정수 픽셀 배율 레이아웃 29모듈+여백4 → 481px ({core['layout']})")
            check(core["maxBytes"] == [2953, 2331, 1663, 1273], "버전 40 바이트 용량 표")
            fold = core["fold"]
            fold_lines = fold.split("\r\n")
            check(len(fold_lines) > 1 and all(l.startswith(" ") for l in fold_lines[1:]) and
                  all(len(l.encode("utf-8")) <= 75 for l in fold_lines), f"vCard 75옥텟 줄 접기 ({len(fold_lines)}줄)")
            check("".join([fold_lines[0]] + [l[1:] for l in fold_lines[1:]]) == "ORG:" + "가나다라마바사" * 6, "줄 접기 내용 보존")

            print("== 3. URL / 텍스트 탭 — 생성 · 다운로드 · 디코딩 역검증 ==")
            act(page, lambda: page.fill("#url-text", "modudot.com"))
            check(payload_text(page) == "https://modudot.com", "스킴 없는 주소에 https:// 자동 붙이기 (UI)")
            act(page, lambda: page.uncheck("#url-auto-https"))
            check(payload_text(page) == "modudot.com", "자동 https 해제 시 원문 (UI)")
            act(page, lambda: page.check("#url-auto-https"))
            act(page, lambda: page.fill("#url-text", "https://"))
            check("불완전" in warnings_text(page) and payload_text(page) == "https://", "스킴만 있는 https:// → 불완전 URL 경고(생성은 허용)")
            act(page, lambda: page.fill("#url-text", "http://exa mple.com/한글"))
            check("공백" in warnings_text(page), "공백 포함 http:// 주소 → 경고")
            act(page, lambda: page.fill("#url-text", "javascript:alert(1)"))
            check("위험한 주소" in warnings_text(page) and page.locator("#qr-warnings .warn-line.danger").count() >= 1, "javascript: 주소 → danger 경고")
            act(page, lambda: page.fill("#url-text", "안녕하세요 그냥 텍스트입니다"))
            check(warnings_text(page).find("주소") == -1, "일반 텍스트 입력은 경고 없음(허용)")
            act(page, lambda: page.fill("#url-text", "modudot.com"))

            long_url = "https://example.com/search?q=" + "가나다" * 25 + "&lang=ko"
            act(page, lambda: page.fill("#url-text", long_url))
            check(payload_text(page) == long_url, "긴 한글 포함 URL 페이로드 일치")
            m = re.search(r"QR 버전 (\d+)", qr_info(page))
            check(bool(m) and int(m.group(1)) >= 6, f"긴 URL 버전 자동 확장 ({qr_info(page)})")
            name, png_path = click_download(page, "#dl-png", "url-long")
            decoded = decode_qr(png_path)
            m = re.search(r"출력 (\d+)×(\d+)px", qr_info(page))
            check(bool(m) and name == f"qr-url-{m.group(1)}px.png", f"PNG 파일명이 실제 출력 픽셀 크기와 일치 ({name} / 표시 {m.group(1) if m else '?'}px)")
            check(decoded == long_url, f"PNG 디코딩 역검증 일치 ({len(decoded)}자 / 원문 {len(long_url)}자)")
            check(bool(m) and png_size(png_path) == (int(m.group(1)), int(m.group(2))),
                  f"PNG 실제 크기 == 파일명 == 표시 크기 {png_size(png_path)}")

            name, svg_path = click_download(page, "#dl-svg", "url-long")
            svg_text = svg_path.read_text(encoding="utf-8")
            ok_svg = False
            try:
                root_el = ET.fromstring(svg_text)
                ns = "{http://www.w3.org/2000/svg}"
                vb = root_el.attrib.get("viewBox", "")
                rects = root_el.findall(ns + "rect")
                paths = root_el.findall(ns + "path")
                ok_svg = (root_el.tag == ns + "svg" and vb.startswith("0 0 ") and len(rects) == 1 and len(paths) == 1
                          and rects[0].attrib.get("fill") == "#ffffff" and paths[0].attrib.get("fill") == "#000000"
                          and paths[0].attrib.get("d", "").startswith("M") and root_el.attrib.get("width") == m.group(1)
                          and root_el.attrib.get("shape-rendering") == "crispEdges")
            except Exception as exc:
                console_errors.append(f"svg parse: {exc}")
            check(name == f"qr-url-{m.group(1)}px.svg" and ok_svg, f"SVG 다운로드·구조 검증 ({name}, {len(svg_text)}바이트)")
            check("<script" not in svg_text.lower() and "onload" not in svg_text.lower(), "SVG에 스크립트·이벤트 없음")
            check("<title>QR 코드 — 모두닷 QR 툴</title>" in svg_text and "modudot QR 툴" not in svg_text, "SVG <title> 모두닷 표기 통일")

            # 클립보드 이미지 복사
            page.click("#copy-img")
            try:
                page.wait_for_function("() => /클립보드/.test(document.getElementById('copy-status').textContent || '')", timeout=6000)
            except Exception:
                pass
            status = page.locator("#copy-status").inner_text()
            clip_size = page.evaluate(
                """async () => {
                    try {
                        const items = await navigator.clipboard.read();
                        for (const it of items) {
                            if (it.types.includes('image/png')) {
                                const b = await it.getType('image/png');
                                return b.size;
                            }
                        }
                        return 0;
                    } catch (e) { return -1; }
                }"""
            )
            check("클립보드에 복사" in status and isinstance(clip_size, int) and clip_size > 1000,
                  f"이미지 클립보드 복사 ({status[:24]}…, clipboard png {clip_size}B)")

            # 빈 입력 · 용량 초과
            act(page, lambda: page.fill("#url-text", ""))
            check(page.locator("#qr-empty").is_visible() and "링크(URL)나 텍스트를 입력해 주세요" in page.locator("#qr-empty").inner_text(),
                  "빈 입력 시 안내 문구")
            check(page.locator("#dl-png").is_disabled() and page.locator("#dl-svg").is_disabled() and page.locator("#copy-img").is_disabled(),
                  "빈 입력 시 다운로드·복사 비활성")
            act(page, lambda: page.select_option("#qr-ecc", "H"))
            act(page, lambda: page.fill("#url-text", "A" * 1300))
            check(page.locator("#qr-empty").is_visible() and "너무 깁니다" in page.locator("#qr-empty").inner_text(),
                  f"최대 용량 초과 안내 ({page.locator('#qr-empty').inner_text()[:40]}…)")
            check(page.locator("#dl-png").is_disabled(), "용량 초과 시 다운로드 비활성")
            act(page, lambda: page.select_option("#qr-ecc", "M"))
            act(page, lambda: page.fill("#url-text", "https://modudot.com/"))
            check(page.locator("#qr-preview").is_visible(), "정상 입력 복귀 시 미리보기 표시")

            print("== 4. Wi-Fi 카드 탭 — 한글 SSID · 이스케이프 · 카드 PNG 디코딩 ==")
            act(page, lambda: page.click("#tab-wifi"))
            check(page.locator("#panel-wifi").is_visible() and page.locator("#panel-url").is_hidden(), "Wi-Fi 탭 전환")
            check(page.locator("#qr-empty").is_visible() and "SSID" in page.locator("#qr-empty").inner_text(), "SSID 입력 전 안내")
            check(page.locator("#wifi-card-block").is_visible() and page.locator("#dl-card").is_disabled(), "Wi-Fi 카드 영역 표시·저장 비활성")
            check(page.locator("#card-empty").is_visible(), "SSID 입력 전 카드 안내 표시")
            check(page.locator("#wifi-card-title").input_value() == "" and page.locator("#wifi-card-subtitle").input_value() == "",
                  "Wi-Fi 카드 제목·부제 기본 공백 (샘플 문구 미리 채움 없음)")
            check(page.locator("#wifi-card-title").get_attribute("placeholder") == "예: Wi-Fi 접속 안내"
                  and page.locator("#wifi-card-subtitle").get_attribute("placeholder") == "예: 휴대폰 카메라로 QR을 비춰 주세요", "Wi-Fi 카드 문구 placeholder 유지")

            act(page, lambda: page.fill("#wifi-ssid", "우리집 Wi-Fi;5G"))
            act(page, lambda: page.fill("#wifi-password", "비밀번호:1234!"))
            act(page, lambda: page.check("#wifi-hidden"))
            wifi_expected = "WIFI:T:WPA;S:우리집 Wi-Fi\\;5G;P:비밀번호\\:1234!;H:true;;"
            check(payload_text(page) == wifi_expected, f"Wi-Fi 페이로드 (한글 SSID·; : 이스케이프·숨김) {payload_text(page)!r}")
            check(page.locator("#qr-preview").is_visible() and page.locator("#wifi-card-preview").is_visible(), "Wi-Fi QR·카드 미리보기 표시")
            check(not page.locator("#dl-card").is_disabled(), "카드 PNG 저장 버튼 활성")
            blank_card = page.evaluate("() => document.getElementById('wifi-card-preview').toDataURL()")
            act(page, lambda: page.fill("#wifi-card-title", "Wi-Fi 접속 안내"))
            check(page.evaluate("() => document.getElementById('wifi-card-preview').toDataURL()") == blank_card,
                  "카드 제목을 비워 두면 기본 제목 'Wi-Fi 접속 안내'로 카드가 그려짐")
            act(page, lambda: page.fill("#wifi-card-title", ""))
            check(page.locator("#wifi-card-title").input_value() == "", "카드 제목 다시 비움")

            wifi_payload = wifi_expected
            name, wifi_png = click_download(page, "#dl-png", "wifi")
            decoded = decode_qr(wifi_png)
            wm = re.search(r"출력 (\d+)×", qr_info(page))
            check(bool(wm) and name == f"qr-wifi-{wm.group(1)}px.png" and png_size(wifi_png)[0] == int(wm.group(1)), f"Wi-Fi QR PNG 파일명 == 실제 크기 ({name})")
            check(decoded == wifi_payload, f"Wi-Fi QR PNG 디코딩 역검증(한글 SSID) 일치 {decoded!r}")
            check("우리집 Wi-Fi\\;5G" in decoded and "\\;" in decoded and "\\:" in decoded, "디코딩 결과에 한글 SSID·이스케이프 보존")

            name, card_path = click_download(page, "#dl-card", "card")
            check(name.startswith("wifi-card-") and name.endswith(".png"), f"카드 PNG 파일명 ({name})")
            check(png_size(card_path) == (1200, 1600), f"카드 PNG 해상도 1200×1600 ({png_size(card_path)})")
            card_decoded = decode_qr(card_path, crop=(120, 330, 1080, 1060))
            check(card_decoded == wifi_payload, f"카드 PNG 안 QR 디코딩 일치 {card_decoded!r}")
            check(card_path.stat().st_size > 20000, f"카드 PNG 용량 ({card_path.stat().st_size}B)")
            shutil.copyfile(card_path, VERIFY / "qrtool-wifi-card-export.png")

            # 카드 제목 변경 → 카드 이미지 변화
            before = page.evaluate("() => document.getElementById('wifi-card-preview').toDataURL().length")
            act(page, lambda: page.fill("#wifi-card-title", "매장 무료 Wi-Fi"))
            after = page.evaluate("() => document.getElementById('wifi-card-preview').toDataURL().length")
            check(before != after, "카드 제목 변경 시 카드 미리보기 갱신")

            # 숨김 해제 · 개방 네트워크 · WEP
            act(page, lambda: page.uncheck("#wifi-hidden"))
            check(payload_text(page) == "WIFI:T:WPA;S:우리집 Wi-Fi\\;5G;P:비밀번호\\:1234!;;", "숨김 해제 시 H:true 제거")
            act(page, lambda: page.select_option("#wifi-security", "nopass"))
            check(payload_text(page) == "WIFI:T:nopass;S:우리집 Wi-Fi\\;5G;;", "개방 네트워크는 비밀번호 생략")
            check(page.locator("#wifi-password").is_disabled(), "개방 네트워크 선택 시 비밀번호 입력 비활성")
            act(page, lambda: page.select_option("#wifi-security", "WEP"))
            check(payload_text(page) == "WIFI:T:WEP;S:우리집 Wi-Fi\\;5G;P:비밀번호\\:1234!;;", "WEP 페이로드")
            act(page, lambda: page.select_option("#wifi-security", "WPA"))
            act(page, lambda: page.fill("#wifi-password", "123"))
            check("8자 이상" in warnings_text(page), "짧은 WPA 비밀번호 경고")
            act(page, lambda: page.fill("#wifi-password", "비밀번호:1234!"))
            check("8자 이상" not in warnings_text(page), "정상 비밀번호에서 경고 해소")

            # Wi-Fi 카드 스크린샷 (데스크톱 뷰포트를 길게)
            act(page, lambda: page.fill("#wifi-card-title", "매장 무료 Wi-Fi"))
            act(page, lambda: page.check("#wifi-hidden"))
            page.set_viewport_size({"width": 1280, "height": 1180})
            page.evaluate("() => window.scrollTo(0, document.getElementById('tool').getBoundingClientRect().top + window.scrollY - 72)")
            page.wait_for_timeout(150)
            page.screenshot(path=str(VERIFY / "qrtool-wifi-card.png"))
            page.set_viewport_size({"width": 1280, "height": 900})
            page.evaluate("() => window.scrollTo(0, 0)")

            print("== 5. 명함(vCard) 탭 ==")
            act(page, lambda: page.click("#tab-vcard"))
            act(page, lambda: page.fill("#vcard-name", "홍길동"))
            act(page, lambda: page.fill("#vcard-org", "예시주식회사"))
            act(page, lambda: page.fill("#vcard-title", "기획팀, 팀장"))
            act(page, lambda: page.fill("#vcard-tel", "010-1234-5678"))
            act(page, lambda: page.fill("#vcard-email", "hong.gildong@example.com"))
            act(page, lambda: page.fill("#vcard-url", "modudot.com"))
            vcard_expected = (
                "BEGIN:VCARD\r\nVERSION:3.0\r\nN:;홍길동;;;\r\nFN:홍길동\r\nORG:예시주식회사\r\n"
                "TITLE:기획팀\\, 팀장\r\nTEL;TYPE=CELL:010-1234-5678\r\nEMAIL;TYPE=INTERNET:hong.gildong@example.com\r\n"
                "URL:https://modudot.com\r\nEND:VCARD\r\n"
            )
            check(norm_nl(payload_text(page)) == norm_nl(vcard_expected), "vCard 3.0 페이로드 (UI)")
            name, vc_png = click_download(page, "#dl-png", "vcard")
            decoded = decode_qr(vc_png)
            vm = re.search(r"출력 (\d+)×", qr_info(page))
            check(bool(vm) and name == f"qr-vcard-{vm.group(1)}px.png" and png_size(vc_png)[0] == int(vm.group(1)), f"vCard PNG 파일명 == 실제 크기 ({name})")
            check(norm_nl(decoded) == norm_nl(vcard_expected), f"vCard PNG 디코딩 역검증 일치 ({len(decoded)}자)")
            check("BEGIN:VCARD" in decoded and "END:VCARD" in decoded and "FN:홍길동" in decoded, "디코딩 결과에 vCard 구조·한글 이름")
            act(page, lambda: page.fill("#vcard-name", ""))
            check("이름을 입력해 주세요" in page.locator("#qr-empty").inner_text(), "vCard 이름 없을 때 안내")
            act(page, lambda: page.fill("#vcard-name", "홍길동"))

            print("== 6. 이메일 · 전화 · SMS 탭 ==")
            act(page, lambda: page.click("#tab-contact"))
            check(page.locator("#contact-email-fields").is_visible() and page.locator("#contact-tel-fields").is_hidden(), "기본 이메일 입력 표시")
            act(page, lambda: page.fill("#contact-email-to", "test@example.com"))
            act(page, lambda: page.fill("#contact-email-subject", "안녕 & 문의"))
            act(page, lambda: page.fill("#contact-email-body", "첫 줄\n둘째 줄"))
            mail_expected = "mailto:test@example.com?subject=" + js_quote("안녕 & 문의") + "&body=" + js_quote("첫 줄\n둘째 줄")
            check(payload_text(page) == mail_expected, "mailto 페이로드 (UI)")
            name, mail_png = click_download(page, "#dl-png", "email")
            decoded = decode_qr(mail_png)
            em = re.search(r"출력 (\d+)×", qr_info(page))
            check(bool(em) and name == f"qr-email-{em.group(1)}px.png" and decoded == mail_expected, f"이메일 QR 디코딩·파일명 일치 ({name})")
            act(page, lambda: page.fill("#contact-email-to", "a?b@x.com"))
            check("이메일 주소 형식" in page.locator("#qr-empty").inner_text() and page.locator("#dl-png").is_disabled(), "이메일 주소에 ? 쿼리 구분자 포함 시 거부 (a?b@x.com)")
            act(page, lambda: page.fill("#contact-email-to", "test+tag@example.com"))
            check(not page.locator("#dl-png").is_disabled() and payload_text(page).split("?")[0] == "mailto:test+tag@example.com", "정상 이메일(test+tag@example.com)은 허용")
            act(page, lambda: page.fill("#contact-email-to", "test@example.com"))

            act(page, lambda: page.click('label.seg-item:has(input[value="tel"])'))
            check(page.locator("#contact-tel-fields").is_visible() and page.locator("#contact-email-fields").is_hidden(), "전화 유형 전환")
            act(page, lambda: page.fill("#contact-tel-phone", "010-1234-5678"))
            check(payload_text(page) == "tel:01012345678", "tel 페이로드 (UI)")
            name, tel_png = click_download(page, "#dl-png", "tel")
            decoded = decode_qr(tel_png)
            tm = re.search(r"출력 (\d+)×", qr_info(page))
            check(bool(tm) and name == f"qr-tel-{tm.group(1)}px.png" and decoded == "tel:01012345678", f"전화 QR 디코딩·파일명 일치 ({name}, {decoded!r})")

            act(page, lambda: page.click('label.seg-item:has(input[value="sms"])'))
            check(page.locator("#contact-sms-fields").is_visible() and page.locator("#contact-tel-fields").is_hidden(), "SMS 유형 전환")
            act(page, lambda: page.fill("#contact-sms-phone", "010-1234-5678"))
            act(page, lambda: page.fill("#contact-sms-message", "문의드립니다: 감사합니다"))
            sms_expected = "SMSTO:01012345678:문의드립니다: 감사합니다"
            check(payload_text(page) == sms_expected, "SMSTO 페이로드 (UI)")
            name, sms_png = click_download(page, "#dl-png", "sms")
            decoded = decode_qr(sms_png)
            sm = re.search(r"출력 (\d+)×", qr_info(page))
            check(bool(sm) and name == f"qr-sms-{sm.group(1)}px.png" and decoded == sms_expected, f"SMS QR 디코딩·파일명 일치 ({name}, {decoded!r})")

            print("== 7. 디자인 설정 — 크기·여백·복원 수준·색상 경고 ==")
            act(page, lambda: page.click("#tab-url"))
            check(page.locator("#contact-sms-fields").is_hidden(), "숨겨진 탭 패널은 비표시")

            versions = {}
            for level in ["L", "M", "Q", "H"]:
                act(page, lambda lv=level: page.select_option("#qr-ecc", lv))
                mm = re.search(r"QR 버전 (\d+)", qr_info(page))
                versions[level] = int(mm.group(1)) if mm else -1
                check(f"오류 복원 {level}" in qr_info(page), f"오류 복원 {level} 표시")
            check(versions["H"] > versions["L"] and versions["M"] >= versions["L"], f"복원 수준별 버전 차이 L/M/Q/H = {versions}")
            act(page, lambda: page.select_option("#qr-ecc", "M"))

            # 크기 1024 · 2048
            act(page, lambda: page.select_option("#qr-size", "1024"))
            m = re.search(r"출력 (\d+)×(\d+)px", qr_info(page))
            name, big_png = click_download(page, "#dl-png", "url-1024")
            check(name == f"qr-url-{m.group(1)}px.png" and png_size(big_png) == (int(m.group(1)), int(m.group(2))) and png_size(big_png)[0] <= 1024,
                  f"1024px PNG 파일명·크기 {name} {png_size(big_png)} == 표시 {m.group(1)}")
            check(decode_qr(big_png) == "https://modudot.com/", "1024px PNG 디코딩 일치")
            act(page, lambda: page.select_option("#qr-size", "2048"))
            name, huge_png = click_download(page, "#dl-png", "url-2048")
            check(name == f"qr-url-{png_size(huge_png)[0]}px.png" and 1900 <= png_size(huge_png)[0] <= 2048, f"2048px PNG 파일명 == 실제 크기 ({name}) {png_size(huge_png)}")
            act(page, lambda: page.select_option("#qr-size", "256"))
            name, small_png = click_download(page, "#dl-png", "url-256")
            check(name == f"qr-url-{png_size(small_png)[0]}px.png" and png_size(small_png)[0] <= 256, f"256px PNG 파일명 == 실제 크기 ({name}) {png_size(small_png)}")
            check(decode_qr(small_png) == "https://modudot.com/", "256px PNG 디코딩 일치")
            act(page, lambda: page.select_option("#qr-size", "512"))

            # 여백
            act(page, lambda: page.select_option("#qr-quiet", "0"))
            check("여백(Quiet zone)이 0칸" in warnings_text(page), "여백 0칸 경고 표시")
            act(page, lambda: page.select_option("#qr-quiet", "2"))
            check("여백(Quiet zone)이 2칸" in warnings_text(page), "여백 2칸 경고 표시")
            act(page, lambda: page.select_option("#qr-quiet", "8"))
            check("여백(Quiet zone)" not in warnings_text(page) and "여백 8칸" in qr_info(page), "여백 8칸 정상·정보 표시")
            act(page, lambda: page.select_option("#qr-quiet", "4"))

            # 색상 경고
            set_color(page, "#qr-fg", "#dddddd")
            wait_render(page)
            check(page.locator("#qr-fg-hex").inner_text() == "#dddddd", "전경색 hex 표시 갱신")
            check("대비가 너무 낮습니다" in warnings_text(page), "저대비 전경색 경고")
            check(page.locator("#qr-warnings .warn-line.danger").count() >= 1, "저대비 경고 danger 스타일")
            set_color(page, "#qr-fg", "#888888")
            wait_render(page)
            check("대비가 낮은 편입니다" in warnings_text(page), "중간 대비 경고")
            set_color(page, "#qr-fg", "#ffffff")
            set_color(page, "#qr-bg", "#000000")
            wait_render(page)
            check("반전 색상" in warnings_text(page), "반전 색상 경고")
            act(page, lambda: page.click("#btn-reset-color"))
            check(page.locator("#qr-fg").input_value() == "#000000" and page.locator("#qr-bg").input_value() == "#ffffff", "기본 색상 복원")
            check("대비" not in warnings_text(page) and "반전" not in warnings_text(page), "기본 색상에서 경고 없음")
            act(page, lambda: page.click("#btn-swap-color"))
            check(page.locator("#qr-fg").input_value() == "#ffffff" and page.locator("#qr-bg").input_value() == "#000000", "전경·배경 바꾸기")
            act(page, lambda: page.click("#btn-reset-color"))

            # 커스텀 색 SVG
            set_color(page, "#qr-fg", "#0b2545")
            wait_render(page)
            check("대비" not in warnings_text(page), "네이비 전경은 경고 없음")
            name, color_svg = click_download(page, "#dl-svg", "color")
            color_svg_text = color_svg.read_text(encoding="utf-8")
            check('fill="#0b2545"' in color_svg_text and 'fill="#ffffff"' in color_svg_text, "SVG에 사용자 지정 색 반영")
            set_color(page, "#qr-fg", "#000000")
            wait_render(page)

            print("== 8. 외부 페이지 링크 · 정적 페이지 ==")
            page.goto(f"{base}/about.html", wait_until="load")
            check(page.locator("#modudot-menu-life a").all_text_contents() == ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"],
                  "about.html: 서비스 메뉴 3그룹 9개")
            ext_links = page.evaluate(
                """() => Array.from(document.querySelectorAll('a[target="_blank"]')).map(a => a.rel)""")
            check(all("noopener" in r and "noreferrer" in r for r in ext_links), f"about.html: _blank 링크 rel 위생 ({len(ext_links)}개)")
            for pg in ["privacy.html", "terms.html"]:
                page.goto(f"{base}/{pg}", wait_until="load")
                check(page.locator("h1").count() == 1 and page.locator(".prose").count() == 1, f"{pg}: 본문 렌더링")
                ov = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth")
                check(ov, f"{pg}: 1280px 가로 넘침 없음")
            page.goto(f"{base}/does-not-exist.html", wait_until="load")
            check("404" in page.content(), "404.html 응답")
            page.goto(f"{base}/index.html", wait_until="load")

            # ================= 신규 3종: 포스터 · 일괄 QR · 판독기 =================
            print("== 8-2. QR 포스터 만들기 (poster.html) ==")
            page.goto(f"{base}/poster.html", wait_until="load")
            page.wait_for_function("() => !!document.documentElement.dataset.posterState")
            page.wait_for_function("() => !!document.getElementById('cookieNoticeOk')", timeout=5000)
            page.evaluate("() => { const b = document.getElementById('cookieNoticeOk'); if (b) b.click(); }")
            check(page.title().startswith("QR 포스터 만들기"), f"poster: title ({page.title()[:30]}…)")
            check(page.locator("#poster-title").input_value() == "" and page.locator("#poster-url").input_value() == "", "poster: 기본 입력칸 공백")
            check(page.locator("#poster-empty").is_visible() and page.locator("#poster-preview").is_hidden()
                  and page.locator("#poster-print").is_disabled() and page.locator("#poster-download").is_disabled(),
                  "poster: 빈 상태 안내·미리보기 숨김·버튼 비활성")
            page.click("#poster-sample")
            page.wait_for_function("() => document.documentElement.dataset.posterState === 'ok'")
            check(page.locator("#poster-preview").is_visible() and page.locator("#poster-empty").is_hidden(), "poster: 예시 넣기 → 미리보기 표시")
            pinfo = page.locator("#poster-info").inner_text()
            check("A4" in pinfo and "300dpi" in pinfo and "2480×3508px" in pinfo and "QR" in pinfo and "mm" in pinfo, f"poster: A4 정보 표시 {pinfo}")
            pcs = page.evaluate("() => { const c = document.getElementById('poster-preview'); return [c.width, c.height]; }")
            check(pcs == [2480, 3508], f"poster: A4 캔버스 300dpi 크기 {pcs}")
            pname, poster_png = click_download(page, "#poster-download", "poster-a4")
            check(pname.startswith("qr-poster-a4-") and pname.endswith(".png") and png_size(poster_png) == (2480, 3508),
                  f"poster: A4 PNG 파일명·크기 {pname} {png_size(poster_png)}")
            check(decode_qr(poster_png) == "https://example.com/store", "poster: A4 PNG 안의 QR 디코딩 일치")
            page.select_option("#poster-paper", "a5")
            page.wait_for_timeout(200)
            pinfo5 = page.locator("#poster-info").inner_text()
            check("A5" in pinfo5 and "1748×2480px" in pinfo5, f"poster: A5 전환 정보 {pinfo5}")
            pname5, poster_a5 = click_download(page, "#poster-download", "poster-a5")
            check(pname5.startswith("qr-poster-a5-") and png_size(poster_a5) == (1748, 2480) and decode_qr(poster_a5) == "https://example.com/store",
                  f"poster: A5 PNG 크기·디코딩 {pname5} {png_size(poster_a5)}")
            page.select_option("#poster-template", "band")
            page.wait_for_timeout(150)
            check(page.evaluate("() => document.documentElement.dataset.posterTemplate") == "band", "poster: 컬러 밴드 템플릿 선택")
            page.click('.swatch[data-color="#0e9f6e"]')
            page.wait_for_timeout(150)
            check(page.locator("#poster-accent-hex").inner_text() == "#0e9f6e" and page.locator("#poster-accent").input_value() == "#0e9f6e", "poster: 강조색 스와치 선택")
            page.select_option("#poster-template", "dark")
            page.wait_for_timeout(150)
            check(page.evaluate("() => document.documentElement.dataset.posterTemplate") == "dark", "poster: 딥 네이비 템플릿 선택")
            page.select_option("#poster-paper", "a4")
            page.check('input[name="poster-type"][value="wifi"]')
            page.wait_for_timeout(150)
            check(page.locator("#poster-wifi-fields").is_visible() and page.locator("#poster-url-fields").is_hidden(), "poster: Wi-Fi 내용 유형 전환")
            page.fill("#poster-wifi-ssid", "우리집 Wi-Fi;5G")
            page.fill("#poster-wifi-password", "pass;1234")
            page.wait_for_timeout(200)
            check(page.evaluate("() => document.documentElement.dataset.posterState") == "ok" and "버전" in page.locator("#poster-info").inner_text(),
                  "poster: Wi-Fi QR 포스터 생성")
            page.check('input[name="poster-type"][value="url"]')
            page.fill("#poster-url", "javascript:alert(1)")
            page.wait_for_timeout(200)
            check("위험한 주소" in page.locator("#poster-warnings").inner_text(), "poster: 위험한 주소 형식 경고")
            page.fill("#poster-url", "https://example.com/store")
            page.wait_for_timeout(200)
            page.evaluate("() => { window.__printCalled = false; window.print = () => { window.__printCalled = true; }; }")
            page.click("#poster-print")
            page.wait_for_timeout(250)
            check(page.evaluate("() => window.__printCalled === true") and
                  page.evaluate("() => document.getElementById('poster-print-img').src.indexOf('data:image/png') === 0"),
                  "poster: 인쇄 버튼 → 인쇄 전용 이미지 준비·window.print 호출")
            check("@page { size: A4 portrait; margin: 0; }" in page.evaluate("() => document.getElementById('poster-page-style').textContent"),
                  "poster: @page A4 세로·여백 0 지정")
            page.emulate_media(media="print")
            page.wait_for_timeout(150)
            pr = page.evaluate("""() => {
                const root = document.getElementById('poster-print-root');
                const img = document.getElementById('poster-print-img').getBoundingClientRect();
                return { root: getComputedStyle(root).display, main: getComputedStyle(document.querySelector('main')).display,
                         header: getComputedStyle(document.querySelector('.site-header')).display, w: Math.round(img.width), h: Math.round(img.height) };
            }""")
            check(pr["root"] == "block" and pr["main"] == "none" and pr["header"] == "none" and pr["w"] > 0 and pr["h"] > pr["w"],
                  f"poster: @media print에서 포스터만 표시 {pr}")
            page.emulate_media(media="screen")
            check(page.locator("main").is_visible() and page.locator("#poster-print-root").is_hidden(), "poster: 화면 복귀 시 원래 화면·인쇄 영역 숨김")
            page.click("#poster-clear")
            page.wait_for_timeout(150)
            check(page.evaluate("() => document.documentElement.dataset.posterState") == "empty" and page.locator("#poster-empty").is_visible(), "poster: 비우기 → 빈 상태")

            print("== 8-3. CSV·텍스트 일괄 QR (bulk.html) ==")
            page.goto(f"{base}/bulk.html", wait_until="load")
            page.wait_for_function("() => !!document.documentElement.dataset.bulkState")
            check(page.title().startswith("CSV·텍스트 일괄 QR"), f"bulk: title ({page.title()[:30]}…)")
            check(page.locator("#bulk-input").input_value() == "" and page.locator("#bulk-empty").is_visible()
                  and page.locator("#bulk-download").is_disabled() and page.locator("#bulk-summary").inner_text().strip() == "",
                  "bulk: 기본 빈 상태·다운로드 비활성")
            page.click("#bulk-sample")
            page.wait_for_function("() => document.documentElement.dataset.bulkValid === '3'")
            summary = page.locator("#bulk-summary").inner_text()
            check("생성 가능 3건" in summary and "오류 0건" in summary and "머리글 1줄은 건너뜀" in summary, f"bulk: 예시 요약 {summary}")
            check(page.locator("#bulk-grid .bulk-item").count() == 3 and page.locator("#bulk-grid .bulk-item canvas").count() == 3, "bulk: 썸네일 3개")
            bnames = page.locator("#bulk-grid .bulk-item strong").all_text_contents()
            check(bnames == ["매장-안내.png", "테이블-1번.png", "qr-003.png"], f"bulk: 자동 파일명·예시 표시 {bnames}")
            page.fill("#bulk-input", "이름,내용\n가게 안내,https://example.com/store\n빈항목,\n위험,javascript:alert(1)\n중복,https://example.com/a\n중복,https://example.com/b")
            page.wait_for_function("() => document.documentElement.dataset.bulkValid === '3' && document.documentElement.dataset.bulkErrors === '2'")
            errs_text = page.locator("#bulk-errors").inner_text()
            check("내용이 비어 있습니다" in errs_text and "위험한 주소" in errs_text, f"bulk: 오류 건수·사유 표시 {errs_text!r}")
            bnames2 = page.locator("#bulk-grid .bulk-item strong").all_text_contents()
            check(bnames2 == ["가게-안내.png", "중복.png", "중복-2.png"], f"bulk: 중복 파일명 -2 처리 {bnames2}")
            zname, bulk_zip = click_download(page, "#bulk-download", "bulk")
            check(zname == "qr-bulk-3.zip" and bulk_zip.stat().st_size > 5000, f"bulk: ZIP 다운로드 {zname} {bulk_zip.stat().st_size}bytes")
            with zipfile.ZipFile(bulk_zip) as zf:
                znames = zf.namelist()
                check(zf.testzip() is None and znames == ["가게-안내.png", "중복.png", "중복-2.png"], f"bulk: ZIP 무결성·파일명 {znames}")
                first = TMP / "bulk-first.png"
                first.write_bytes(zf.read("가게-안내.png"))
                check(Image.open(io.BytesIO(zf.read("중복-2.png"))).format == "PNG" and png_size(first)[0] <= 512 and png_size(first)[0] >= 400,
                      f"bulk: ZIP 안 PNG 해상도 {png_size(first)}")
                check(decode_qr(first) == "https://example.com/store", "bulk: ZIP 안 QR 디코딩 일치")
            check("ZIP 파일을 저장했습니다" in page.locator("#bulk-status").inner_text(), "bulk: ZIP 저장 상태 문구")
            csv_file = TMP / "bulk-list.csv"
            csv_file.write_text("name,content\n파일1,https://example.com/file1\n파일2,https://example.com/file2\n", encoding="utf-8")
            page.set_input_files("#bulk-file", str(csv_file))
            page.wait_for_function("() => document.documentElement.dataset.bulkValid === '2' && document.documentElement.dataset.bulkErrors === '0'")
            check("생성 가능 2건" in page.locator("#bulk-summary").inner_text() and "list.csv" in page.locator("#bulk-file-name").inner_text(),
                  f"bulk: CSV 파일 업로드 → 입력칸 채움 ({page.locator('#bulk-file-name').inner_text()})")
            page.fill("#bulk-input", "example.com/nohttps")
            page.uncheck("#bulk-auto-https")
            page.wait_for_timeout(300)
            check(page.locator("#bulk-grid .bulk-item span").first.inner_text() == "example.com/nohttps", "bulk: https 자동 붙이기 끔 → 원문 유지")
            page.check("#bulk-auto-https")
            page.wait_for_timeout(300)
            check(page.locator("#bulk-grid .bulk-item span").first.inner_text() == "https://example.com/nohttps", "bulk: https 자동 붙이기 켬")
            many = "\n".join(f"항목 {i},https://example.com/{i}" for i in range(1, 206))
            page.fill("#bulk-input", many)
            page.wait_for_function("() => document.documentElement.dataset.bulkValid === '200' && document.documentElement.dataset.bulkErrors === '5'", timeout=15000)
            check("최대 200건을 넘어 5건은 제외" in page.locator("#bulk-errors").inner_text(), "bulk: 최대 200건 초과 5건 오류 처리")
            check(page.locator("#bulk-grid .bulk-item").count() == 200, "bulk: 200건 썸네일 렌더")
            page.click("#bulk-clear")
            page.wait_for_timeout(200)
            check(page.evaluate("() => document.documentElement.dataset.bulkState") == "empty" and page.locator("#bulk-empty").is_visible(), "bulk: 비우기 → 빈 상태")

            print("== 8-4. QR 이미지 판독기 (scanner.html) ==")
            page.goto(f"{base}/scanner.html", wait_until="load")
            page.wait_for_function("() => document.documentElement.dataset.scanState === 'empty'")
            check(page.title().startswith("QR 이미지 판독기"), f"scanner: title ({page.title()[:30]}…)")
            check(page.locator("#scan-empty").is_visible() and page.locator("#scan-result").is_hidden() and page.locator("#scan-error").is_hidden(),
                  "scanner: 기본 빈 상태")
            page.set_input_files("#scan-file", str(poster_png))
            page.wait_for_function("() => document.documentElement.dataset.scanState === 'ok'", timeout=15000)
            check(page.locator("#scan-text").inner_text() == "https://example.com/store", f"scanner: 포스터 PNG(2480×3508) → 원문 왕복 {page.locator('#scan-text').inner_text()!r}")
            check(page.evaluate("() => document.documentElement.dataset.scanKind") == "url" and
                  page.evaluate("() => document.documentElement.dataset.scanEngine") in ("jsQR", "BarcodeDetector"),
                  f"scanner: 유형=url·엔진 {page.evaluate('() => document.documentElement.dataset.scanEngine')}")
            check(page.locator("#scan-url-box").is_visible() and page.locator("#scan-phish-link").get_attribute("href") == "https://networktool.modudot.com/phishing-check.html",
                  "scanner: URL 결과 → 피싱 안전 진단 링크")
            check(page.locator("#scan-phish-link").get_attribute("target") == "_blank" and "noopener" in (page.locator("#scan-phish-link").get_attribute("rel") or ""),
                  "scanner: 진단 링크 _blank + rel=noopener noreferrer")
            page.click("#scan-copy")
            page.wait_for_timeout(300)
            clip = page.evaluate("navigator.clipboard.readText()")
            check(clip == "https://example.com/store" and "복사" in page.locator("#scan-copy-status").inner_text(), f"scanner: 원문 원클릭 복사 {clip!r}")
            page.set_input_files("#scan-file", str(small_png))
            page.wait_for_function("() => document.getElementById('scan-text').textContent === 'https://modudot.com/'", timeout=15000)
            check(page.evaluate("() => document.documentElement.dataset.scanState") == "ok", "scanner: 256px PNG → 원문 왕복 (https://modudot.com/)")
            scan_blank = TMP / "scan-blank.png"
            Image.new("RGB", (240, 240), (255, 255, 255)).save(scan_blank)
            page.set_input_files("#scan-file", str(scan_blank))
            page.wait_for_function("() => document.documentElement.dataset.scanState === 'error'", timeout=15000)
            check("찾지 못했습니다" in page.locator("#scan-error").inner_text(), "scanner: QR 없는 이미지 → 오류 안내")
            page.click("#scan-clear")
            page.wait_for_timeout(150)
            check(page.evaluate("() => document.documentElement.dataset.scanState") == "empty" and page.locator("#scan-result").is_hidden(), "scanner: 지우기 → 빈 상태")
            check(page.locator("#cookieNotice").count() == 0 or not page.locator("#cookieNotice").is_visible(), "scanner: 쿠키 고지 확인 후 숨김")

            check(not console_errors, f"데스크톱 콘솔 오류 없음 ({console_errors[:3]})")
            ctx.close()

            # ================= 모바일 390×844 =================
            print("== 9. 모바일 390px 레이아웃 ==")
            mctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR",
                                       device_scale_factor=2, is_mobile=True, has_touch=True,
                                       user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36")
            mpage = mctx.new_page()
            attach(mpage, "mobile")
            mpage.route("**/*", make_router(base))
            mpage.goto(f"{base}/index.html", wait_until="load")
            mpage.wait_for_function("() => document.documentElement.dataset.qrPending === '0' && !!document.documentElement.dataset.qrState")

            def doc_width_ok(tag):
                w = mpage.evaluate(
                    "() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                check(w["doc"] <= w["w"] and w["body"] <= w["w"], f"모바일 390px {tag} 가로 넘침 0 ({w})")

            doc_width_ok("URL 탭")
            mhdr = mpage.evaluate("""() => {
                const h = document.querySelector('.site-header'), r = h.getBoundingClientRect(), nav = document.querySelector('.site-nav');
                const vis = Array.from(nav.children).filter(e => e.offsetParent !== null);
                const mids = vis.map(e => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; });
                return { h: Math.round(r.height), oneLine: mids.every(v => Math.abs(v - mids[0]) < 3),
                         navLinksHidden: Array.from(document.querySelectorAll('.site-nav a.nav-link')).every(a => a.offsetParent === null),
                         toggle: document.getElementById('navMobileToggle').offsetParent !== null };
            }""")
            check(mhdr["h"] == 55 and mhdr["oneLine"] and mhdr["navLinksHidden"] and mhdr["toggle"], f"모바일 헤더 1줄 54px({mhdr['h']}px) · 가이드/소개 숨김 · ≡ 표시")
            mpage.click("#navMobileToggle")
            qsheet = mpage.evaluate("""() => { const m = document.getElementById('site-menu'); const r = m.getBoundingClientRect(); return { vis: m.offsetParent !== null, links: m.querySelectorAll('a').length, fitsX: r.left >= -1 && r.right <= innerWidth + 1, aria: document.getElementById('navMobileToggle').getAttribute('aria-expanded') }; }""")
            check(qsheet["vis"] and qsheet["links"] == 11 and qsheet["fitsX"] and qsheet["aria"] == "true", f"모바일 ≡ 시트 링크 {qsheet['links']}개 · 화면 안 {qsheet}")
            mpage.keyboard.press("Escape")
            check(not mpage.locator("#site-menu").is_visible() and mpage.locator("#navMobileToggle").get_attribute("aria-expanded") == "false", "모바일 Escape로 ≡ 시트 닫힘")
            btn_right = mpage.evaluate("() => Math.max(...Array.from(document.querySelectorAll('.tab-btn')).map(b => b.getBoundingClientRect().right))")
            check(btn_right <= 390, f"탭 버튼 4개가 390px 안에 배치 (right={btn_right:.1f})")

            act(mpage, lambda: mpage.click("#tab-wifi"))
            act(mpage, lambda: mpage.fill("#wifi-ssid", "우리집 Wi-Fi;5G"))
            act(mpage, lambda: mpage.fill("#wifi-password", "비밀번호:1234!"))
            act(mpage, lambda: mpage.check("#wifi-hidden"))
            check(mpage.locator("#wifi-card-preview").is_visible(), "모바일 Wi-Fi 카드 미리보기 표시")
            doc_width_ok("Wi-Fi 탭")
            act(mpage, lambda: mpage.click("#tab-vcard"))
            act(mpage, lambda: mpage.fill("#vcard-name", "홍길동"))
            act(mpage, lambda: mpage.fill("#vcard-org", "예시주식회사"))
            doc_width_ok("vCard 탭")
            act(mpage, lambda: mpage.click("#tab-contact"))
            act(mpage, lambda: mpage.fill("#contact-email-to", "test@example.com"))
            doc_width_ok("이메일 탭")
            # 긴 페이로드 원문 펼침 상태에서도 넘침 0
            act(mpage, lambda: mpage.click("#tab-url"))
            act(mpage, lambda: mpage.fill("#url-text", "https://example.com/" + "very-long-path-" * 20))
            mpage.evaluate("() => { document.getElementById('payload-details').open = true; }")
            doc_width_ok("긴 URL·원문 펼침")
            details_open = mpage.locator("#payload-details").get_attribute("open")
            check(details_open is not None, "원문 보기 펼침 가능")

            act(mpage, lambda: mpage.fill("#url-text", "https://modudot.com/"))
            mpage.evaluate("() => { document.getElementById('payload-details').open = false; }")
            mpage.evaluate("() => window.scrollTo(0, document.getElementById('tool').getBoundingClientRect().top + window.scrollY - 60)")
            mpage.wait_for_timeout(150)
            mpage.screenshot(path=str(VERIFY / "qrtool-mobile.png"))
            mn = mpage.evaluate("() => { const cs = getComputedStyle(document.querySelector('.site-header')); return { bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter }; }")
            check(mn["bg"] == "rgba(11, 37, 69, 0.92)" and "blur(14px)" in mn["blur"], f"모바일 헤더 유리 네이비 토큰 {mn}")
            # 320px 초소형 화면 가로 넘침 0 + 드롭다운 화면 안
            mpage.set_viewport_size({"width": 320, "height": 700})
            mpage.wait_for_timeout(150)
            doc_width_ok("320px")
            check(mpage.evaluate("() => document.querySelector('.site-header').getBoundingClientRect().height") == 55, "320px 헤더 1줄 54px")
            mpage.click("#navMobileToggle")
            s320 = mpage.evaluate("""() => { const m = document.getElementById('site-menu'); const r = m.getBoundingClientRect(); return { vis: m.offsetParent !== null, left: Math.round(r.left), right: Math.round(r.right), w: innerWidth }; }""")
            check(s320["vis"] and s320["left"] >= -1 and s320["right"] <= s320["w"] + 1, f"320px ≡ 시트 화면 안에 맞춤 {s320}")
            mpage.keyboard.press("Escape")
            mpage.click(".nav-tools > summary")
            g320 = mpage.evaluate("""() => { const m=document.getElementById('modudot-menu-life'); const r=m.getBoundingClientRect(); return {left:Math.round(r.left),right:Math.round(r.right),w:innerWidth,vis:r.width>0}; }""")
            check(g320["vis"] and g320["left"] >= -1 and g320["right"] <= g320["w"] + 1, f"320px 드롭다운 화면 안에 맞춤 {g320}")
            mpage.keyboard.press("Escape")
            mpage.set_viewport_size({"width": 390, "height": 844})
            mpage.wait_for_timeout(120)
            check(not console_errors, f"모바일 콘솔 오류 없음 ({console_errors[:3]})")
            # ================= 모바일 390: 신규 3종 =================
            print("== 9-1. 모바일 390px 신규 3종 (포스터·일괄·판독기) ==")
            for pgname in ["poster.html", "bulk.html", "scanner.html"]:
                nctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR",
                                           device_scale_factor=2, is_mobile=True, has_touch=True)
                npg = nctx.new_page()
                attach(npg, f"mobile-{pgname}")
                npg.route("**/*", make_router(base))
                npg.goto(f"{base}/{pgname}", wait_until="load")
                npg.wait_for_timeout(250)
                w0 = npg.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                check(w0["doc"] <= w0["w"] and w0["body"] <= w0["w"], f"모바일 390 {pgname}: 첫 화면 가로 넘침 0 ({w0})")
                npg.wait_for_function("() => !!document.getElementById('cookieNoticeOk')", timeout=5000)
                npg.evaluate("() => { const b = document.getElementById('cookieNoticeOk'); if (b) b.click(); }")
                if pgname == "poster.html":
                    npg.click("#poster-sample")
                    npg.wait_for_function("() => document.documentElement.dataset.posterState === 'ok'")
                    check(npg.locator("#poster-preview").is_visible() and npg.locator("#poster-print").is_visible() and npg.locator("#poster-download").is_visible(),
                          "모바일 poster: 미리보기·인쇄·PNG 버튼 표시")
                    w1 = npg.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                    check(w1["doc"] <= w1["w"] and w1["body"] <= w1["w"], f"모바일 390 poster: 포스터 미리보기 후 가로 넘침 0 ({w1})")
                elif pgname == "bulk.html":
                    npg.click("#bulk-sample")
                    npg.wait_for_function("() => document.documentElement.dataset.bulkValid === '3'")
                    check(npg.locator("#bulk-grid .bulk-item").count() == 3 and npg.locator("#bulk-download").is_visible(),
                          "모바일 bulk: 예시 3건 썸네일·ZIP 버튼 표시")
                    w1 = npg.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                    check(w1["doc"] <= w1["w"] and w1["body"] <= w1["w"], f"모바일 390 bulk: 썸네일 후 가로 넘침 0 ({w1})")
                else:
                    npg.set_input_files("#scan-file", str(small_png))
                    npg.wait_for_function("() => document.documentElement.dataset.scanState === 'ok'", timeout=15000)
                    check(npg.locator("#scan-text").inner_text() == "https://modudot.com/" and npg.locator("#scan-url-box").is_visible(),
                          "모바일 scanner: QR 판독·URL 안전 진단 박스 표시")
                    w1 = npg.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                    check(w1["doc"] <= w1["w"] and w1["body"] <= w1["w"], f"모바일 390 scanner: 결과 후 가로 넘침 0 ({w1})")
                nctx.close()
            # ================= 광고 슬롯 사전 예약 · 문맥 상호 링크 · 최종 검토일 =================
            print("== 9-2. 광고 슬롯·문맥 링크·최종 검토일 (데스크톱 1280 · 모바일 390) ==")
            SLOT_PAGES = {"index.html": 3, "guide-wifi-qr.html": 2, "poster.html": 3, "bulk.html": 3, "scanner.html": 3, "about.html": 0, "privacy.html": 0, "terms.html": 0}
            CONTEXT_HREFS = {
                "index.html": ["https://seotool.modudot.com/", "https://imagetool.modudot.com/favicon.html", "https://imagetool.modudot.com/watermark.html"],
                "guide-wifi-qr.html": ["https://seotool.modudot.com/", "https://imagetool.modudot.com/favicon.html", "https://imagetool.modudot.com/watermark.html"],
                "poster.html": ["https://seotool.modudot.com/", "https://imagetool.modudot.com/favicon.html", "https://imagetool.modudot.com/watermark.html"],
                "bulk.html": ["https://seotool.modudot.com/", "https://imagetool.modudot.com/favicon.html", "https://imagetool.modudot.com/watermark.html"],
                "scanner.html": ["https://seotool.modudot.com/", "https://imagetool.modudot.com/favicon.html", "https://imagetool.modudot.com/watermark.html"],
            }
            for vw, vh, vtag in [(1280, 900, "데스크톱"), (390, 844, "모바일")]:
                sctx = browser.new_context(viewport={"width": vw, "height": vh}, locale="ko-KR")
                spg = sctx.new_page()
                attach(spg, f"adslot-{vw}")
                spg.route("**/*", make_router(base))
                for pg, n_slots in SLOT_PAGES.items():
                    spg.goto(f"{base}/{pg}", wait_until="load")
                    spg.wait_for_timeout(150)
                    ov = spg.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
                    check(ov["doc"] <= ov["w"] and ov["body"] <= ov["w"], f"{vtag} {pg}: 가로 넘침 0 ({ov['doc']}/{ov['body']}/{ov['w']})")
                    check("최종 검토일 2027-01-03" in spg.locator(".footer-bottom").inner_text() and "© 2027 모두닷." in spg.locator(".footer-bottom").inner_text(),
                          f"{vtag} {pg}: 푸터 © 2027 · 최종 검토일 2027-01-03")
                    n = spg.locator(".ad-slot").count()
                    check(n == n_slots, f"{vtag} {pg}: 광고 슬롯 {n_slots}개 ({n})")
                    if n_slots:
                        state = spg.evaluate("""() => Array.from(document.querySelectorAll('.ad-slot')).map(el => {
                            const cs = getComputedStyle(el);
                            return {id: el.dataset.adSlot, display: cs.display, h: el.getBoundingClientRect().height, marginTop: cs.marginTop};
                        })""")
                        check(all(s["display"] == "none" and s["h"] == 0 for s in state), f"{vtag} {pg}: 빈 광고 슬롯은 display:none · 높이 0 (빈 칸 노출 0)")
                        check(all(s["marginTop"] == "26px" for s in state), f"{vtag} {pg}: 광고 슬롯 여백 26px (≥24px)")
                        styled = spg.evaluate("""() => {
                            const el = document.querySelector('.ad-slot');
                            el.textContent = '광고 테스트';
                            const cs = getComputedStyle(el);
                            const before = getComputedStyle(el, '::before');
                            return {display: cs.display, minH: cs.minHeight, h: Math.round(el.getBoundingClientRect().height), label: before.content};
                        }""")
                        check(styled["display"] != "none" and styled["minH"] == "90px" and styled["h"] >= 90, f"{vtag} {pg}: 광고 삽입 시 표시·min-height 90px ({styled})")
                        check(styled["label"] == '"광고"', f"{vtag} {pg}: 광고 삽입 시 상단 '광고' 라벨")
                        spg.evaluate("() => { document.querySelector('.ad-slot').textContent = ''; }")
                        check(spg.evaluate("() => getComputedStyle(document.querySelector('.ad-slot')).display") == "none", f"{vtag} {pg}: 광고 다시 비우면 숨김")
                    if pg in CONTEXT_HREFS:
                        links = spg.evaluate("""() => Array.from(document.querySelectorAll('.context-links a')).map(a => ({href: a.getAttribute('href'), vis: a.offsetParent !== null, h: Math.round(a.getBoundingClientRect().height), text: a.textContent.trim()}))""")
                        check([l["href"] for l in links] == CONTEXT_HREFS[pg], f"{vtag} {pg}: 문맥 상호 링크 {[l['text'] for l in links]}")
                        check(all(l["vis"] and l["h"] >= 28 for l in links), f"{vtag} {pg}: 상호 링크 모두 보임·터치 28px+")
                        cl = spg.evaluate("() => { const n = document.querySelector('.context-links'); const r = n.getBoundingClientRect(); return {one: Math.round(r.height), w: Math.round(r.width), title: n.querySelector('.context-links-title').textContent.trim()}; }")
                        check(cl["title"] == "함께 쓰면 좋은 도구" and cl["w"] > 0, f"{vtag} {pg}: 상호 링크 1줄 카드 제목·표시 ({cl})")
                sctx.close()
            check(not console_errors, f"광고 슬롯·상호 링크 페이지 콘솔 오류 0 ({console_errors[:3]})")

            mctx.close()
            browser.close()

            print("== 10. 외부 요청 차단 기록 ==")
            hosts = sorted(set(urllib.parse.urlparse(u).netloc for u in blocked_external))
            check(all(h.endswith("googlesyndication.com") or h.endswith("google.com") or "doubleclick" in h for h in hosts),
                  f"차단된 외부 요청은 광고 도메인뿐 ({hosts})")
            print(f"  · 차단된 광고 요청 {len(blocked_external)}건: {hosts}")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    print(f"스크린샷: {VERIFY}")
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
