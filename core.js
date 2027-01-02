/* 모두닷 QR 툴 — 순수 함수 코어
 * QR 페이로드 생성(URL/텍스트, Wi-Fi, vCard 3.0, mailto/tel/SMS), 이스케이프,
 * 색 대비 계산, 파일명 정리, QR 인코더(qrcode-generator, MIT) 래퍼.
 * 서버 통신·저장소 API를 사용하지 않습니다.
 */
(function (global) {
  'use strict';

  var hasOwn = Object.prototype.hasOwnProperty;

  function makeResult(ok, extra) {
    var r = { ok: ok };
    if (extra) {
      for (var k in extra) {
        if (hasOwn.call(extra, k)) r[k] = extra[k];
      }
    }
    return r;
  }

  function fail(code, message) {
    return makeResult(false, { code: code, message: message });
  }

  function succeed(payload, extra) {
    var data = { payload: payload };
    if (extra) {
      for (var k in extra) {
        if (hasOwn.call(extra, k)) data[k] = extra[k];
      }
    }
    return makeResult(true, data);
  }

  function str(value) {
    return value == null ? '' : String(value);
  }

  /* ---------- 공통 ---------- */

  function cleanLine(value) {
    return str(value).replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function byteLength(text) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str(text)).length;
    }
    // TextEncoder가 없는 아주 오래된 환경을 위한 UTF-8 바이트 수 계산
    var s = str(text);
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.codePointAt(i);
      if (c > 0xffff) i++;
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return n;
  }

  /* ---------- URL / 텍스트 ---------- */

  var URL_LIKE_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[\/?#]\S*)?$/i;
  var SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

  function looksLikeBareUrl(text) {
    var s = cleanLine(text);
    if (!s || /\s/.test(s)) return false;
    if (SCHEME_RE.test(s)) return false;
    return URL_LIKE_RE.test(s);
  }

  function autoHttps(text) {
    var s = cleanLine(text);
    if (!s) return '';
    if (looksLikeBareUrl(s)) return 'https://' + s;
    return s;
  }

  function isUrlLike(text) {
    var s = cleanLine(text);
    if (!s) return false;
    if (/^https?:\/\//i.test(s) && !/\s/.test(s)) return true;
    return looksLikeBareUrl(s);
  }

  /* URL·텍스트 탭 경고 — 생성을 막지 않고(QR은 일반 텍스트도 허용) 불완전·위험 URL만 알린다 */
  function analyzeUrlTextWarnings(payload) {
    var warnings = [];
    var s = cleanLine(payload);
    if (!s) return warnings;
    if (/^(?:javascript|data|vbscript|file):/i.test(s)) {
      warnings.push({
        code: 'dangerous_scheme', level: 'danger',
        message: '⚠️ javascript:·data: 같은 위험한 주소 형식입니다. 기기에서 실행되지 않고 글자 그대로 저장되지만, 링크로 쓰기에는 안전하지 않습니다.'
      });
      return warnings;
    }
    if (/^https?:\/\//i.test(s)) {
      var rest = s.replace(/^https?:\/\//i, '');
      if (!rest || /^[\/?#]/.test(rest)) {
        warnings.push({
          code: 'incomplete_url', level: 'warn',
          message: '⚠️ 주소가 불완전해 보입니다. https://example.com처럼 도메인까지 입력해 주세요.'
        });
      } else if (/\s/.test(s)) {
        warnings.push({
          code: 'url_space', level: 'warn',
          message: '⚠️ 주소에 공백이 들어 있습니다. 공백이 있는 주소는 일부 스캐너나 브라우저에서 열지 못할 수 있습니다.'
        });
      }
    }
    return warnings;
  }

  function buildTextPayload(text, options) {
    var raw = str(text).replace(/\r\n?/g, '\n').trim();
    if (!raw) return fail('empty', '링크(URL)나 텍스트를 입력해 주세요.');
    var payload = raw;
    if (options && options.autoHttps) {
      payload = autoHttps(raw);
    }
    return succeed(payload, {
      kind: isUrlLike(payload) ? 'url' : 'text',
      warnings: analyzeUrlTextWarnings(payload)
    });
  }

  /* ---------- Wi-Fi (WIFI:T:...;S:...;P:...;H:true;;) ---------- */

  /* ZXing Wi-Fi QR 규격: \, ;, ,, :, " 는 역슬래시로 이스케이프 */
  function escapeWifi(value) {
    return str(value).replace(/([\\;,":])/g, '\\$1');
  }

  var WIFI_SECURITY = { WPA: 'WPA', WEP: 'WEP', nopass: 'nopass' };

  function normalizeWifiSecurity(value) {
    var v = str(value);
    if (v === 'WEP' || v === 'wep') return 'WEP';
    if (v === 'nopass' || v === 'none' || v === '') return 'nopass';
    return 'WPA';
  }

  function buildWifiPayload(options) {
    var o = options || {};
    var ssid = str(o.ssid);
    if (!ssid.trim()) return fail('empty', '네트워크 이름(SSID)을 입력해 주세요.');
    var security = normalizeWifiSecurity(o.security);
    var hidden = !!o.hidden;
    var payload = 'WIFI:T:' + WIFI_SECURITY[security] + ';S:' + escapeWifi(ssid) + ';';
    if (security !== 'nopass') {
      payload += 'P:' + escapeWifi(str(o.password)) + ';';
    }
    if (hidden) payload += 'H:true;';
    payload += ';';
    return succeed(payload, { kind: 'wifi', security: security, hidden: hidden });
  }

  /* ---------- vCard 3.0 ---------- */

  /* RFC 2426 text 값: 백슬래시 → \\, 줄바꿈 → \n, 세미콜론 → \;, 쉼표 → \, */
  function escapeVCardText(value) {
    return str(value)
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  }

  function utf8BytesOfChar(ch) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(ch).length;
    }
    var c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }

  /* vCard 3.0: 한 줄은 75옥텟(UTF-8)을 넘지 않도록 접고, 이어지는 줄은 공백으로 시작 */
  function foldVCardLine(line) {
    var s = str(line);
    var encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    var totalBytes = encoder ? encoder.encode(s).length : byteLength(s);
    if (totalBytes <= 75) return s;
    var out = [];
    var cur = '';
    var curBytes = 0;
    var limit = 75;
    for (var i = 0; i < s.length;) {
      var cp = s.codePointAt(i);
      var ch = String.fromCodePoint(cp);
      i += ch.length;
      var b = encoder ? encoder.encode(ch).length : utf8BytesOfChar(ch);
      if (curBytes + b > limit && cur !== '') {
        out.push(cur);
        cur = ' ' + ch;
        curBytes = 1 + b;
      } else {
        cur += ch;
        curBytes += b;
      }
    }
    if (cur !== '') out.push(cur);
    return out.join('\r\n');
  }

  function normalizeUrl(value) {
    var s = cleanLine(value);
    if (!s) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
    if (looksLikeBareUrl(s)) return 'https://' + s;
    return s;
  }

  function normalizePhone(value) {
    var s = cleanLine(value).replace(/[^\d+]/g, '');
    s = s.replace(/^\+{2,}/, '+').replace(/(?!^)\+/g, '');
    return s;
  }

  /* 메일 주소 검증 — mailto: 쿼리 구분자(?·#·& 등)나 공백이 섞인 주소(a?b@x.com)를 거부한다 */
  function isEmailLike(value) {
    var s = cleanLine(value);
    return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?)+$/.test(s);
  }

  function buildVCard(data) {
    var d = data || {};
    var name = cleanLine(d.name);
    if (!name) return fail('empty', '이름을 입력해 주세요.');
    var tel = cleanLine(d.tel);
    var email = cleanLine(d.email);
    if (email && !isEmailLike(email)) {
      return fail('invalid', '이메일 주소 형식을 확인해 주세요.');
    }
    var lines = ['BEGIN:VCARD', 'VERSION:3.0'];
    lines.push('N:;' + escapeVCardText(name) + ';;;');
    lines.push('FN:' + escapeVCardText(name));
    var org = cleanLine(d.org);
    if (org) lines.push('ORG:' + escapeVCardText(org));
    var title = cleanLine(d.title);
    if (title) lines.push('TITLE:' + escapeVCardText(title));
    if (tel) lines.push('TEL;TYPE=CELL:' + tel);
    if (email) lines.push('EMAIL;TYPE=INTERNET:' + email);
    var url = normalizeUrl(d.url);
    if (url) lines.push('URL:' + url);
    lines.push('END:VCARD');
    var folded = [];
    for (var i = 0; i < lines.length; i++) folded.push(foldVCardLine(lines[i]));
    return succeed(folded.join('\r\n') + '\r\n', { kind: 'vcard' });
  }

  /* ---------- 이메일 / 전화 / SMS ---------- */

  function encodeQueryComponent(value) {
    return encodeURIComponent(str(value)).replace(/[!'()*]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function buildEmailPayload(data) {
    var d = data || {};
    var to = cleanLine(d.to);
    if (!to) return fail('empty', '받는 사람 이메일을 입력해 주세요.');
    if (!isEmailLike(to)) return fail('invalid', '이메일 주소 형식을 확인해 주세요.');
    var query = [];
    var subject = str(d.subject).replace(/\r\n?/g, '\n').trim();
    if (subject) query.push('subject=' + encodeQueryComponent(subject));
    var body = str(d.body).replace(/\r\n?/g, '\n');
    if (body.trim()) query.push('body=' + encodeQueryComponent(body));
    return succeed('mailto:' + to + (query.length ? '?' + query.join('&') : ''), { kind: 'email' });
  }

  function buildTelPayload(data) {
    var d = data || {};
    var phone = normalizePhone(d.phone);
    if (!phone) return fail('empty', '전화번호를 입력해 주세요.');
    if (phone.replace(/\D/g, '').length < 3) return fail('invalid', '전화번호를 확인해 주세요.');
    return succeed('tel:' + phone, { kind: 'tel' });
  }

  function buildSmsPayload(data) {
    var d = data || {};
    var phone = normalizePhone(d.phone);
    if (!phone) return fail('empty', '받는 전화번호를 입력해 주세요.');
    if (phone.replace(/\D/g, '').length < 3) return fail('invalid', '전화번호를 확인해 주세요.');
    var message = str(d.message).replace(/\r\n?/g, '\n').trim();
    return succeed('SMSTO:' + phone + ':' + message, { kind: 'sms' });
  }

  /* ---------- 색 대비 ---------- */

  function parseHexColor(hex) {
    var s = str(hex).trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(s)) {
      s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    if (!/^[0-9a-f]{6}$/i.test(s)) return null;
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16)
    };
  }

  function channelLuminance(v) {
    var s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(rgb) {
    return 0.2126 * channelLuminance(rgb.r) + 0.7152 * channelLuminance(rgb.g) + 0.0722 * channelLuminance(rgb.b);
  }

  function contrastRatio(fg, bg) {
    var a = parseHexColor(fg);
    var b = parseHexColor(bg);
    if (!a || !b) return 0;
    var la = relativeLuminance(a);
    var lb = relativeLuminance(b);
    var hi = Math.max(la, lb);
    var lo = Math.min(la, lb);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }

  function analyzeColors(fg, bg) {
    var a = parseHexColor(fg);
    var b = parseHexColor(bg);
    var ratio = contrastRatio(fg, bg);
    var inverted = false;
    if (a && b) inverted = relativeLuminance(a) > relativeLuminance(b);
    var level = 'ok';
    var problems = [];
    if (!a || !b) {
      level = 'danger';
      problems.push({ code: 'invalid_color', level: 'danger', message: '색상 값은 #000000 형식의 16진수로 입력해 주세요.' });
    } else {
      if (ratio < 3) {
        level = 'danger';
        problems.push({
          code: 'low_contrast',
          level: 'danger',
          message: '⚠️ 전경색과 배경색의 대비가 너무 낮습니다(대비 ' + ratio.toFixed(2) + ':1). 스캐너가 QR 코드를 인식하지 못할 수 있으니 4.5:1 이상으로 바꿔 주세요.'
        });
      } else if (ratio < 4.5) {
        level = 'warn';
        problems.push({
          code: 'mid_contrast',
          level: 'warn',
          message: '⚠️ 전경색과 배경색의 대비가 낮은 편입니다(대비 ' + ratio.toFixed(2) + ':1). 4.5:1 이상을 권장하며, 인식이 안 될 수 있습니다.'
        });
      }
      if (inverted) {
        level = level === 'danger' ? 'danger' : 'warn';
        problems.push({
          code: 'inverted',
          level: 'warn',
          message: '⚠️ 전경색이 배경색보다 밝은 반전 색상입니다. 최신 카메라 앱은 대부분 읽지만 일부 구형 스캐너나 인쇄물에서는 인식되지 않을 수 있습니다.'
        });
      }
    }
    return { contrast: ratio, inverted: inverted, level: level, problems: problems };
  }

  function quietZoneWarning(quiet) {
    var q = Number(quiet);
    if (!isFinite(q) || q >= 4) return null;
    return {
      code: 'quiet_zone',
      level: 'warn',
      message: q <= 0
        ? '⚠️ 여백(Quiet zone)이 0칸이면 QR 주위의 빈 공간이 없어 인식률이 크게 떨어집니다. 4칸 이상을 권장합니다.'
        : '⚠️ 여백(Quiet zone)이 ' + q + '칸입니다. QR 표준은 4칸 이상의 여백을 권장합니다.'
    };
  }

  /* ---------- 파일명 ---------- */

  function sanitizeFilename(name, fallback) {
    var out = str(name)
      .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/[\/\\<>:"|?*]/g, '')
      .replace(/\s+/g, '-')
      .replace(/^\.+/, '')
      .replace(/[.\- ]+$/g, '');
    if (out.length > 80) out = out.slice(0, 80);
    out = out.replace(/[.\- ]+$/g, '');
    return out || str(fallback) || 'qr-code';
  }

  function buildDownloadName(kind, ext, size, extra) {
    var k = sanitizeFilename(kind || 'qr', 'qr').toLowerCase();
    var suffix = extra ? '-' + sanitizeFilename(extra, '').slice(0, 40) : '';
    var sizePart = size ? '-' + String(parseInt(size, 10) || 0) + 'px' : '';
    return 'qr-' + k + suffix + sizePart + '.' + sanitizeFilename(ext || 'png', 'png').toLowerCase();
  }

  function buildCardFilename(ssid) {
    var safe = sanitizeFilename(ssid, 'network');
    if (safe.length > 40) safe = safe.slice(0, 40);
    return 'wifi-card-' + safe + '.png';
  }

  /* ---------- QR 인코더 (qrcode-generator 래퍼) ---------- */

  var MAX_BYTE_CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };
  var ECC_LEVELS = ['L', 'M', 'Q', 'H'];

  function normalizeEcc(ecc) {
    var e = str(ecc).toUpperCase();
    return ECC_LEVELS.indexOf(e) >= 0 ? e : 'M';
  }

  /* ISO/IEC 18004 바이트 모드(UTF-8), 버전 1~40 자동 선택, 외부 CDN 없음 */
  function encodeQR(text, ecc) {
    var content = str(text);
    if (!content) return fail('empty', 'QR 코드로 만들 내용이 없습니다.');
    if (typeof global.qrcode !== 'function') {
      return fail('encoder', 'QR 인코더를 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.');
    }
    var level = normalizeEcc(ecc);
    var bytes = byteLength(content);
    if (bytes > MAX_BYTE_CAPACITY[level]) {
      return fail('overflow', '내용이 너무 깁니다(' + bytes + '바이트). 오류 복원 ' + level + '의 최대 용량은 ' + MAX_BYTE_CAPACITY[level] + '바이트입니다. 내용을 줄이거나 오류 복원 수준을 낮춰 보세요.');
    }
    try {
      // qrcode-generator의 기본 stringToBytes는 1바이트 절단이므로 UTF-8 변환기로 바꿉니다.
      if (global.qrcode.stringToBytesFuncs && global.qrcode.stringToBytesFuncs['UTF-8']) {
        global.qrcode.stringToBytes = global.qrcode.stringToBytesFuncs['UTF-8'];
      }
      var qr = global.qrcode(0, level);
      qr.addData(content, 'Byte');
      qr.make();
      var count = qr.getModuleCount();
      var modules = [];
      for (var r = 0; r < count; r++) {
        var row = new Array(count);
        for (var c = 0; c < count; c++) {
          row[c] = qr.isDark(r, c) ? 1 : 0;
        }
        modules.push(row);
      }
      return succeed(content, {
        kind: 'qr',
        ecc: level,
        count: count,
        version: (count - 17) / 4,
        modules: modules,
        bytes: bytes
      });
    } catch (err) {
      var msg = err && err.message ? String(err.message) : String(err);
      if (/overflow|too long|illegal/i.test(msg)) {
        return fail('overflow', '내용이 너무 길어 QR 코드로 만들 수 없습니다. 내용을 줄이거나 오류 복원 수준을 낮춰 보세요.');
      }
      return fail('encode', 'QR 코드를 만드는 중 문제가 생겼습니다. 입력 내용을 확인해 주세요.');
    }
  }

  function maxBytesFor(ecc) {
    return MAX_BYTE_CAPACITY[normalizeEcc(ecc)];
  }

  /* 요청한 픽셀 크기 이하에서 모듈이 흐려지지 않는 정수 픽셀 배율 선택 */
  function computePixelLayout(count, quiet, requestedSize) {
    var q = Math.max(0, parseInt(quiet, 10) || 0);
    var total = count + q * 2;
    var req = Math.max(32, parseInt(requestedSize, 10) || 512);
    var cell = Math.max(1, Math.floor(req / total));
    var size = cell * total;
    return { total: total, quiet: q, cell: cell, size: size, requested: req };
  }

  /* ---------- 판독 결과 분류 (QR 이미지 판독기) ---------- */

  function classifyQRPayload(text) {
    var s = str(text).trim();
    if (!s) return { kind: 'empty', label: '빈 내용', isUrl: false };
    if (/^WIFI:/i.test(s)) return { kind: 'wifi', label: 'Wi-Fi 접속 정보', isUrl: false };
    if (/^BEGIN:VCARD/i.test(s)) return { kind: 'vcard', label: '연락처(vCard)', isUrl: false };
    if (/^mailto:/i.test(s)) return { kind: 'email', label: '이메일', isUrl: false };
    if (/^tel:/i.test(s)) return { kind: 'tel', label: '전화번호', isUrl: false };
    if (/^SMSTO:/i.test(s)) return { kind: 'sms', label: '문자 메시지', isUrl: false };
    if (/^(?:javascript|data|vbscript|file):/i.test(s)) {
      return { kind: 'danger', label: '위험한 주소 형식', isUrl: false, dangerous: true };
    }
    if (/^https?:\/\//i.test(s) && !/\s/.test(s)) {
      return { kind: 'url', label: '웹 링크(URL)', isUrl: true, url: s };
    }
    if (looksLikeBareUrl(s)) {
      return { kind: 'url', label: '웹 링크(URL)', isUrl: true, url: 'https://' + s };
    }
    return { kind: 'text', label: '일반 텍스트', isUrl: false };
  }

  /* ---------- 일괄 생성 (CSV/텍스트) ---------- */

  var BULK_MAX_ITEMS = 200;

  /* CSV 한 줄 파싱 — 큰따옴표로 감싼 필드와 "" 이스케이프 지원 */
  function parseCsvLine(line) {
    var out = [];
    var cur = '';
    var inQuotes = false;
    var s = str(line);
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (s.charAt(i + 1) === '"') { cur += '"'; i++; }
          else inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"' && cur === '') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function looksLikeUrlInput(value) {
    var s = cleanLine(value);
    if (!s) return false;
    if (/^https?:\/\//i.test(s) && !/\s/.test(s)) return true;
    return looksLikeBareUrl(s);
  }

  /* 텍스트 입력 → { entries, errors, errorCount, ... }. 줄 단위 또는 CSV(이름,내용) 지원 */
  function parseBulkInput(text, options) {
    var o = options || {};
    var max = parseInt(o.max, 10);
    if (!isFinite(max) || max < 1) max = BULK_MAX_ITEMS;
    if (max > BULK_MAX_ITEMS) max = BULK_MAX_ITEMS;
    var ecc = normalizeEcc(o.ecc || 'M');
    var autoHttpsOn = o.autoHttps !== false;
    var capacity = MAX_BYTE_CAPACITY[ecc];
    var raw = str(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = raw.split('\n');
    var entries = [];
    var errors = [];
    var headerSkipped = false;
    var headerChecked = false;
    var emptyLines = 0;
    var overLimit = 0;
    for (var i = 0; i < lines.length; i++) {
      var lineNo = i + 1;
      var line = lines[i].trim();
      if (!line) { emptyLines += 1; continue; }
      if (!headerChecked) {
        headerChecked = true;
        var hf = parseCsvLine(line);
        if (hf.length >= 2 &&
            /^(?:이름|제목|파일명|name|title|filename)$/i.test(hf[0].trim()) &&
            /^(?:내용|링크|주소|url|link|content|text|qr|data)$/i.test(hf[1].trim())) {
          headerSkipped = true;
          continue;
        }
      }
      var fields = parseCsvLine(line);
      var name = '';
      var content = '';
      if (fields.length >= 2) {
        name = fields[0].trim();
        content = fields.slice(1).join(',').trim();
      } else {
        content = fields[0].trim();
      }
      if (!content) {
        errors.push({ line: lineNo, reason: 'empty_content', message: '내용이 비어 있습니다.', text: line });
        continue;
      }
      if (/^(?:javascript|data|vbscript|file):/i.test(content)) {
        errors.push({ line: lineNo, reason: 'dangerous_scheme', message: 'javascript:·data: 같은 위험한 주소 형식은 넣을 수 없습니다.', text: line });
        continue;
      }
      if (entries.length >= max) {
        overLimit += 1;
        continue;
      }
      var payload = content;
      if (autoHttpsOn && looksLikeBareUrl(content)) payload = 'https://' + content;
      var bytes = byteLength(payload);
      if (bytes > capacity) {
        errors.push({ line: lineNo, reason: 'too_long', message: '내용이 너무 깁니다(' + bytes + '바이트, 오류 복원 ' + ecc + ' 최대 ' + capacity + '바이트).', text: line });
        continue;
      }
      entries.push({
        index: entries.length + 1,
        line: lineNo,
        name: name,
        content: content,
        payload: payload,
        bytes: bytes,
        kind: isUrlLike(payload) ? 'url' : 'text'
      });
    }
    if (overLimit > 0) {
      errors.push({ line: 0, reason: 'over_limit', message: '최대 ' + max + '건을 넘어 ' + overLimit + '건은 제외했습니다.', count: overLimit });
    }
    var errorCount = 0;
    for (var e = 0; e < errors.length; e++) errorCount += errors[e].count || 1;
    return {
      ok: entries.length > 0,
      entries: entries,
      errors: errors,
      errorCount: errorCount,
      overLimit: overLimit,
      headerSkipped: headerSkipped,
      emptyLines: emptyLines,
      max: max,
      ecc: ecc
    };
  }

  function padNumber(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  /* 같은 이름은 -2, -3 … 으로 중복을 피하고 길이를 제한한다 */
  function ensureUniqueName(name, used, maxLen) {
    var limit = maxLen || 120;
    var base = str(name) || 'file';
    var extMatch = base.match(/(\.[^.\/\\]+)$/);
    var ext = extMatch ? extMatch[1] : '';
    var stem = ext ? base.slice(0, base.length - ext.length) : base;
    if (stem.length + ext.length > limit) stem = stem.slice(0, Math.max(1, limit - ext.length));
    var candidate = stem + ext;
    if (!used) return candidate;
    var has = (typeof used.has === 'function')
      ? function (k) { return used.has(k); }
      : function (k) { return hasOwn.call(used, k); };
    var add = (typeof used.add === 'function')
      ? function (k) { used.add(k); }
      : function (k) { used[k] = true; };
    var out = candidate;
    var n = 2;
    while (has(out)) {
      var suffix = '-' + n;
      var cut = Math.max(1, limit - ext.length - suffix.length);
      out = stem.slice(0, cut) + suffix + ext;
      n += 1;
    }
    add(out);
    return out;
  }

  /* CSV 이름 → 안전한 PNG 파일명. 이름이 없으면 qr-001.png */
  function buildBulkFilename(entry, index, used) {
    var e = entry || {};
    var stem = '';
    if (e.name) {
      stem = sanitizeFilename(e.name, '').replace(/\.(?:png|svg)$/i, '');
      if (stem.length > 60) stem = stem.slice(0, 60).replace(/[.\- ]+$/g, '');
    }
    if (!stem) stem = 'qr-' + padNumber((parseInt(index, 10) || 0) + 1, 3);
    return ensureUniqueName(stem + '.png', used, 100);
  }

  /* ---------- ZIP (무압축 store, 외부 라이브러리 없음) ---------- */

  var CRC_TABLE = null;

  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str(text));
    var s = str(text);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++; }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') return encodeUtf8(input);
    return new Uint8Array(0);
  }

  function dosDateTime(date) {
    var d = date instanceof Date ? date : new Date();
    var year = Math.max(1980, d.getFullYear());
    return {
      time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31),
      date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
    };
  }

  function createZipBlob(entries, options) {
    if (typeof Blob === 'undefined') throw new Error('Blob을 사용할 수 없는 환경입니다.');
    if (!Array.isArray(entries) || entries.length === 0) throw new Error('ZIP에 넣을 파일이 없습니다.');
    if (entries.length > 65535) throw new Error('ZIP에는 65,535개까지 넣을 수 있습니다.');
    var opts = options || {};
    var dt = dosDateTime(opts.date);
    var used = {};
    var localParts = [];
    var centralParts = [];
    var centralSize = 0;
    var offset = 0;

    function makeHeader(size) {
      var u8 = new Uint8Array(size);
      return { u8: u8, dv: new DataView(u8.buffer) };
    }

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i] || {};
      var name = ensureUniqueName(sanitizeFilename(entry.name || ('file-' + (i + 1)), 'file'), used, 120);
      var nameBytes = encodeUtf8(name);
      var data = toBytes(entry.bytes || entry.data || new Uint8Array(0));
      var size = data.length;
      if (size > 0xFFFFFFFE || offset > 0xFFFFFFFE) throw new Error('4GB를 넘는 ZIP은 지원하지 않습니다.');
      var crc = crc32(data);

      var lh = makeHeader(30);
      lh.dv.setUint32(0, 0x04034B50, true);
      lh.dv.setUint16(4, 20, true);
      lh.dv.setUint16(6, 0x0800, true); // UTF-8 파일명
      lh.dv.setUint16(8, 0, true); // method = store
      lh.dv.setUint16(10, dt.time, true);
      lh.dv.setUint16(12, dt.date, true);
      lh.dv.setUint32(14, crc, true);
      lh.dv.setUint32(18, size, true);
      lh.dv.setUint32(22, size, true);
      lh.dv.setUint16(26, nameBytes.length, true);
      lh.dv.setUint16(28, 0, true);

      var localHeader = new Uint8Array(30 + nameBytes.length);
      localHeader.set(lh.u8.subarray(0, 30), 0);
      localHeader.set(nameBytes, 30);
      localParts.push(localHeader, data);
      var localOffset = offset;
      offset += 30 + nameBytes.length + size;

      var ch = makeHeader(46);
      ch.dv.setUint32(0, 0x02014B50, true);
      ch.dv.setUint16(4, 20, true);
      ch.dv.setUint16(6, 20, true);
      ch.dv.setUint16(8, 0x0800, true);
      ch.dv.setUint16(10, 0, true);
      ch.dv.setUint16(12, dt.time, true);
      ch.dv.setUint16(14, dt.date, true);
      ch.dv.setUint32(16, crc, true);
      ch.dv.setUint32(20, size, true);
      ch.dv.setUint32(24, size, true);
      ch.dv.setUint16(28, nameBytes.length, true);
      ch.dv.setUint16(30, 0, true);
      ch.dv.setUint16(32, 0, true);
      ch.dv.setUint16(34, 0, true);
      ch.dv.setUint16(36, 0, true);
      ch.dv.setUint32(38, 0, true);
      ch.dv.setUint32(42, localOffset, true);
      var centralHeader = new Uint8Array(46 + nameBytes.length);
      centralHeader.set(ch.u8.subarray(0, 46), 0);
      centralHeader.set(nameBytes, 46);
      centralParts.push(centralHeader);
      centralSize += 46 + nameBytes.length;
    }

    var eocd = makeHeader(22);
    eocd.dv.setUint32(0, 0x06054B50, true);
    eocd.dv.setUint16(4, 0, true);
    eocd.dv.setUint16(6, 0, true);
    eocd.dv.setUint16(8, entries.length, true);
    eocd.dv.setUint16(10, entries.length, true);
    eocd.dv.setUint32(12, centralSize, true);
    eocd.dv.setUint32(16, offset, true);
    eocd.dv.setUint16(20, 0, true);

    return new Blob(localParts.concat(centralParts, [eocd.u8]), { type: 'application/zip' });
  }

  global.QRCore = {
    cleanLine: cleanLine,
    byteLength: byteLength,
    looksLikeBareUrl: looksLikeBareUrl,
    autoHttps: autoHttps,
    isUrlLike: isUrlLike,
    analyzeUrlTextWarnings: analyzeUrlTextWarnings,
    buildTextPayload: buildTextPayload,
    escapeWifi: escapeWifi,
    normalizeWifiSecurity: normalizeWifiSecurity,
    buildWifiPayload: buildWifiPayload,
    escapeVCardText: escapeVCardText,
    foldVCardLine: foldVCardLine,
    normalizeUrl: normalizeUrl,
    normalizePhone: normalizePhone,
    isEmailLike: isEmailLike,
    buildVCard: buildVCard,
    buildEmailPayload: buildEmailPayload,
    buildTelPayload: buildTelPayload,
    buildSmsPayload: buildSmsPayload,
    parseHexColor: parseHexColor,
    relativeLuminance: relativeLuminance,
    contrastRatio: contrastRatio,
    analyzeColors: analyzeColors,
    quietZoneWarning: quietZoneWarning,
    sanitizeFilename: sanitizeFilename,
    buildDownloadName: buildDownloadName,
    buildCardFilename: buildCardFilename,
    encodeQR: encodeQR,
    maxBytesFor: maxBytesFor,
    computePixelLayout: computePixelLayout,
    classifyQRPayload: classifyQRPayload,
    parseCsvLine: parseCsvLine,
    looksLikeUrlInput: looksLikeUrlInput,
    parseBulkInput: parseBulkInput,
    ensureUniqueName: ensureUniqueName,
    buildBulkFilename: buildBulkFilename,
    crc32: crc32,
    encodeUtf8: encodeUtf8,
    toBytes: toBytes,
    dosDateTime: dosDateTime,
    createZipBlob: createZipBlob,
    BULK_MAX_ITEMS: BULK_MAX_ITEMS,
    ECC_LEVELS: ECC_LEVELS
  };
})(typeof window !== 'undefined' ? window : this);
