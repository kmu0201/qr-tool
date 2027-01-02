# ▦ QR 툴 (qr-tool)

`https://qrtool.modudot.com/` — 입력한 Wi-Fi 비밀번호와 연락처를 서버로 보내지 않고 **브라우저 안에서만** URL·텍스트, Wi-Fi 접속 카드, 명함(vCard 3.0), 이메일·전화·SMS QR 코드를 만들고, A4·A5 인쇄용 QR 포스터 생성·CSV 일괄 QR(ZIP)·이미지 속 QR 판독까지 제공하는 무료 정적 웹앱입니다. 빌드 도구·프레임워크 없이 HTML/CSS/바닐라 JS로 동작하며, QR 인코더 `qrcode-generator`(MIT) 1.4.4와 판독 폴백 `jsQR`(Apache-2.0) 1.4.0을 저장소 안 `vendor/`에 포함해 외부 CDN 의존이 0개입니다. GitHub Pages에 그대로 배포할 수 있습니다.

- 배포 주소(예정): <https://qrtool.modudot.com/>
- 저장소: <https://github.com/kmu0201/qr-tool>
- 기준일: 2027-01-03

## 주요 기능

| 기능 | 내용 |
| --- | --- |
| URL / 텍스트 QR | 링크·문구를 UTF-8 바이트 모드(ISO/IEC 18004)로 인코딩, 버전 1~40 자동 확장, 스킴 없는 주소에 `https://` 자동 붙이기 옵션, UTF-8 바이트 용량 초과 안내 |
| Wi-Fi 카드 QR | SSID·비밀번호·암호화(`WPA`/`WPA2`/`WPA3` → `T:WPA`, `WEP`, `없음` → `nopass`)·숨김(`H:true`) → `WIFI:T:...;S:...;P:...;;` 표준 문자열. `\ ; , : "` 이스케이프. 제목·부제·SSID·비밀번호·QR을 합성한 **1200×1600px Wi-Fi 안내 카드 PNG** 저장 |
| 명함(vCard) QR | 이름(`N`,`FN`)·회사(`ORG`)·직함(`TITLE`)·전화(`TEL;TYPE=CELL`)·이메일(`EMAIL;TYPE=INTERNET`)·웹사이트(`URL`) → vCard 3.0, CRLF, 75옥텟 줄 접기, `\ , ;` 이스케이프 |
| 이메일 / 전화 / SMS QR | `mailto:주소?subject=...&body=...`(UTF-8 퍼센트 인코딩), `tel:+82...`(숫자·선행 `+`만 유지), `SMSTO:번호:메시지` |
| 디자인 설정 | PNG 크기 256/512/1024/2048px(정수 픽셀 배율, 실제 출력 px 표시), 여백(Quiet zone) 0/2/4/8칸, 오류 복원 L/M/Q/H, 전경·배경색(대비 4.5:1 미만·반전 색상 경고) |
| 저장 | PNG 다운로드, SVG 벡터(DOM API로 생성, 모듈을 단일 `<path>`로), 클립보드 이미지 복사, Wi-Fi 카드 PNG |
| 신뢰 · SEO | 상단 `🔒 100% 기기 내부 생성 — 입력한 Wi-Fi 비밀번호·연락처가 서버로 전송되지 않습니다` 배지, 사용 가이드·FAQ(10문항, 화면 4개 + `질문 더 보기` 6개 접힘, `FAQPage` JSON-LD와 화면 문구 일치), canonical·OG·sitemap·robots·ads.txt |
| QR 포스터 생성기 (`poster.html`) | 제목·부제·하단 안내 문구 + QR 내용(URL·텍스트 또는 Wi-Fi) → A4(210×297mm)·A5(148×210mm) 300dpi 캔버스 미리보기, 템플릿 3종(화이트 클래식·컬러 밴드·딥 네이비)·강조색, `@media print` 전용 인쇄/PDF 저장(`@page` 크기 자동), 300dpi PNG 다운로드 |
| CSV·텍스트 일괄 QR (`bulk.html`) | 줄 단위 또는 CSV(`이름,내용`) 붙여 넣기·CSV/TXT 파일 선택, 최대 200건, 오류 건수·사유 표시, QR 썸네일 그리드, 파일명 자동 안전화(중복 `-2`), 브라우저 로컬 ZIP 다운로드 |
| QR 이미지 판독기 (`scanner.html`) | 이미지 선택·드래그&드롭·클립보드 붙여넣기(Ctrl+V), `BarcodeDetector` 우선 + `jsQR`(Apache-2.0) 폴백, 결과 유형 분류(URL·Wi-Fi·vCard·이메일·전화·문자·텍스트), URL은 `networktool.modudot.com/phishing-check.html` 안전 진단 링크·원문 원클릭 복사 |

