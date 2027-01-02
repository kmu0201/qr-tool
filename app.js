/* 모두닷 QR 툴 — 화면 동작
 * 탭 전환, 입력 → QR 미리보기(Canvas), PNG·SVG 다운로드, 이미지 복사,
 * Wi-Fi 안내 카드(1200×1600 PNG) 합성. 모든 처리는 브라우저 안에서만 이뤄집니다.
 * 사용자 입력은 createElement·textContent로만 화면에 표시하며 HTML 문자열 주입 API를 사용하지 않습니다.
 */
(function () {
  'use strict';

  var C = window.QRCore;
  if (!C) return;

  var dom = {};
  var tabButtons = [];
  var state = {
    tab: 'url',
    contactType: 'email',
    size: 512,
    quiet: 4,
    ecc: 'M',
    fg: '#000000',
    bg: '#ffffff'
  };
  var view = null;
  var renderTimer = null;
  var renderSeq = 0;

  var IDS = [
    'url-text', 'url-auto-https',
    'wifi-ssid', 'wifi-password', 'wifi-security', 'wifi-hidden', 'wifi-password-note',
    'wifi-card-title', 'wifi-card-subtitle',
    'vcard-name', 'vcard-org', 'vcard-title', 'vcard-tel', 'vcard-email', 'vcard-url',
    'contact-email-fields', 'contact-tel-fields', 'contact-sms-fields',
    'contact-email-to', 'contact-email-subject', 'contact-email-body',
    'contact-tel-phone', 'contact-sms-phone', 'contact-sms-message',
    'qr-size', 'qr-quiet', 'qr-ecc', 'qr-fg', 'qr-bg', 'qr-fg-hex', 'qr-bg-hex',
    'btn-swap-color', 'btn-reset-color',
    'qr-preview', 'qr-empty', 'qr-info', 'qr-warnings',
    'dl-png', 'dl-svg', 'copy-img', 'copy-status',
    'payload-details', 'payload-out',
    'preview-layout', 'wifi-card-block', 'wifi-card-preview', 'card-empty', 'dl-card',
    'panel-url', 'panel-wifi', 'panel-vcard', 'panel-contact'
  ];

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, ch) { return ch.toUpperCase(); });
  }

  function cacheDom() {
    for (var i = 0; i < IDS.length; i++) {
      dom[toCamel(IDS[i])] = document.getElementById(IDS[i]);
    }
    tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab-btn'));
  }

  /* ---------------- 탭 ---------------- */

  function switchTab(tab, shouldRender) {
    if (tab !== 'url' && tab !== 'wifi' && tab !== 'vcard' && tab !== 'contact') tab = 'url';
    state.tab = tab;
    tabButtons.forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    ['url', 'wifi', 'vcard', 'contact'].forEach(function (name) {
      var panel = dom['panel' + name.charAt(0).toUpperCase() + name.slice(1)];
      if (panel) panel.hidden = name !== tab;
    });
    if (shouldRender !== false) renderNow();
  }

  function bindTabs() {
    tabButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.getAttribute('data-tab'));
      });
      btn.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var idx = tabButtons.indexOf(btn);
        var step = e.key === 'ArrowRight' ? 1 : -1;
        var next = tabButtons[(idx + step + tabButtons.length) % tabButtons.length];
        next.focus();
        switchTab(next.getAttribute('data-tab'));
      });
    });
  }

  /* ---------------- 입력 수집 ---------------- */

  function readSettings() {
    state.size = parseInt(dom.qrSize.value, 10) || 512;
    state.quiet = parseInt(dom.qrQuiet.value, 10);
    if (!isFinite(state.quiet)) state.quiet = 4;
    state.ecc = dom.qrEcc.value || 'M';
    state.fg = String(dom.qrFg.value || '#000000').toLowerCase();
    state.bg = String(dom.qrBg.value || '#ffffff').toLowerCase();

    var checked = document.querySelector('input[name="contact-type"]:checked');
    state.contactType = checked ? checked.value : 'email';
    dom.contactEmailFields.hidden = state.contactType !== 'email';
    dom.contactTelFields.hidden = state.contactType !== 'tel';
    dom.contactSmsFields.hidden = state.contactType !== 'sms';

    var noPass = dom.wifiSecurity.value === 'nopass';
    dom.wifiPassword.disabled = noPass;
    dom.wifiPasswordNote.textContent = noPass
      ? '암호화 없음(개방 네트워크)에는 비밀번호가 QR에 들어가지 않습니다.'
      : '표준 WIFI:T:... 형식으로 만들며 특수문자( ; : , \\ " )는 자동으로 이스케이프합니다.';
  }

  function collect() {
    var extra = [];
    var res;
    if (state.tab === 'url') {
      res = C.buildTextPayload(dom.urlText.value, { autoHttps: dom.urlAutoHttps.checked });
    } else if (state.tab === 'wifi') {
      var security = dom.wifiSecurity.value;
      var password = dom.wifiPassword.value;
      res = C.buildWifiPayload({
        ssid: dom.wifiSsid.value,
        password: password,
        security: security,
        hidden: dom.wifiHidden.checked
      });
      if (res.ok) {
        if (security === 'WPA' && password.length === 0) {
          extra.push({ level: 'warn', message: '⚠️ 비밀번호가 비어 있습니다. 개방 네트워크라면 암호화 방식을 "없음"으로 바꿔 주세요.' });
        } else if (security === 'WPA' && password.length < 8) {
          extra.push({ level: 'warn', message: '⚠️ WPA/WPA2/WPA3 비밀번호는 보통 8자 이상입니다. 실제 Wi-Fi 비밀번호와 다시 확인해 주세요.' });
        }
        if (/\s$/.test(dom.wifiSsid.value) || /^\s/.test(dom.wifiSsid.value)) {
          extra.push({ level: 'warn', message: '⚠️ 네트워크 이름(SSID) 앞뒤에 공백이 있습니다. 실제 SSID와 같은지 확인해 주세요.' });
        }
      }
    } else if (state.tab === 'vcard') {
      res = C.buildVCard({
        name: dom.vcardName.value,
        org: dom.vcardOrg.value,
        title: dom.vcardTitle.value,
        tel: dom.vcardTel.value,
        email: dom.vcardEmail.value,
        url: dom.vcardUrl.value
      });
    } else if (state.contactType === 'email') {
      res = C.buildEmailPayload({
        to: dom.contactEmailTo.value,
        subject: dom.contactEmailSubject.value,
        body: dom.contactEmailBody.value
      });
    } else if (state.contactType === 'tel') {
      res = C.buildTelPayload({ phone: dom.contactTelPhone.value });
    } else {
      res = C.buildSmsPayload({
        phone: dom.contactSmsPhone.value,
        message: dom.contactSmsMessage.value
      });
    }
    if (res && extra.length) res.warnings = (res.warnings || []).concat(extra);
    return res;
  }

  /* ---------------- 렌더 ---------------- */

  function renderWarnings(list) {
    dom.qrWarnings.textContent = '';
    for (var i = 0; i < list.length; i++) {
      var p = document.createElement('p');
      p.className = 'warn-line' + (list[i].level === 'danger' ? ' danger' : '');
      p.textContent = list[i].message;
      dom.qrWarnings.appendChild(p);
    }
  }

  function setCopyStatus(text, isError) {
    dom.copyStatus.textContent = text || '';
    dom.copyStatus.classList.toggle('is-error', !!isError);
  }

  function renderNow() {
    readSettings();
    dom.qrFgHex.textContent = state.fg;
    dom.qrBgHex.textContent = state.bg;

    var res = collect() || { ok: false, message: '내용을 입력해 주세요.' };
    var qr = null;
    var layout = null;
    var ok = !!res.ok;
    var message = res.message || '';

    if (ok) {
      var enc = C.encodeQR(res.payload, state.ecc);
      if (enc.ok) {
        qr = enc;
        layout = C.computePixelLayout(enc.count, state.quiet, state.size);
      } else {
        ok = false;
        message = enc.message;
      }
    }

    var warnings = [];
    var colorInfo = C.analyzeColors(state.fg, state.bg);
    warnings = warnings.concat(colorInfo.problems);
    var quietWarn = C.quietZoneWarning(state.quiet);
    if (quietWarn) warnings.push(quietWarn);
    if (res.warnings) warnings = warnings.concat(res.warnings);
    renderWarnings(warnings);

    if (ok && qr && layout) {
      paintPreview(qr, layout);
      dom.qrPreview.hidden = false;
      dom.qrEmpty.hidden = true;
      dom.qrInfo.textContent = 'QR 버전 ' + qr.version + ' · ' + qr.count + '×' + qr.count +
        ' 모듈 · 오류 복원 ' + state.ecc + ' · 여백 ' + state.quiet + '칸 · 출력 ' +
        layout.size + '×' + layout.size + 'px · ' + qr.bytes + '바이트';
      dom.dlPng.disabled = false;
      dom.dlSvg.disabled = false;
      dom.copyImg.disabled = false;
      dom.payloadDetails.hidden = false;
      dom.payloadOut.textContent = qr.payload;
    } else {
      dom.qrPreview.hidden = true;
      dom.qrEmpty.hidden = false;
      dom.qrEmpty.textContent = message || '내용을 입력하면 QR 코드가 여기에 표시됩니다.';
      dom.qrInfo.textContent = '';
      dom.dlPng.disabled = true;
      dom.dlSvg.disabled = true;
      dom.copyImg.disabled = true;
      dom.payloadDetails.hidden = true;
      dom.payloadOut.textContent = '';
      setCopyStatus('', false);
    }

    view = (ok && qr && layout) ? {
      payload: qr.payload,
      kind: res.kind || 'text',
      qr: qr,
      layout: layout
    } : null;

    var isWifi = state.tab === 'wifi';
    dom.wifiCardBlock.hidden = !isWifi;
    dom.previewLayout.classList.toggle('has-card', isWifi);
    if (isWifi) {
      if (view) {
        renderWifiCardPreview(view);
        dom.wifiCardPreview.hidden = false;
        dom.cardEmpty.hidden = true;
        dom.dlCard.disabled = false;
      } else {
        dom.wifiCardPreview.hidden = true;
        dom.cardEmpty.hidden = false;
        dom.dlCard.disabled = true;
      }
    } else {
      dom.dlCard.disabled = true;
    }

    renderSeq += 1;
    document.documentElement.dataset.qrRender = String(renderSeq);
    document.documentElement.dataset.qrPending = '0';
    document.documentElement.dataset.qrState = view ? 'ok' : 'empty';
    document.documentElement.dataset.qrTab = state.tab;
  }

  function requestRender() {
    if (renderTimer) clearTimeout(renderTimer);
    document.documentElement.dataset.qrPending = '1';
    renderTimer = setTimeout(function () {
      renderTimer = null;
      renderNow();
    }, 50);
  }

  /* ---------------- QR 그리기 ---------------- */

  function paintQr(canvas, qr, fg, bg, quiet, cell) {
    var total = qr.count + quiet * 2;
    canvas.width = total * cell;
    canvas.height = total * cell;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = fg;
    for (var r = 0; r < qr.count; r++) {
      var row = qr.modules[r];
      var c = 0;
      while (c < qr.count) {
        if (row[c]) {
          var start = c;
          while (c < qr.count && row[c]) c++;
          ctx.fillRect((start + quiet) * cell, (r + quiet) * cell, (c - start) * cell, cell);
        } else {
          c++;
        }
      }
    }
  }

  function paintPreview(qr, layout) {
    var cell = Math.max(2, Math.floor(300 / layout.total));
    paintQr(dom.qrPreview, qr, state.fg, state.bg, state.quiet, cell);
  }

  function buildSvg(qr, fg, bg, quiet, layout) {
    var ns = 'http://www.w3.org/2000/svg';
    var total = layout.total;
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('xmlns', ns);
    svg.setAttribute('version', '1.1');
    svg.setAttribute('viewBox', '0 0 ' + total + ' ' + total);
    svg.setAttribute('width', String(layout.size));
    svg.setAttribute('height', String(layout.size));
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR 코드');
    var title = document.createElementNS(ns, 'title');
    title.textContent = 'QR 코드 — 모두닷 QR 툴';
    svg.appendChild(title);
    var bgRect = document.createElementNS(ns, 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', String(total));
    bgRect.setAttribute('height', String(total));
    bgRect.setAttribute('fill', bg);
    svg.appendChild(bgRect);
    var d = '';
    for (var r = 0; r < qr.count; r++) {
      var row = qr.modules[r];
      var c = 0;
      while (c < qr.count) {
        if (row[c]) {
          var start = c;
          while (c < qr.count && row[c]) c++;
          var w = c - start;
          d += 'M' + (start + quiet) + ' ' + (r + quiet) + 'h' + w + 'v1h-' + w + 'z';
        } else {
          c++;
        }
      }
    }
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fg);
    svg.appendChild(path);
    return svg;
  }

  /* ---------------- 다운로드 · 복사 ---------------- */

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function makePngBlob(callback) {
    if (!view) return;
    var canvas = document.createElement('canvas');
    paintQr(canvas, view.qr, state.fg, state.bg, state.quiet, view.layout.cell);
    canvas.toBlob(function (blob) {
      if (!blob) {
        setCopyStatus('PNG를 만들지 못했습니다. 다시 시도해 주세요.', true);
        return;
      }
      callback(blob);
    }, 'image/png');
  }

  function downloadPng() {
    if (!view) return;
    makePngBlob(function (blob) {
      /* 파일명은 요청 크기(512px)가 아니라 모듈 정수 배율로 정해진 실제 출력 픽셀 크기를 쓴다 */
      triggerDownload(blob, C.buildDownloadName(view.kind, 'png', view.layout.size));
      setCopyStatus('✅ PNG 파일을 저장했습니다.', false);
    });
  }

  function downloadSvg() {
    if (!view) return;
    var svg = buildSvg(view.qr, state.fg, state.bg, state.quiet, view.layout);
    var xml = new XMLSerializer().serializeToString(svg);
    var blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + xml + '\n'], { type: 'image/svg+xml' });
    triggerDownload(blob, C.buildDownloadName(view.kind, 'svg', view.layout.size));
    setCopyStatus('✅ SVG 파일을 저장했습니다.', false);
  }

  function copyImage() {
    if (!view) return;
    if (!navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof window.ClipboardItem !== 'function') {
      setCopyStatus('이 브라우저에서는 이미지 복사를 지원하지 않습니다. PNG 저장을 이용해 주세요.', true);
      return;
    }
    makePngBlob(function (blob) {
      var item;
      try {
        item = new window.ClipboardItem({ 'image/png': blob });
      } catch (err) {
        setCopyStatus('이 브라우저에서는 이미지 복사를 지원하지 않습니다. PNG 저장을 이용해 주세요.', true);
        return;
      }
      var pending;
      try {
        pending = navigator.clipboard.write([item]);
      } catch (err) {
        pending = Promise.reject(err);
      }
      Promise.resolve(pending).then(function () {
        setCopyStatus('✅ 이미지를 클립보드에 복사했습니다. 원하는 곳에 붙여넣기(Ctrl+V) 하세요.', false);
      }, function () {
        setCopyStatus('⚠️ 브라우저가 클립보드 복사를 막았습니다. 권한을 허용하거나 PNG 저장을 이용해 주세요.', true);
      });
    });
  }

  /* ---------------- Wi-Fi 안내 카드 ---------------- */

  var CARD_W = 1200;
  var CARD_H = 1600;
  var CARD_FONT = '"Pretendard", "Pretendard Variable", "Noto Sans CJK KR", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", "맑은 고딕", Arial, sans-serif';

  function roundRectPath(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth, startSize, minSize, weight) {
    for (var s = startSize; s >= minSize; s -= 2) {
      ctx.font = weight + ' ' + s + 'px ' + CARD_FONT;
      if (ctx.measureText(text).width <= maxWidth) return s;
    }
    return minSize;
  }

  function truncateToWidth(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    var out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + '…';
  }

  function fitSingleLine(ctx, text, maxWidth, startSize, minSize, weight) {
    for (var s = startSize; s >= minSize; s -= 2) {
      ctx.font = weight + ' ' + s + 'px ' + CARD_FONT;
      if (ctx.measureText(text).width <= maxWidth) return { size: s, text: text };
    }
    ctx.font = weight + ' ' + minSize + 'px ' + CARD_FONT;
    return { size: minSize, text: truncateToWidth(ctx, text, maxWidth) };
  }

  function wrapByChars(ctx, text, maxWidth) {
    var lines = [];
    var cur = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\n') {
        lines.push(cur);
        cur = '';
        continue;
      }
      var test = cur + ch;
      if (cur !== '' && ctx.measureText(test).width > maxWidth) {
        var sp = cur.lastIndexOf(' ');
        if (sp > 0 && ch !== ' ') {
          lines.push(cur.slice(0, sp));
          cur = cur.slice(sp + 1) + ch;
        } else {
          lines.push(cur);
          cur = ch;
        }
      } else {
        cur = test;
      }
    }
    if (cur !== '' || lines.length === 0) lines.push(cur);
    return lines;
  }

  function wrapText(ctx, text, maxWidth, maxLines, startSize, minSize, weight) {
    var size = minSize;
    var lines = null;
    for (var s = startSize; s >= minSize; s -= 2) {
      ctx.font = weight + ' ' + s + 'px ' + CARD_FONT;
      var candidate = wrapByChars(ctx, text, maxWidth);
      if (candidate.length <= maxLines) {
        size = s;
        lines = candidate;
        break;
      }
    }
    if (!lines) {
      size = minSize;
      ctx.font = weight + ' ' + minSize + 'px ' + CARD_FONT;
      lines = wrapByChars(ctx, text, maxWidth);
      if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        lines[maxLines - 1] = truncateToWidth(ctx, lines[maxLines - 1] + '…', maxWidth);
      }
    }
    return { size: size, lines: lines };
  }

  function renderWifiCard(canvas, model) {
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    var ctx = canvas.getContext('2d');
    ctx.textBaseline = 'alphabetic';

    // 배경: 네이비 그라데이션 + 에메랄드 글로우
    var bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
    bg.addColorStop(0, '#0b2545');
    bg.addColorStop(0.55, '#10365e');
    bg.addColorStop(1, '#0d2c4f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
    var glow = ctx.createRadialGradient(150, 60, 10, 150, 60, 560);
    glow.addColorStop(0, 'rgba(16, 185, 129, 0.30)');
    glow.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, CARD_W, 600);

    // 브랜드 줄
    ctx.textAlign = 'left';
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(98, 88, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(98, 88, 21, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#e6eefb';
    ctx.font = '700 30px ' + CARD_FONT;
    ctx.fillText('모두닷 · QR 툴', 132, 99);

    if (model.hidden) {
      var badgeText = '숨김 네트워크';
      ctx.font = '700 26px ' + CARD_FONT;
      var bw = ctx.measureText(badgeText).width + 48;
      var bx = CARD_W - 96 - bw;
      roundRectPath(ctx, bx, 60, bw, 54, 27);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(182, 240, 220, 0.55)';
      ctx.lineWidth = 2;
      roundRectPath(ctx, bx, 60, bw, 54, 27);
      ctx.stroke();
      ctx.fillStyle = '#eafff7';
      ctx.textAlign = 'center';
      ctx.fillText(badgeText, bx + bw / 2, 97);
      ctx.textAlign = 'left';
    }

    // 제목 · 부제
    ctx.textAlign = 'center';
    var title = model.title || 'Wi-Fi 접속 안내';
    var tSize = fitText(ctx, title, 1020, 78, 44, '800');
    ctx.font = '800 ' + tSize + 'px ' + CARD_FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(truncateToWidth(ctx, title, 1020), CARD_W / 2, 208);
    if (model.subtitle) {
      var sSize = fitText(ctx, model.subtitle, 1020, 32, 24, '500');
      ctx.font = '500 ' + sSize + 'px ' + CARD_FONT;
      ctx.fillStyle = '#b6f0dc';
      ctx.fillText(truncateToWidth(ctx, model.subtitle, 1020), CARD_W / 2, 268);
    }

    // 흰색 라운드 카드
    var cx = 64;
    var cy = 320;
    var cw = CARD_W - 128;
    var ch = CARD_H - cy - 64;
    ctx.save();
    ctx.shadowColor = 'rgba(4, 18, 38, 0.35)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, cx, cy, cw, ch, 48);
    ctx.fill();
    ctx.restore();

    // QR (여백 포함)
    var total = model.qr.count + model.quiet * 2;
    var cell = Math.max(1, Math.floor(600 / total));
    var qrPx = cell * total;
    var qx = Math.round((CARD_W - qrPx) / 2);
    var qy = cy + 44;

    ctx.fillStyle = model.bg;
    roundRectPath(ctx, qx - 10, qy - 10, qrPx + 20, qrPx + 20, 26);
    ctx.fill();

    ctx.fillStyle = model.fg;
    for (var r = 0; r < model.qr.count; r++) {
      var row = model.qr.modules[r];
      var c = 0;
      while (c < model.qr.count) {
        if (row[c]) {
          var start = c;
          while (c < model.qr.count && row[c]) c++;
          ctx.fillRect(qx + (start + model.quiet) * cell, qy + (r + model.quiet) * cell, (c - start) * cell, cell);
        } else {
          c++;
        }
      }
    }

    // 텍스트 영역
    var innerX = 132;
    var innerW = CARD_W - innerX * 2;
    var y = qy + qrPx + 78;
    ctx.textAlign = 'left';
    ctx.font = '700 28px ' + CARD_FONT;
    ctx.fillStyle = '#667085';
    ctx.fillText('Wi-Fi 이름', innerX, y);

    y += 76;
    var ssidBlock = wrapText(ctx, model.ssid, innerW, 2, 60, 34, '800');
    ctx.font = '800 ' + ssidBlock.size + 'px ' + CARD_FONT;
    ctx.fillStyle = '#0b2545';
    for (var li = 0; li < ssidBlock.lines.length; li++) {
      ctx.fillText(ssidBlock.lines[li], innerX, y);
      y += Math.round(ssidBlock.size * 1.24);
    }

    y += 24;
    ctx.font = '700 28px ' + CARD_FONT;
    ctx.fillStyle = '#667085';
    ctx.fillText('비밀번호', innerX, y);
    y += 76;
    if (model.hasPassword) {
      var pwLine = fitSingleLine(ctx, model.password, innerW, 58, 30, '700');
      ctx.font = '700 ' + pwLine.size + 'px ' + CARD_FONT;
      ctx.fillStyle = '#0b2545';
      ctx.fillText(pwLine.text, innerX, y);
    } else {
      ctx.font = '700 44px ' + CARD_FONT;
      ctx.fillStyle = '#667085';
      ctx.fillText('비밀번호 없음 · 개방 네트워크', innerX, y);
    }

    // 하단 구분선 · 푸터
    var footerY = cy + ch - 44;
    ctx.strokeStyle = '#e4e9f2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(innerX, footerY - 50);
    ctx.lineTo(CARD_W - innerX, footerY - 50);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '600 28px ' + CARD_FONT;
    ctx.fillStyle = '#98a2b3';
    ctx.fillText('모두닷 QR 툴 · qrtool.modudot.com', CARD_W / 2, footerY);
  }

  function renderWifiCardPreview(v) {
    renderWifiCard(dom.wifiCardPreview, {
      qr: v.qr,
      fg: state.fg,
      bg: state.bg,
      quiet: state.quiet,
      ssid: dom.wifiSsid.value,
      password: dom.wifiPassword.value,
      hasPassword: dom.wifiSecurity.value !== 'nopass',
      hidden: dom.wifiHidden.checked,
      title: dom.wifiCardTitle.value.trim(),
      subtitle: dom.wifiCardSubtitle.value.trim()
    });
  }

  function downloadCard() {
    if (!view || state.tab !== 'wifi') return;
    dom.wifiCardPreview.toBlob(function (blob) {
      if (!blob) {
        setCopyStatus('카드 PNG를 만들지 못했습니다. 다시 시도해 주세요.', true);
        return;
      }
      triggerDownload(blob, C.buildCardFilename(dom.wifiSsid.value || 'network'));
      setCopyStatus('✅ Wi-Fi 카드 PNG(1200×1600px)를 저장했습니다.', false);
    }, 'image/png');
  }

  /* ---------------- 이벤트 연결 ---------------- */

  function bindEvents() {
    var inputs = document.querySelectorAll('#tool input, #tool select, #tool textarea');
    Array.prototype.forEach.call(inputs, function (input) {
      if (input.type === 'radio') {
        input.addEventListener('change', requestRender);
      } else if (input.type === 'color') {
        input.addEventListener('input', requestRender);
        input.addEventListener('change', requestRender);
      } else {
        input.addEventListener('input', requestRender);
        input.addEventListener('change', requestRender);
      }
    });

    dom.dlPng.addEventListener('click', downloadPng);
    dom.dlSvg.addEventListener('click', downloadSvg);
    dom.copyImg.addEventListener('click', copyImage);
    dom.dlCard.addEventListener('click', downloadCard);

    dom.btnSwapColor.addEventListener('click', function () {
      var fg = dom.qrFg.value;
      var bg = dom.qrBg.value;
      dom.qrFg.value = bg;
      dom.qrBg.value = fg;
      renderNow();
    });
    dom.btnResetColor.addEventListener('click', function () {
      dom.qrFg.value = '#000000';
      dom.qrBg.value = '#ffffff';
      renderNow();
    });
  }

  function init() {
    cacheDom();
    bindTabs();
    bindEvents();
    switchTab('url', false);
    renderNow();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
