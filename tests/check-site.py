#!/usr/bin/env python3
"""QR 툴 정적 검사 — 메타·SEO·보안 위생·FAQ 구조화 데이터 일치·벤더 라이선스."""
import html
import json
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
errors = []
checks = 0


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


def norm(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def main():
    print("== 파일 · 도메인 메타 ==")
    required = ["index.html", "guide-wifi-qr.html", "about.html", "privacy.html", "terms.html", "404.html",
                "styles.css", "core.js", "app.js", "favicon.svg", "CNAME", "robots.txt",
                "sitemap.xml", "ads.txt", "_config.yml", "README.md",
                "vendor/qrcode-generator.js", "vendor/LICENSE-qrcode-generator.txt"]
    for f in required:
        check((ROOT / f).is_file(), f"{f} 존재")
    cfg = (ROOT / "_config.yml").read_text(encoding="utf-8") if (ROOT / "_config.yml").is_file() else ""
    check("exclude:" in cfg and "tests" in cfg and "README.md" in cfg, "_config.yml: tests·README.md 배포 산출물 제외")
    check(not (ROOT / ".nojekyll").exists(), ".nojekyll 없음(Jekyll exclude 적용)")
    check((ROOT / "CNAME").read_text(encoding="utf-8").strip() == "qrtool.modudot.com", "CNAME = qrtool.modudot.com")
    check((ROOT / "ads.txt").read_text(encoding="utf-8").strip() == "google.com, pub-3354868182171200, DIRECT, f08c47fec0942fa0", "ads.txt 정확히 일치")
    robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
    check("User-agent: *" in robots and "Allow: /" in robots and "Sitemap: https://qrtool.modudot.com/sitemap.xml" in robots, "robots.txt 내용")
    st = ET.parse(ROOT / "sitemap.xml").getroot()
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text.strip() for e in st.findall(".//s:loc", ns)]
    lastmods = [e.text.strip() for e in st.findall(".//s:lastmod", ns)]
    check(locs[0] == "https://qrtool.modudot.com/" and lastmods[0] == "2026-12-26", "sitemap 첫 URL·lastmod 2026-12-26")
    check(all(u.startswith("https://qrtool.modudot.com/") for u in locs), "sitemap 모든 URL이 qrtool.modudot.com")
    check(all(m == "2026-12-26" for m in lastmods), "sitemap 모든 lastmod 2026-12-26")
    check(len(locs) == 5, f"sitemap URL 5개 ({len(locs)})")
    guide_entry = [(u, m) for u, m in zip(locs, lastmods) if u == "https://qrtool.modudot.com/guide-wifi-qr.html"]
    check(len(guide_entry) == 1 and guide_entry[0][1] == "2026-12-26", "sitemap에 guide-wifi-qr.html (lastmod 2026-12-26) 포함")

    index = (ROOT / "index.html").read_text(encoding="utf-8")
    print("== index.html 메타·SEO·보안 위생 ==")
    check('<html lang="ko">' in index and 'name="viewport"' in index, "한국어 문서 + viewport")
    check('<link rel="canonical" href="https://qrtool.modudot.com/">' in index, "canonical = https://qrtool.modudot.com/")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:locale"]:
        check(f'property="{prop}"' in index, f"{prop} 메타 존재")
    check('property="og:url" content="https://qrtool.modudot.com/"' in index, "og:url 일치")
    check('name="twitter:card"' in index, "twitter:card 메타")
    check(index.count('<meta name="naver-site-verification" content="33fa59e17a9791de492ad9c166c146cffca9babb" />') == 1, "naver-site-verification 메타 정확히 1회")
    check("100% 기기 내부 생성 — 입력한 Wi-Fi 비밀번호·연락처가 서버로 전송되지 않습니다" in index, "상단 기기 내부 생성 배지 문구")
    check(index.count("https://qrtool.modudot.com/") >= 3, "도메인 메타 반영")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in index, "AdSense 스크립트 포함")

    # 외부 스크립트는 AdSense만 (CDN 의존 없음)
    srcs = re.findall(r'<script[^>]+src="([^"]+)"', index)
    allowed = [s for s in srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(srcs == allowed, f"외부 스크립트는 AdSense뿐 ({srcs})")
    check("./vendor/qrcode-generator.js?v=17" in index and "./core.js?v=17" in index and "./app.js?v=17" in index and "./pwa.js?v=17" in index, "로컬 vendor·core·app·pwa ?v=17 로드")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://|href="https?://[^"]+"[^>]*rel="stylesheet"', index), "외부 CSS/CDN 링크 없음")
    check(not re.search(r'\son[a-z]+\s*=\s*"', index), "인라인 이벤트 핸들러 없음")

    # 4개 탭
    tab_btns = re.findall(r'class="tab-btn"[^>]*data-tab="([a-z]+)"', index)
    check(tab_btns == ["url", "wifi", "vcard", "contact"], f"탭 4개 순서 {tab_btns}")
    for t in ["url", "wifi", "vcard", "contact"]:
        check(f'id="panel-{t}"' in index, f"탭 패널 panel-{t} 존재")
    check('role="tablist"' in index and index.count('role="tabpanel"') == 4, "탭 접근성 역할")
    # 핵심 입력 요소
    for eid in ["url-text", "wifi-ssid", "wifi-password", "wifi-security", "wifi-hidden",
                "wifi-card-title", "vcard-name", "vcard-org", "vcard-title", "vcard-tel", "vcard-email", "vcard-url",
                "contact-email-to", "contact-tel-phone", "contact-sms-phone",
                "qr-size", "qr-quiet", "qr-ecc", "qr-fg", "qr-bg", "qr-preview", "wifi-card-preview",
                "dl-png", "dl-svg", "copy-img", "dl-card"]:
        check(f'id="{eid}"' in index, f"요소 #{eid} 존재")
    sizes = re.findall(r'<select id="qr-size">(.*?)</select>', index, re.S)
    size_opts = re.findall(r'value="(\d+)"', sizes[0]) if sizes else []
    check(size_opts == ["256", "512", "1024", "2048"], f"PNG 크기 옵션 4개 {size_opts}")
    ecc_opts = re.findall(r'value="([LMQH])"', re.search(r'<select id="qr-ecc">(.*?)</select>', index, re.S).group(1))
    check(ecc_opts == ["L", "M", "Q", "H"], f"오류 복원 옵션 L/M/Q/H {ecc_opts}")
    check('min="0"' not in index and 'id="qr-quiet"' in index, "여백 선택 존재")

    # 모든 HTML 공통 메뉴·링크 위생
    print("== 모든 HTML 페이지 공통 메뉴·링크 ==")
    html_files = sorted(ROOT.glob("*.html"))
    for f in html_files:
        text = f.read_text(encoding="utf-8")
        if f.name == "404.html":
            check('name="robots" content="noindex' in text, "404.html: noindex")
            continue
        for url in ["https://calculator.modudot.com/", "https://networktool.modudot.com/",
                    "https://imagetool.modudot.com/", "https://pdftool.modudot.com/",
                    "https://qrtool.modudot.com/", "https://sheettool.modudot.com/",
                    "https://seotool.modudot.com/", "https://doccheck.modudot.com/",
                    "https://exchange.modudot.com/"]:
            check(text.count(f'href="{url}"') >= 1, f"{f.name}: {url} 링크")
        menu = re.search(r'id="modudot-menu-life"[^>]*>(.*?)\n        </div>\n      </details>', text, re.S)
        if not menu:
            check(False, f"{f.name}: 모두닷 서비스 메뉴 존재")
        else:
            menu_html = menu.group(1)
            titles = re.findall(r'<span class="modudot-menu-title"[^>]*>([^<]+)</span>', menu_html)
            check(titles == ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"], f"{f.name}: 서비스 메뉴 3그룹 제목 {titles}")
            groups = re.findall(r'<div class="modudot-menu-group"[^>]*>(.*?)</div>', menu_html, re.S)
            group_names = [re.findall(r'>([^<>]+)</a>', g) for g in groups]
            check(group_names == [["생활·금융 계산기", "계약·서류 점검", "오늘 환율"],
                                  ["이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기"],
                                  ["QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"]],
                  f"{f.name}: 서비스 메뉴 3그룹 9개 구성 {group_names}")
            names = re.findall(r'>([^<>]+)</a>', menu_html)
            check(names == ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"],
                  f"{f.name}: 서비스 메뉴 9개 순서 {names}")
            urls = re.findall(r'<a href="([^"]+)"', menu_html)
            check(urls == ["https://calculator.modudot.com/", "https://doccheck.modudot.com/",
                           "https://exchange.modudot.com/", "https://imagetool.modudot.com/",
                           "https://pdftool.modudot.com/", "https://sheettool.modudot.com/",
                           "https://qrtool.modudot.com/", "https://seotool.modudot.com/",
                           "https://networktool.modudot.com/"],
                  f"{f.name}: 서비스 링크 9개 순서(네트워크·보안 도구 맨 끝)")
        check(text.count('<details class="nav-tools">') == 1, f"{f.name}: 전체 도구 드롭다운 1개만 유지")
        check(text.count('aria-current="page"') == (2 if f.name == 'guide-wifi-qr.html' else 1) and 'href="https://qrtool.modudot.com/" aria-current="page">QR 생성기</a>' in text,
              f"{f.name}: 현재 페이지 QR 생성기 표시")
        check('<a class="brand" href="https://modudot.com/" aria-label="모두닷 홈">' in text and '<span class="brand-mark" aria-hidden="true">m</span>' in text,
              f"{f.name}: 헤더 브랜드 m 모두닷 → modudot.com")
        hdr = re.search(r'<header class="site-header">.*?</header>', text, re.S).group(0)
        order = [hdr.index('class="pwa-install-btn" href="https://modudot.com/install"'), hdr.index('<details class="nav-tools">'),
                 hdr.index('href="./guide-wifi-qr.html"'), hdr.index('href="https://modudot.com/about"')]
        check(order == sorted(order), f"{f.name}: 헤더 순서 설치 → 전체 도구 ▾ → 가이드 → 소개")
        check('class="pwa-install-btn" href="https://modudot.com/install"' in hdr and 'id="pwaInstallBtn"' not in hdr and 'id="pwaInstallTip"' not in hdr,
              f"{f.name}: 설치 링크는 항상 보이는 https://modudot.com/install 소프트링크(옛 숨김 버튼 제거)")
        check(hdr.count('<details class="nav-more">') == 1 and 'id="navMobileToggle"' in hdr and 'aria-controls="site-menu"' in hdr,
              f"{f.name}: 모바일 ≡ 시트(54px 1줄)")
        check('modudot-bar' not in text and 'modudot-toggle' not in text and 'class="modudot-brand"' not in text,
              f"{f.name}: 옛 2단 헤더(modudot-bar) 제거")
        for m in re.finditer(r'<a\b[^>]*target="_blank"[^>]*>', text):
            check('rel="noopener noreferrer"' in m.group(0), f"{f.name}: _blank 링크 rel=noopener noreferrer")
        check('rel="icon"' in text and 'lang="ko"' in text, f"{f.name}: lang·favicon")

    print("== guide-wifi-qr.html 가이드 페이지 ==")
    guide_html = (ROOT / "guide-wifi-qr.html").read_text(encoding="utf-8")
    check('<link rel="canonical" href="https://qrtool.modudot.com/guide-wifi-qr.html">' in guide_html, "guide canonical = https://qrtool.modudot.com/guide-wifi-qr.html")
    check('property="og:url" content="https://qrtool.modudot.com/guide-wifi-qr.html"' in guide_html, "guide og:url 일치")
    check('property="og:type" content="article"' in guide_html, "guide og:type article")
    for prop in ["og:site_name", "og:title", "og:description", "og:locale"]:
        check(f'property="{prop}"' in guide_html, f"guide {prop} 메타 존재")
    check('name="twitter:card"' in guide_html, "guide twitter:card 메타")
    check("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200" in guide_html, "guide AdSense 스크립트 포함")
    guide_srcs = re.findall(r'<script[^>]+src="([^"]+)"', guide_html)
    guide_allowed = [s for s in guide_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(guide_srcs == guide_allowed, f"guide 외부 스크립트는 AdSense뿐 ({guide_srcs})")
    check(not re.search(r'\son[a-z]+\s*=\s*"', guide_html), "guide 인라인 이벤트 핸들러 없음")
    check('href="./index.html#tool"' in guide_html, "guide → QR 코드 생성기 CTA 버튼")
    check('href="./index.html#guide"' in guide_html, "guide → QR 사용 가이드 링크")
    check('href="./guide-wifi-qr.html"' in index, "index → guide-wifi-qr.html 내부 링크")
    check("WIFI:T:WPA" in guide_html and "H:true" in guide_html, "guide: Wi-Fi 표준 형식·숨김 네트워크 안내")
    check("1200×1600" in guide_html and "A6" in guide_html, "guide: 카드 해상도·A6 인쇄 크기 안내")
    gld_scripts = re.findall(r'<script type="application/ld\+json">(.*?)</script>', guide_html, re.S)
    check(len(gld_scripts) == 1, "guide: JSON-LD 스크립트 1개")
    gld = json.loads(gld_scripts[0])
    ggraph = gld.get("@graph", [])
    gtypes = [x.get("@type") for x in ggraph]
    check("Article" in gtypes and "BreadcrumbList" in gtypes and "FAQPage" in gtypes, "guide: JSON-LD Article·BreadcrumbList·FAQPage")
    gfaq = next(x for x in ggraph if x.get("@type") == "FAQPage")
    gqs = gfaq["mainEntity"]
    check(len(gqs) >= 3, f"guide: FAQPage 질문 {len(gqs)}개 (≥3)")
    check(all(q["acceptedAnswer"]["text"].strip() for q in gqs), "guide: 모든 FAQ 답변 비어 있지 않음")
    gvisible = re.findall(r'<details class="faq-item">\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', guide_html, re.S)
    check(len(gvisible) == len(gqs), f"guide: 화면 FAQ 개수 == JSON-LD ({len(gvisible)}/{len(gqs)})")
    gmatch = True
    for (vq, va), lq in zip(gvisible, gqs):
        if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
            gmatch = False
            print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
    check(gmatch, "guide: 화면 FAQ 문구 == FAQPage JSON-LD 문구")
    garticle = re.search(r'<article class="prose">.*?</article>', guide_html, re.S)
    gkorean = len(re.sub(r"\s+", "", norm(garticle.group(0) if garticle else "")))
    check(gkorean >= 1200, f"guide: 본문 분량 {gkorean}자 (≥1,200)")

    print("== FAQ · JSON-LD · 본문 분량 ==")
    ld_scripts = re.findall(r'<script type="application/ld\+json">(.*?)</script>', index, re.S)
    check(len(ld_scripts) == 1, "JSON-LD 스크립트 1개")
    ld = json.loads(ld_scripts[0])
    graph = ld.get("@graph", [])
    types = [g.get("@type") for g in graph]
    check("WebApplication" in types and "WebSite" in types and "FAQPage" in types, "JSON-LD WebApplication·WebSite·FAQPage")
    faq_ld = next(g for g in graph if g.get("@type") == "FAQPage")
    qs = faq_ld["mainEntity"]
    check(len(qs) >= 8, f"FAQPage 질문 {len(qs)}개")
    check(all(q["acceptedAnswer"]["text"].strip() for q in qs), "모든 FAQ 답변 비어 있지 않음")

    visible_q = re.findall(r'<details class="faq-item">\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', index, re.S)
    check(len(visible_q) == len(qs), f"화면 FAQ 개수 == JSON-LD ({len(visible_q)}/{len(qs)})")
    match = True
    for (vq, va), lq in zip(visible_q, qs):
        if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
            match = False
            print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
    check(match, "화면 FAQ 문구 == FAQPage JSON-LD 문구")

    faq_section = re.search(r'<section[^>]+id="faq".*?</section>', index, re.S).group(0)
    faq_more = re.search(r'<details class="faq-more">\s*<summary>질문 더 보기 \((\d+)개\)</summary>\s*<div class="faq-more-list">', faq_section, re.S)
    check(faq_more is not None, "FAQ 더보기 접기(details.faq-more) 존재")
    if faq_more:
        before_more, after_more = faq_section.split('<details class="faq-more">', 1)
        rest_count = after_more.count('<details class="faq-item">')
        check(int(faq_more.group(1)) == rest_count == len(qs) - 4, f"FAQ 더보기 {faq_more.group(1)}개 == 접힌 FAQ {rest_count}개 (전체 {len(qs)}개 중 4개만 바로 노출)")
        check(before_more.count('<details class="faq-item">') == 4, "FAQ 처음 4개만 바로 노출")

    guide = re.search(r'<section[^>]+id="guide".*?</section>', index, re.S)
    faq = re.search(r'<section[^>]+id="faq".*?</section>', index, re.S)
    content = norm((guide.group(0) if guide else "") + " " + (faq.group(0) if faq else ""))
    korean_chars = len(re.sub(r"\s+", "", content))
    check(korean_chars >= 1500, f"가이드+FAQ 본문 분량 {korean_chars}자 (≥1,500)")
    idx_fb = re.search(r'<div class="wrap footer-bottom">(.*?)</div>', index, re.S)
    check(bool(idx_fb) and '<a href="mailto:contact@modudot.com">contact@modudot.com</a>' in idx_fb.group(1),
          "index 푸터에 문의 메일 링크 mailto:contact@modudot.com")

    print("== JS 보안 위생 ==")
    for f in ["app.js", "core.js"]:
        js = (ROOT / f).read_text(encoding="utf-8")
        check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js), f"{f}: HTML 주입 API 미사용")
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    check("textContent" in app_js and "createElement" in app_js, "app.js: createElement + textContent 사용")
    check("createElementNS" in app_js and "XMLSerializer" in app_js, "app.js: SVG를 DOM API로 생성")
    check("eval(" not in app_js and "new Function" not in app_js, "app.js: eval/new Function 없음")
    check("localStorage" not in app_js and "localStorage" not in (ROOT / "core.js").read_text(encoding="utf-8"), "로컬 저장소 미사용")
    check("sessionStorage" not in app_js, "sessionStorage 미사용")
    check("fetch(" not in app_js and "XMLHttpRequest" not in app_js and "sendBeacon" not in app_js, "app.js: 파일 전송 API 없음")
    check("fetch(" not in (ROOT / "core.js").read_text(encoding="utf-8"), "core.js: 네트워크 미사용")
    core_js = (ROOT / "core.js").read_text(encoding="utf-8")
    for needle, label in [
        ("WIFI:T:", "core.js: Wi-Fi 표준 형식"),
        ("BEGIN:VCARD", "core.js: vCard 3.0"),
        ("VERSION:3.0", "core.js: vCard 버전 3.0"),
        ("mailto:", "core.js: mailto 링크"),
        ("tel:", "core.js: tel 링크"),
        ("SMSTO:", "core.js: SMSTO 링크"),
        ("escapeWifi", "core.js: Wi-Fi 이스케이프 함수"),
        ("escapeVCardText", "core.js: vCard 이스케이프 함수"),
        ("contrastRatio", "core.js: 색 대비 계산"),
        ("sanitizeFilename", "core.js: 파일명 정리"),
        ("MAX_BYTE_CAPACITY", "core.js: 최대 용량 표"),
    ]:
        check(needle in core_js, label)
    check("qrcode(0," in core_js or "global.qrcode(0" in core_js, "core.js: QR 버전 자동 선택(typeNumber 0)")
    check("'Byte'" in core_js, "core.js: 바이트 모드 사용")
    check("stringToBytesFuncs['UTF-8']" in core_js, "core.js: UTF-8 문자열→바이트 변환 설정")

    vendor = (ROOT / "vendor/qrcode-generator.js").read_text(encoding="utf-8")
    check("Copyright (c) 2009 Kazuhiko Arase" in vendor and "MIT license" in vendor, "vendor: MIT 라이선스 주석 유지")
    check("typeNumber < 40" in vendor and "PATTERN_POSITION_TABLE" in vendor, "vendor: 버전 1~40 지원")
    check("innerHTML" not in vendor and "fetch(" not in vendor, "vendor: HTML 주입·네트워크 미사용")
    lic = (ROOT / "vendor/LICENSE-qrcode-generator.txt").read_text(encoding="utf-8")
    check("MIT License" in lic and "Kazuhiko Arase" in lic, "vendor 라이선스 파일")

    print("== 보조 페이지 정책 문구 ==")
    privacy = (ROOT / "privacy.html").read_text(encoding="utf-8")
    terms = (ROOT / "terms.html").read_text(encoding="utf-8")
    about = (ROOT / "about.html").read_text(encoding="utf-8")
    check("서버로 전송하거나 저장하지 않습니다" in privacy and "Google AdSense" in privacy, "privacy: 미전송·AdSense 안내")
    check("면책" in terms and "MIT 라이선스" in terms and "DENSO WAVE" in terms, "terms: 면책·MIT·상표 안내")
    check("qrcode-generator" in about and "1200×1600" in about, "about: 인코더·카드 안내")

    print("== 광고 슬롯 사전 예약 · 최종 검토일 · 문맥 상호 링크 ==")
    content_pages = ["index.html", "guide-wifi-qr.html"]
    policy_pages = ["about.html", "privacy.html", "terms.html"]
    context_links = [
        ("https://seotool.modudot.com/", "UTM 추적 링크 빌더"),
        ("https://imagetool.modudot.com/favicon.html", "파비콘 생성기"),
        ("https://imagetool.modudot.com/watermark.html", "이미지 워터마크"),
    ]
    for pname in content_pages:
        txt = (ROOT / pname).read_text(encoding="utf-8")
        slots = re.findall(r'<div class="ad-slot" data-ad-slot="([a-z0-9-]+)" aria-hidden="true"></div>', txt)
        prefix = "index" if pname == "index.html" else "guide-wifi-qr"
        expect = {f"{prefix}-top", f"{prefix}-after-result", f"{prefix}-bottom"} if pname == "index.html" else {f"{prefix}-top", f"{prefix}-bottom"}
        check(len(slots) == len(expect) and set(slots) == expect, f"{pname}: 표준 .ad-slot {len(expect)}개 {sorted(slots)}")
        check(txt.count('<div class="ad-slot"') == len(slots), f"{pname}: .ad-slot 이 모두 빈 사전 예약 컨테이너")
        if pname == "index.html":
            ar = txt.index('data-ad-slot="index-after-result"')
            check(txt.index('id="tool"') < txt.index('</section>', txt.index('id="tool"')) < ar < txt.index('id="guide"'),
                  "index: after-result 슬롯이 도구 섹션 뒤·가이드 앞")
        else:
            check(txt.index('id="main"') < txt.index('data-ad-slot="guide-wifi-qr-top"') < txt.index('<article class="prose">'), "guide: top 슬롯이 본문 앞")
            check(txt.index('</article>') < txt.index('data-ad-slot="guide-wifi-qr-bottom"') < txt.index('</main>'), "guide: bottom 슬롯이 본문 뒤")
        for href, label in context_links:
            check(f'href="{href}"' in txt and f'>{label}</a>' in txt, f"{pname}: 문맥 상호 링크 {label}")
        check(txt.count('class="context-links"') == 1 and 'class="context-links-title">함께 쓰면 좋은 도구<' in txt, f"{pname}: 문맥 상호 링크 1줄 카드 1개")
        check("최종 검토일 2027-01-02" in txt and "© 2027 모두닷." in txt and "© 2026" not in txt, f"{pname}: © 2027 · 최종 검토일 2027-01-02")
        check("?v=16" not in txt and "?v=17" in txt, f"{pname}: ?v=17 캐시 버스팅")
    for pname in policy_pages:
        txt = (ROOT / pname).read_text(encoding="utf-8")
        check('class="ad-slot"' not in txt, f"{pname}: 정책 페이지 광고 슬롯 0개")
        check("최종 검토일 2027-01-02" in txt and "© 2027 모두닷." in txt and "© 2026" not in txt, f"{pname}: © 2027 · 최종 검토일 2027-01-02")
    css_ad = (ROOT / "styles.css").read_text(encoding="utf-8")
    check(".ad-slot { margin: 26px 0; }" in css_ad and ".ad-slot:empty { display: none; }" in css_ad, "CSS: .ad-slot 여백 26px · 빈 슬롯 완전 숨김")
    ad_i = css_ad.find(".ad-slot:not(:empty) {")
    ad_block = css_ad[ad_i:ad_i + 700]
    check(ad_i != -1 and "min-height: 90px;" in ad_block and 'content: "광고";' in css_ad, "CSS: 승인 후 광고 삽입 시 min-height 90px · 상단 광고 라벨")
    check("@media print { .ad-slot { display: none !important; } }" in css_ad, "CSS: 인쇄 시 광고 슬롯 숨김")
    check(".context-links {" in css_ad and ".context-links a {" in css_ad, "CSS: 문맥 상호 링크 카드")

    print("== PWA (오프라인 캐시 · 개별 앱 설치 UI 없음) ==")
    check(not (ROOT / "manifest.json").exists(), "PWA: 개별 manifest.json 없음")
    check(all((ROOT / f).is_file() for f in ["icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png"]), "PWA: 아이콘·파비콘 파일 유지")
    sw_js = (ROOT / "sw.js").read_text(encoding="utf-8") if (ROOT / "sw.js").is_file() else ""
    check("const VERSION = 'v17';" in sw_js, "PWA sw.js: VERSION v17")
    pwa_core = re.findall(r"'\./[^']*'", sw_js.split("const CORE = [")[1].split("];")[0]) if "const CORE = [" in sw_js else []
    check(len(pwa_core) >= 10 and all(c == "'./'" or (ROOT / c.strip("'").split("?")[0].lstrip("./")).exists() for c in pwa_core),
          f"PWA sw.js: 프리캐시 CORE {len(pwa_core)}개 모두 로컬 파일 존재")
    check("'./guide-wifi-qr.html'" in pwa_core, "PWA sw.js: 프리캐시 CORE에 guide-wifi-qr.html 포함")
    check("'./styles.css?v=17'" in pwa_core and "'./app.js?v=17'" in pwa_core and "'./pwa.js?v=17'" in pwa_core,
          "PWA sw.js: CORE CSS·JS ?v=17 버전 일치")
    check("request.destination === 'style'" in sw_js and "request.destination === 'script'" in sw_js and "isCode" in sw_js,
          "PWA sw.js: CSS·JS network-first")
    check("./manifest.json" not in sw_js and "manifest.json" not in sw_js.split("const CORE = [")[1].split("];")[0],
          "PWA sw.js: 프리캐시에 manifest.json 없음")
    check("skipWaiting" in sw_js and "clients.claim" in sw_js and "caches.delete" in sw_js,
          "PWA sw.js: skipWaiting·clients.claim·옛 캐시 삭제")
    pwa_js = (ROOT / "pwa.js").read_text(encoding="utf-8") if (ROOT / "pwa.js").is_file() else ""
    check("serviceWorker.register" in pwa_js and "sw.js" in pwa_js and "innerHTML" not in pwa_js,
          "PWA pwa.js: 서비스 워커 등록 전용·innerHTML 미사용")
    check("navMobileToggle" in pwa_js and "https://modudot.com/install" in pwa_js
          and "pwaInstallBtn" not in pwa_js and "beforeinstallprompt" not in pwa_js and "pwaInstallBar" not in pwa_js,
          "PWA pwa.js: 모바일 메뉴 로직 · 옛 설치 버튼/팝업 로직 제거(설치 링크는 /install)")
    for pname in ['index.html', 'guide-wifi-qr.html', 'about.html', 'privacy.html', 'terms.html']:
        body = (ROOT / pname).read_text(encoding="utf-8")
        check(not ('rel="manifest"' in body or 'apple-mobile-web-app' in body or 'pwaInstallBar' in body
                   or 'pwa-install-bar' in body),
              f"PWA {pname}: 개별 manifest·설치 바 없음")
        check(body.count('class="pwa-install-btn" href="https://modudot.com/install"') == 1
              and 'id="pwaInstallBtn"' not in body and 'id="pwaInstallTip"' not in body,
              f"PWA {pname}: 헤더 설치 링크 1개(/install)·옛 숨김 버튼/안내 패널 제거")
        check('<link rel="apple-touch-icon" href="./apple-touch-icon.png">' in body
              and '<script src="./pwa.js?v=17" defer></script>' in body,
              f"PWA {pname}: apple 아이콘·pwa.js 연결 유지")

    # 통일 헤더: 모두닷 홈과 같은 유리 네이비 1줄 (기존 2단 헤더 제거)
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    hs = css.index(".site-header {")
    he = css.index(".brand-text {", hs)
    head_css = css[hs:he]
    check(all(need in head_css for need in ["background: rgba(11, 37, 69, 0.92);", "backdrop-filter: saturate(140%) blur(14px);",
                                             "border-bottom: 1px solid rgba(255, 255, 255, 0.10);", "min-height: 60px;"]),
          "통일 헤더: 유리 네이비 rgba(11,37,69,.92) · blur(14px) · hairline · 60px")
    check(".header-inner { min-height: 54px;" in css and ".site-nav a.nav-link { display: none; }" in css,
          "모바일 헤더 54px · 가이드/소개 숨김 · ≡ 시트")
    check(".modudot-bar" not in css and ".modudot-toggle" not in css and "modudot-bar" not in css,
          "옛 2단 헤더 CSS 제거")
    check("radial-gradient" not in css and "linear-gradient(180deg" not in css and "linear-gradient(160deg" not in css,
          "히어로·버튼 그라데이션 제거")
    check(".hero {\n  background: #0b2545;" in css and ".page-head {\n  background: #0b2545;" in css,
          "히어로·페이지 상단 단색 #0b2545")
    check(".nav-menu {" in css and ".modudot-menu-group {" in css and ".modudot-menu-title {" in css and "min-width: 224px" in css,
          "전체 도구 3그룹 드롭다운(.modudot-menu-group·.modudot-menu-title)")
    check(".pwa-install-btn {" in css and "height: 32px" in css and "text-decoration: none;" in css and ".pwa-install-tip {" not in css,
          "설치 링크 32px 유리 hairline · 밑줄 없음 · 옛 안내 패널 CSS 제거")
    check("#tool, #guide, #faq { scroll-margin-top: 76px; }" in css, "앵커 섹션 scroll-margin-top 76px")
    old_year = [f.name for f in list(ROOT.glob("*.html")) if '© 2026' in f.read_text(encoding="utf-8")]
    check(not old_year, f"© 2026 잔존 없음 {old_year}")
    check(all('© 2027' in (ROOT / p).read_text(encoding='utf-8') for p in ['index.html', 'guide-wifi-qr.html', 'about.html', 'privacy.html', 'terms.html']), "© 2027 모든 페이지")
    check(".nav-mobile-toggle {" in css and ".nav-more-menu {" in css and "min-height: 54px;" in css, "모바일 ≡ 시트 스타일")
    check(".faq-more > summary" in css and ".faq-more-list {" in css, "FAQ 더보기 접기 CSS(.faq-more) 존재")
    stale_files = [f.name for f in list(ROOT.glob("*.html")) + list(ROOT.glob("*.css")) + list(ROOT.glob("*.js")) if re.search(r"[A-Za-z0-9._%+-]+@naver\.com", f.read_text(encoding="utf-8"))]
    check(not stale_files, f"개인 이메일(@naver.com) 0건 {stale_files}")
    app_src = (ROOT / "app.js").read_text(encoding="utf-8")
    check("'QR 코드 — 모두닷 QR 툴'" in app_src and "'모두닷 · QR 툴'" in app_src
          and "'모두닷 QR 툴 · qrtool.modudot.com'" in app_src and 'modudot QR 툴' not in app_src,
          "생성물(SVG title·Wi-Fi 카드) 브랜드 모두닷 표기 통일")

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