## 구성

```
index.html                        메인 도구(4개 탭) + 사용 가이드 + FAQ(FAQPage JSON-LD) + 더 많은 QR 도구 카드
poster.html / poster.js           A4·A5 인쇄용 QR 포스터 생성기 (인쇄/PDF·PNG)
bulk.html / bulk.js               CSV·텍스트 일괄 QR → ZIP 다운로드
scanner.html / scanner.js         QR 이미지 판독기 (BarcodeDetector + jsQR)
guide-wifi-qr.html                Wi-Fi QR 카드 가이드
about.html / privacy.html / terms.html / 404.html
styles.css                        공통 스타일 (화이트 + 네이비 + 에메랄드, 320px~1280px 반응형)
core.js                           순수 함수 코어 — 페이로드 빌더·이스케이프·대비 계산·파일명 정리·QR 인코더 래퍼·CSV 파싱·로컬 ZIP·결과 분류
app.js                            메인 화면 동작 — 탭·미리보기 Canvas·PNG/SVG/복사·Wi-Fi 카드 합성
vendor/qrcode-generator.js        QR 인코더 (qrcode-generator 1.4.4, MIT, © 2009 Kazuhiko Arase)
vendor/jsqr.js                    QR 판독 폴백 (jsQR 1.4.0, Apache-2.0, © Cosmo Wolfe)
vendor/LICENSE-qrcode-generator.txt · vendor/LICENSE-jsQR.txt · vendor/README-jsQR.txt
favicon.svg
sw.js / pwa.js    오프라인 캐시 서비스 워커·등록 스크립트 (앱 설치는 모두닷 통합 앱)
icon-192.png · icon-512.png · icon-maskable-*.png · apple-touch-icon.png    홈 화면 앱 아이콘
CNAME robots.txt sitemap.xml ads.txt _config.yml   (GitHub Pages Jekyll exclude: tests/·README.md 등 개발 파일 미배포)
tests/
  check-site.py                   메타·SEO·FAQ JSON-LD 일치·보안 위생·벤더 라이선스·개인정보 패턴 0건 정적 검사
  browser-check.py                Playwright Chromium + OpenCV(cv2) QR 디코딩 역검증 실동작 검사
```

## 광고 슬롯 사전 예약 · 문맥 상호 링크 (2027-01-03)

- 콘텐츠 페이지(`index.html` 3개, `guide-wifi-qr.html` 2개, `poster.html`·`bulk.html`·`scanner.html` 각 3개)에 표준 `.ad-slot` 빈 컨테이너를 미리 둡니다. `:empty{display:none}`이라 애드센스 승인 전에는 빈 칸이 전혀 보이지 않고, 광고를 넣으면 `min-height:90px`·상단 `광고` 라벨과 26px 여백이 자동으로 붙습니다(인쇄 시 숨김). 정책 3종(`about`·`privacy`·`terms`)에는 넣지 않습니다.
- 도구와 가이드 하단에 `함께 쓰면 좋은 도구` 1줄 카드로 **`seotool`의 UTM 추적 링크 빌더**와 **`imagetool`의 파비콘 생성기·이미지 워터마크**를 연결합니다.
- 전 페이지 푸터는 `© 2027 모두닷.` + `최종 검토일 2027-01-03`, 캐시 버스팅은 `?v=19`·`sw v19`입니다.

## QR 인코더 · 판독기

