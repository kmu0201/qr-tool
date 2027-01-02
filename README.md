# ▦ QR 툴 (qr-tool)

`https://qrtool.modudot.com/` — 입력한 Wi-Fi 비밀번호와 연락처를 서버로 보내지 않고 **브라우저 안에서만** URL·텍스트, Wi-Fi 접속 카드, 명함(vCard 3.0), 이메일·전화·SMS QR 코드를 만드는 무료 정적 웹앱입니다. 빌드 도구·프레임워크 없이 HTML/CSS/바닐라 JS로 동작하며, QR 인코더만 MIT 라이선스 `qrcode-generator` 1.4.4를 저장소 안 `vendor/`에 포함해 외부 CDN 의존이 0개입니다. GitHub Pages에 그대로 배포할 수 있습니다.

- 배포 주소(예정): <https://qrtool.modudot.com/>
- 저장소: <https://github.com/kmu0201/qr-tool>
- 기준일: 2026-12-26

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

## 구성

```
index.html                        메인 도구(4개 탭) + 사용 가이드 + FAQ(FAQPage JSON-LD)
about.html / privacy.html / terms.html / 404.html
styles.css                        공통 스타일 (화이트 + 네이비 + 에메랄드, 320px~1280px 반응형)
core.js                           순수 함수 코어 — 페이로드 빌더·이스케이프·대비 계산·파일명 정리·QR 인코더 래퍼
app.js                            화면 동작 — 탭·미리보기 Canvas·PNG/SVG/복사·Wi-Fi 카드 합성
vendor/qrcode-generator.js        QR 인코더 (qrcode-generator 1.4.4, MIT, © 2009 Kazuhiko Arase)
vendor/LICENSE-qrcode-generator.txt
favicon.svg
sw.js / pwa.js    오프라인 캐시 서비스 워커·등록 스크립트 (앱 설치는 모두닷 통합 앱)
icon-192.png · icon-512.png · icon-maskable-*.png · apple-touch-icon.png    홈 화면 앱 아이콘
CNAME robots.txt sitemap.xml ads.txt _config.yml   (GitHub Pages Jekyll exclude: tests/·README.md 등 개발 파일 미배포)
tests/
  check-site.py                   메타·SEO·FAQ JSON-LD 일치·보안 위생·벤더 라이선스 정적 검사
  browser-check.py                Playwright Chromium + OpenCV(cv2) QR 디코딩 역검증 실동작 검사
```

## 광고 슬롯 사전 예약 · 문맥 상호 링크 (2027-01-02)

- 콘텐츠 페이지(`index.html` 3개, `guide-wifi-qr.html` 2개)에 표준 `.ad-slot` 빈 컨테이너를 미리 둡니다. `:empty{display:none}`이라 애드센스 승인 전에는 빈 칸이 전혀 보이지 않고, 광고를 넣으면 `min-height:90px`·상단 `광고` 라벨과 26px 여백이 자동으로 붙습니다(인쇄 시 숨김). 정책 3종(`about`·`privacy`·`terms`)에는 넣지 않습니다.
- 도구와 가이드 하단에 `함께 쓰면 좋은 도구` 1줄 카드로 **`seotool`의 UTM 추적 링크 빌더**와 **`imagetool`의 파비콘 생성기·이미지 워터마크**를 연결합니다.
- 전 페이지 푸터는 `© 2027 모두닷.` + `최종 검토일 2027-01-02`, 캐시 버스팅은 `?v=17`·`sw v17`입니다.

## QR 인코더

- [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator) **1.4.4**를 `vendor/qrcode-generator.js`로 그대로 포함했습니다(원본 헤더의 MIT 라이선스 주석 유지, `vendor/LICENSE-qrcode-generator.txt` 동봉).
- `core.js`의 `QRCore.encodeQR(text, ecc)`가 `qrcode(0, ecc)`로 **버전 1~40을 자동 선택**하고 `addData(text, 'Byte')`로 **바이트 모드** 인코딩을 합니다. 라이브러리 기본 `stringToBytes`는 `charCodeAt & 0xff`로 잘라내므로, 내장된 `qrcode.stringToBytesFuncs['UTF-8']`로 교체해 **한글·이모지를 UTF-8 바이트로** 담습니다.
- 바이트 모드 최대 용량(버전 40): L 2,953 / M 2,331 / Q 1,663 / H 1,273바이트. 초과 시 생성을 멈추고 한국어 안내를 표시합니다.
- 렌더링(Canvas PNG, SVG `<path>`)은 라이브러리의 문자열 기반 태그 생성 함수를 쓰지 않고 `isDark(row,col)` 모듈 행렬만 받아 직접 그립니다.

## 보안 위생

- 사용자 입력·파일명·페이로드를 `innerHTML`에 넣지 않고 `createElement` + `textContent`로만 표시하며, SVG도 `document.createElementNS`로 만들어 `XMLSerializer`로 직렬화합니다.
- Wi-Fi 값은 `\ ; , : "`를, vCard 텍스트 값은 `\ , ;`와 줄바꿈을 표준대로 이스케이프합니다. vCard 줄은 75옥텟에서 접습니다.
- 다운로드 파일명은 경로 구분자·제어문자·양방향 제어문자·`<>:"|?*`를 제거하고 80자로 제한합니다.
- `app.js`·`core.js`는 `localStorage`/`sessionStorage`/`fetch`/`XMLHttpRequest`/`sendBeacon`을 사용하지 않습니다. 입력값은 기기 밖으로 나가지 않습니다.
- `target="_blank"` 외부 링크에는 모두 `rel="noopener noreferrer"`를 붙였습니다.
- 페이지의 외부 스크립트는 Google AdSense 하나뿐입니다.

## 검증 실행

```bash
# 정적 검사
python3 tests/check-site.py

# 로컬 서버 + Playwright + OpenCV(cv2) QR 디코딩 역검증 (서버는 스크립트가 직접 띄우고 내립니다)
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
python3 tests/browser-check.py
```

브라우저 검사는 URL/Wi-Fi(한글 SSID·특수문자 포함)/vCard/이메일·전화·SMS QR을 실제로 PNG로 저장한 뒤 `cv2.QRCodeDetector`로 다시 읽어 원문과 일치하는지 확인하고, Wi-Fi 카드 PNG(1200×1600) 안의 QR도 디코딩해 검증합니다. 저대비·반전·여백 경고, PNG/SVG 다운로드, 클립보드 복사, 데스크톱 1280px·모바일 390px 가로 넘침 0도 함께 확인합니다.

## 배포

`main` 브랜치에 푸시한 뒤 GitHub Pages를 켜면 `https://qrtool.modudot.com/`로 배포됩니다(GitHub Pages API 토큰 권한이 없으면 저장소 Settings → Pages에서 `main` / root를 지정). `CNAME`·`sitemap.xml`·`robots.txt`·`canonical`·`og:url`의 주소를 바꿀 때는 함께 수정하세요.