- [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator) **1.4.4**를 `vendor/qrcode-generator.js`로 그대로 포함했습니다(원본 헤더의 MIT 라이선스 주석 유지, `vendor/LICENSE-qrcode-generator.txt` 동봉).
- [`jsQR`](https://github.com/cozmo/jsQR) **1.4.0**을 `vendor/jsqr.js`로 그대로 포함했습니다(Apache-2.0, `vendor/LICENSE-jsQR.txt`·`vendor/README-jsQR.txt` 동봉). `scanner.html`에서 `BarcodeDetector`를 지원하지 않거나 찾지 못할 때만 폴백으로 사용합니다.
- `core.js`의 `QRCore.encodeQR(text, ecc)`가 `qrcode(0, ecc)`로 **버전 1~40을 자동 선택**하고 `addData(text, 'Byte')`로 **바이트 모드** 인코딩을 합니다. 라이브러리 기본 `stringToBytes`는 `charCodeAt & 0xff`로 잘라내므로, 내장된 `qrcode.stringToBytesFuncs['UTF-8']`로 교체해 **한글·이모지를 UTF-8 바이트로** 담습니다.
- 바이트 모드 최대 용량(버전 40): L 2,953 / M 2,331 / Q 1,663 / H 1,273바이트. 초과 시 생성을 멈추고 한국어 안내를 표시합니다.
- 렌더링(Canvas PNG, SVG `<path>`, 포스터, 일괄 썸네일)은 라이브러리의 문자열 기반 태그 생성 함수를 쓰지 않고 `isDark(row,col)` 모듈 행렬만 받아 직접 그립니다.
- 일괄 ZIP은 `QRCore.createZipBlob()`이 무압축(store)·UTF-8 파일명·CRC32로 브라우저 안에서 직접 만듭니다(외부 ZIP 라이브러리 없음).

## 보안 위생

- 사용자 입력·파일명·페이로드·판독 결과를 `innerHTML`에 넣지 않고 `createElement` + `textContent`로만 표시하며, SVG도 `document.createElementNS`로 만들어 `XMLSerializer`로 직렬화합니다.
- Wi-Fi 값은 `\ ; , : "`를, vCard 텍스트 값은 `\ , ;`와 줄바꿈을 표준대로 이스케이프합니다. vCard 줄은 75옥텟에서 접습니다.
- 다운로드 파일명은 경로 구분자·제어문자·양방향 제어문자·`<>:"|?*`를 제거하고 80자로 제한합니다(일괄 CSV 이름은 60자·중복 `-2`).
- `app.js`·`core.js`·`poster.js`·`bulk.js`·`scanner.js`는 `localStorage`/`sessionStorage`/`fetch`/`XMLHttpRequest`/`sendBeacon`을 사용하지 않습니다. 입력값·목록·이미지는 기기 밖으로 나가지 않습니다.
- `target="_blank"` 외부 링크에는 모두 `rel="noopener noreferrer"`를 붙였습니다.
- 페이지의 외부 스크립트는 Google AdSense 하나뿐입니다(판독기·포스터·일괄 도구는 저장소 안 로컬 JS만 사용).

## 검증 실행

```bash
# 정적 검사
python3 tests/check-site.py

# 로컬 서버 + Playwright + OpenCV(cv2) QR 디코딩 역검증 (서버는 스크립트가 직접 띄우고 내립니다)
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
python3 tests/browser-check.py
```

브라우저 검사는 URL/Wi-Fi(한글 SSID·특수문자 포함)/vCard/이메일·전화·SMS QR을 실제로 PNG로 저장한 뒤 `cv2.QRCodeDetector`로 다시 읽어 원문과 일치하는지 확인하고, Wi-Fi 카드 PNG(1200×1600) 안의 QR도 디코딩해 검증합니다. 저대비·반전·여백 경고, PNG/SVG 다운로드, 클립보드 복사, 데스크톱 1280px·모바일 390px 가로 넘침 0도 함께 확인합니다. 신규 3종은 `poster.html`의 A4/A5 캔버스·PNG 디코딩·`@media print` 인쇄 전용 화면, `bulk.html`의 CSV 파싱·오류 건수·ZIP 실제 생성과 내부 PNG 디코딩, `scanner.html`의 생성한 QR PNG 왕복 판독(jsQR/BarcodeDetector)·피싱 진단 링크·원문 복사를 검증합니다. 정적 검사는 소스 전체에서 개인정보 8개 패턴 0건도 확인합니다.

## 배포

`main` 브랜치에 푸시한 뒤 GitHub Pages를 켜면 `https://qrtool.modudot.com/`로 배포됩니다(GitHub Pages API 토큰 권한이 없으면 저장소 Settings → Pages에서 `main` / root를 지정). `CNAME`·`sitemap.xml`·`robots.txt`·`canonical`·`og:url`의 주소를 바꿀 때는 함께 수정하세요.
