/* 모두닷 QR 툴 — QR 포스터 생성기 (poster.html)
 * A4/A5 300dpi 캔버스에 제목·부제·하단 안내 문구·QR 코드를 합성하고
 * 인쇄 / PDF 저장(@media print 전용 화면)과 PNG 다운로드를 제공합니다.
 * 모든 처리는 브라우저 안에서만 이뤄지며 입력값을 서버로 보내지 않습니다.
 */
(function () {
  'use strict';

  var C = window.QRCore;
  if (!C) return;

  var DPI = 300;
  var MM_PER_INCH = 25.4;
  var PAPERS = {
    a4: { w: 210, h: 297, label: 'A4' },
    a5: { w: 148, h: 210, label: 'A5' }
  };
  var TEMPLATES = ['classic', 'band', 'dark'];
  var FONT = '"Pretendard", "Pretendard Variable", "Noto Sans CJK KR", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", "맑은 고딕", Arial, sans-serif';
  var NAVY = '#0b2545';
  var QR_ECC = 'M';
  var QUIET = 4;

  var dom = {};
  var state = { paper: 'a4', template: 'classic', accent: '#0b2545', type: 'url' };
  var swatches = [];
  var view = null;
  var renderTimer = null;
  var renderSeq = 0;

  var IDS = [
    'poster-title', 'poster-subtitle', 'poster-footer',
    'poster-url', 'poster-wifi-ssid', 'poster-wifi-password', 'poster-wifi-security',
    'poster-url-fields', 'poster-wifi-fields',
    'poster-paper', 'poster-template', 'poster-accent', 'poster-accent-hex',
    'poster-sample', 'poster-clear',
    'poster-preview', 'poster-empty', 'poster-info', 'poster-warnings',
    'poster-print', 'poster-download', 'poster-status',
    'poster-print-root', 'poster-print-img'
  ];

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, ch) { return ch.toUpperCase(); });
  }

  function cacheDom() {
    for (var i = 0; i < IDS.length; i++) dom[toCamel(IDS[i])] = document.getElementById(IDS[i]);
    swatches = Array.prototype.slice.call(document.querySelectorAll('.swatch'));
  }

  function mmToPx(mm) { return mm * DPI / MM_PER_INCH; }
  function pxToMm(px) { return px * MM_PER_INCH / DPI; }

  function ensurePageStyle() {
    var st = document.getElementById('poster-page-style');
    if (!st) {
      st = document.createElement('style');
      st.id = 'poster-page-style';
      document.head.appendChild(st);
    }
    return st;
  }

  /* ---------------- 입력 ---------------- */

  function readSettings() {
    state.paper = dom.posterPaper.value === 'a5' ? 'a5' : 'a4';
    var t = dom.posterTemplate.value;
    state.template = TEMPLATES.indexOf(t) >= 0 ? t : 'classic';
    var ac = String(dom.posterAccent.value || NAVY).toLowerCase();
    if (!C.parseHexColor(ac)) ac = NAVY;
    state.accent = ac;
    dom.posterAccentHex.textContent = ac;
    var checked = document.querySelector('input[name="poster-type"]:checked');
    state.type = checked && checked.value === 'wifi' ? 'wifi' : 'url';
    dom.posterUrlFields.hidden = state.type !== 'url';
    dom.posterWifiFields.hidden = state.type !== 'wifi';
  }

  function collect() {
    var title = C.cleanLine(dom.posterTitle.value);
    if (!title) return { ok: false, message: '제목을 입력해 주세요.' };
    var subtitle = C.cleanLine(dom.posterSubtitle.value);
    var footer = String(dom.posterFooter.value || '').replace(/\r\n?/g, '\n').trim();

    var extra = [];
    var res;
    if (state.type === 'wifi') {
      var security = dom.posterWifiSecurity.value;
      var password = dom.posterWifiPassword.value;
      res = C.buildWifiPayload({
        ssid: dom.posterWifiSsid.value,
        password: password,
        security: security,
        hidden: false
      });
      if (!res.ok && /SSID/.test(res.message || '')) return { ok: false, message: '네트워크 이름(SSID)을 입력해 주세요.' };
      if (res.ok) {
        if (security === 'WPA' && password.length === 0) {
          extra.push({ level: 'warn', message: '⚠️ 비밀번호가 비어 있습니다. 개방 네트워크라면 암호화 방식을 "없음"으로 바꿔 주세요.' });
        } else if (security === 'WPA' && password.length < 8) {
          extra.push({ level: 'warn', message: '⚠️ WPA/WPA2/WPA3 비밀번호는 보통 8자 이상입니다. 실제 Wi-Fi 비밀번호와 다시 확인해 주세요.' });
        }
      }
    } else {
      res = C.buildTextPayload(dom.posterUrl.value, { autoHttps: true });
      if (!res.ok) return { ok: false, message: '링크(URL)나 텍스트를 입력해 주세요.' };
    }
    if (!res.ok) return { ok: false, message: res.message || 'QR 내용을 확인해 주세요.' };

    var enc = C.encodeQR(res.payload, QR_ECC);
    if (!enc.ok) return { ok: false, message: enc.message || 'QR 코드를 만들지 못했습니다.' };

    var warnings = extra.concat(res.warnings || []);
    return {
      ok: true,
      title: title,
      subtitle: subtitle,
      footer: footer,
      payload: res.payload,
      kind: res.kind || 'text',
      qr: enc,
      warnings: warnings
    };
  }

  /* ---------------- 캔버스 텍스트 도우미 ---------------- */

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

  function breakLines(ctx, text, maxWidth) {
    var paragraphs = String(text).replace(/\r\n?/g, '\n').split('\n');
    var lines = [];
    for (var p = 0; p < paragraphs.length; p++) {
      var para = paragraphs[p];
      if (para === '') { lines.push(''); continue; }
      var cur = '';
      for (var i = 0; i < para.length; i++) {
        var ch = para.charAt(i);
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
      lines.push(cur);
    }
    return lines;
  }

  function layoutText(ctx, text, maxWidth, maxLines, startPx, minPx, weight) {
    var step = Math.max(1, Math.round(startPx * 0.04));
    var lines = null;
    var size = minPx;
    for (var s = Math.round(startPx); s >= minPx; s -= step) {
      ctx.font = weight + ' ' + s + 'px ' + FONT;
      var cand = breakLines(ctx, text, maxWidth);
      if (cand.length <= maxLines) { size = s; lines = cand; break; }
    }
    if (!lines) {
      size = minPx;
      ctx.font = weight + ' ' + size + 'px ' + FONT;
      lines = breakLines(ctx, text, maxWidth);
      var truncated = lines.length > maxLines;
      if (truncated) {
        lines = lines.slice(0, maxLines);
        var last = lines[maxLines - 1];
        while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
        lines[maxLines - 1] = last + '…';
      }
      return { size: size, lines: lines, truncated: truncated };
    }
    return { size: size, lines: lines, truncated: false };
  }

  function drawTextBlock(ctx, text, cx, y, maxWidth, maxLines, startPx, minPx, weight, color, lhFactor) {
    var block = layoutText(ctx, text, maxWidth, maxLines, startPx, minPx, weight);
    var lh = Math.round(block.size * (lhFactor || 1.22));
    ctx.font = weight + ' ' + block.size + 'px ' + FONT;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var i = 0; i < block.lines.length; i++) ctx.fillText(block.lines[i], cx, y + i * lh);
    block.lineHeight = lh;
    block.height = block.lines.length * lh;
    block.endY = y + block.height;
    return block;
  }

  function drawQr(ctx, qr, boxX, boxY, boxSide) {
    var total = qr.count + QUIET * 2;
    var cell = Math.max(1, Math.floor(boxSide / total));
    var size = cell * total;
    var x0 = Math.round(boxX + (boxSide - size) / 2);
    var y0 = Math.round(boxY + (boxSide - size) / 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0, y0, size, size);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < qr.count; r++) {
      var row = qr.modules[r];
      var c = 0;
      while (c < qr.count) {
        if (row[c]) {
          var start = c;
          while (c < qr.count && row[c]) c++;
          ctx.fillRect(x0 + (start + QUIET) * cell, y0 + (r + QUIET) * cell, (c - start) * cell, cell);
        } else {
          c++;
        }
      }
    }
    return size;
  }

  /* ---------------- 포스터 렌더 (템플릿 3종) ---------------- */

  function paintClassic(ctx, W, H, m) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    var margin = W * 0.075;
    var maxW = W - margin * 2;
    var truncated = [];

    // 상단 강조 바
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, 0, W, Math.round(H * 0.016));

    // 제목 · 부제
    var y = Math.round(H * 0.085);
    var title = drawTextBlock(ctx, m.title, W / 2, y, maxW, 2, W * 0.060, W * 0.036, '800', NAVY, 1.18);
    if (title.truncated) truncated.push('제목');
    y = title.endY;
    if (m.subtitle) {
      y += Math.round(W * 0.012);
      var sub = drawTextBlock(ctx, m.subtitle, W / 2, y, maxW, 2, W * 0.030, W * 0.020, '600', '#475467', 1.3);
      if (sub.truncated) truncated.push('부제');
      y = sub.endY;
    }
    y += Math.round(H * 0.018);
    // 강조 괘선
    var ruleW = Math.round(W * 0.16);
    var ruleH = Math.max(6, Math.round(H * 0.0032));
    ctx.fillStyle = m.accent;
    ctx.fillRect(Math.round((W - ruleW) / 2), y, ruleW, ruleH);

    // QR — 남은 공간의 가운데
    var qrSide = W * 0.46;
    var footerTop = H - H * 0.115;
    var top = y + ruleH + H * 0.02;
    var qrY = Math.round(top + Math.max(0, (footerTop - top - qrSide) / 2));
    var actual = drawQr(ctx, m.qr, (W - qrSide) / 2, qrY, qrSide);

    // 하단 안내 문구
    if (m.footer) {
      var noteTop = footerTop + H * 0.022;
      var note = drawTextBlock(ctx, m.footer, W / 2, noteTop, maxW, 3, W * 0.027, W * 0.018, '600', '#344054', 1.34);
      if (note.truncated) truncated.push('하단 안내 문구');
    }

    // 브랜드 · 하단 바
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, H - Math.round(H * 0.012), W, Math.round(H * 0.012));
    ctx.font = '600 ' + Math.round(W * 0.017) + 'px ' + FONT;
    ctx.fillStyle = '#98a2b3';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('모두닷 · QR 툴 · qrtool.modudot.com', W / 2, H - Math.round(H * 0.022));
    return { qrPx: actual, truncated: truncated };
  }

  function paintBand(ctx, W, H, m) {
    var bandH = Math.round(H * 0.295);
    var bottomH = Math.round(H * 0.068);
    var margin = W * 0.07;
    var maxW = W - margin * 2;
    var truncated = [];

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, 0, W, bandH);

    // 밴드 안 제목 · 부제 (세로 가운데 정렬)
    var titleStart = W * 0.064;
    var subStart = W * 0.031;
    var titleBlock = layoutText(ctx, m.title, maxW, 2, titleStart, W * 0.038, '800');
    if (titleBlock.truncated) truncated.push('제목');
    var titleH = titleBlock.lines.length * Math.round(titleBlock.size * 1.16);
    var subBlock = null;
    var subH = 0;
    if (m.subtitle) {
      var subLayout = layoutText(ctx, m.subtitle, maxW, 2, subStart, W * 0.02, '600');
      subBlock = subLayout;
      if (subLayout.truncated) truncated.push('부제');
      subH = Math.round(W * 0.014) + subLayout.lines.length * Math.round(subLayout.size * 1.3);
    }
    var blockTop = Math.round((bandH - (titleH + subH)) / 2);
    ctx.font = '800 ' + titleBlock.size + 'px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    var ty = blockTop;
    for (var i = 0; i < titleBlock.lines.length; i++) {
      ctx.fillText(titleBlock.lines[i], W / 2, ty);
      ty += Math.round(titleBlock.size * 1.16);
    }
    if (subBlock) {
      ty += Math.round(W * 0.014);
      ctx.font = '600 ' + subBlock.size + 'px ' + FONT;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      for (var j = 0; j < subBlock.lines.length; j++) {
        ctx.fillText(subBlock.lines[j], W / 2, ty);
        ty += Math.round(subBlock.size * 1.3);
      }
    }

    // QR
    var qrSide = W * 0.44;
    var contentTop = bandH + H * 0.05;
    var footerLimit = H - bottomH - H * 0.035;
    var qrY = Math.round(contentTop);
    var actual = drawQr(ctx, m.qr, (W - qrSide) / 2, qrY, qrSide);
    var afterQr = qrY + actual;

    if (m.footer) {
      var noteTop = afterQr + H * 0.03;
      var maxNoteH = Math.max(60, footerLimit - noteTop);
      var note = drawTextBlock(ctx, m.footer, W / 2, noteTop, maxW, 3, W * 0.027, W * 0.018, '600', '#344054', 1.34);
      if (note.truncated || note.height > maxNoteH + 6) truncated.push('하단 안내 문구');
    }

    // 하단 밴드 + 브랜드
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, H - bottomH, W, bottomH);
    ctx.font = '700 ' + Math.round(W * 0.019) + 'px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('모두닷 · QR 툴 · qrtool.modudot.com', W / 2, H - bottomH / 2);
    return { qrPx: actual, truncated: truncated };
  }

  function paintDark(ctx, W, H, m) {
    var margin = W * 0.075;
    var maxW = W - margin * 2;
    var truncated = [];

    ctx.fillStyle = NAVY;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, 0, W, Math.round(H * 0.013));

    var y = Math.round(H * 0.085);
    var title = drawTextBlock(ctx, m.title, W / 2, y, maxW, 2, W * 0.058, W * 0.036, '800', '#ffffff', 1.18);
    if (title.truncated) truncated.push('제목');
    y = title.endY;
    if (m.subtitle) {
      y += Math.round(W * 0.012);
      var sub = drawTextBlock(ctx, m.subtitle, W / 2, y, maxW, 2, W * 0.029, W * 0.020, '600', '#b6c7dd', 1.3);
      if (sub.truncated) truncated.push('부제');
      y = sub.endY;
    }
    y += Math.round(H * 0.018);
    var ruleW = Math.round(W * 0.16);
    var ruleH = Math.max(6, Math.round(H * 0.0032));
    ctx.fillStyle = m.accent;
    ctx.fillRect(Math.round((W - ruleW) / 2), y, ruleW, ruleH);

    // 흰 카드 + QR
    var qrSide = W * 0.42;
    var pad = W * 0.038;
    var cardSide = qrSide + pad * 2;
    var cardX = Math.round((W - cardSide) / 2);
    var cardY = Math.round(y + ruleH + H * 0.028);
    ctx.save();
    ctx.shadowColor = 'rgba(4, 18, 38, 0.45)';
    ctx.shadowBlur = Math.round(W * 0.016);
    ctx.shadowOffsetY = Math.round(W * 0.006);
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, cardX, cardY, cardSide, cardSide, Math.round(W * 0.022));
    ctx.fill();
    ctx.restore();
    var actual = drawQr(ctx, m.qr, cardX + pad, cardY + pad, qrSide);

    // 하단 안내 문구
    if (m.footer) {
      var noteTop = cardY + cardSide + H * 0.03;
      var note = drawTextBlock(ctx, m.footer, W / 2, noteTop, maxW, 3, W * 0.027, W * 0.018, '600', '#d7e3f4', 1.34);
      if (note.truncated) truncated.push('하단 안내 문구');
    }

    // 브랜드 · 하단 바
    ctx.fillStyle = m.accent;
    ctx.fillRect(0, H - Math.round(H * 0.013), W, Math.round(H * 0.013));
    ctx.font = '600 ' + Math.round(W * 0.017) + 'px ' + FONT;
    ctx.fillStyle = '#9fb8d6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('모두닷 · QR 툴 · qrtool.modudot.com', W / 2, H - Math.round(H * 0.024));
    return { qrPx: actual, truncated: truncated };
  }

  function paintPoster(canvas, model) {
    var paper = PAPERS[model.paper] || PAPERS.a4;
    canvas.width = Math.round(mmToPx(paper.w));
    canvas.height = Math.round(mmToPx(paper.h));
    var ctx = canvas.getContext('2d');
    var W = canvas.width;
    var H = canvas.height;
    var m = {
      accent: model.accent,
      title: model.title,
      subtitle: model.subtitle,
      footer: model.footer,
      qr: model.qr
    };
    if (model.template === 'band') return paintBand(ctx, W, H, m);
    if (model.template === 'dark') return paintDark(ctx, W, H, m);
    return paintClassic(ctx, W, H, m);
  }

  /* ---------------- 렌더 ---------------- */

  function renderWarnings(list) {
    dom.posterWarnings.textContent = '';
    for (var i = 0; i < list.length; i++) {
      var p = document.createElement('p');
      p.className = 'warn-line' + (list[i].level === 'danger' ? ' danger' : '');
      p.textContent = list[i].message;
      dom.posterWarnings.appendChild(p);
    }
  }

  function setStatus(text, isError) {
    dom.posterStatus.textContent = text || '';
    dom.posterStatus.classList.toggle('is-error', !!isError);
  }

  function renderNow() {
    readSettings();
    var res = collect() || { ok: false, message: '제목과 QR 내용을 입력해 주세요.' };
    var warnings = [];
    var viewData = null;

    if (res.ok) {
      var metrics = paintPoster(dom.posterPreview, {
        paper: state.paper,
        template: state.template,
        accent: state.accent,
        title: res.title,
        subtitle: res.subtitle,
        footer: res.footer,
        qr: res.qr
      });
      warnings = res.warnings.slice();
      if (state.template === 'band' && C.contrastRatio('#ffffff', state.accent) < 3) {
        warnings.push({ level: 'warn', message: '⚠️ 강조색이 밝아 상단 밴드의 흰 글씨가 잘 안 보일 수 있습니다. 더 진한 강조색을 권장합니다.' });
      }
      if (metrics.truncated.length) {
        warnings.push({ level: 'warn', message: '⚠️ ' + metrics.truncated.join('·') + '이(가) 너무 길어 글자를 줄이거나 일부를 줄여 표시했습니다. 문구를 짧게 바꿔 보세요.' });
      }
      var paper = PAPERS[state.paper];
      var qrMm = (pxToMm(metrics.qrPx)).toFixed(1);
      dom.posterPreview.hidden = false;
      dom.posterEmpty.hidden = true;
      dom.posterInfo.textContent = paper.label + ' ' + paper.w + '×' + paper.h + 'mm · ' + DPI + 'dpi (' +
        dom.posterPreview.width + '×' + dom.posterPreview.height + 'px) · QR ' + qrMm + 'mm · 버전 ' +
        res.qr.version + ' (' + res.qr.count + '×' + res.qr.count + '모듈) · ' + res.qr.bytes + '바이트';
      dom.posterPrint.disabled = false;
      dom.posterDownload.disabled = false;
      viewData = {
        title: res.title,
        paper: state.paper,
        template: state.template,
        qrMm: qrMm,
        width: dom.posterPreview.width,
        height: dom.posterPreview.height
      };
    } else {
      dom.posterPreview.hidden = true;
      dom.posterEmpty.hidden = false;
      dom.posterEmpty.textContent = res.message || '제목과 QR 내용을 입력하면 A4/A5 포스터가 여기에 표시됩니다.';
      dom.posterInfo.textContent = '';
      dom.posterPrint.disabled = true;
      dom.posterDownload.disabled = true;
      setStatus('', false);
      if (res.message && /입력해 주세요/.test(res.message) === false) {
        warnings.push({ level: 'danger', message: res.message });
      }
    }
    renderWarnings(warnings);

    view = viewData;
    renderSeq += 1;
    document.documentElement.dataset.posterRender = String(renderSeq);
    document.documentElement.dataset.posterState = view ? 'ok' : 'empty';
    document.documentElement.dataset.posterPaper = state.paper;
    document.documentElement.dataset.posterTemplate = state.template;
  }

  function requestRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(function () {
      renderTimer = null;
      renderNow();
    }, 60);
  }

  /* ---------------- 저장 · 인쇄 ---------------- */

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

  function downloadPng() {
    if (!view) return;
    dom.posterPreview.toBlob(function (blob) {
      if (!blob) {
        setStatus('PNG를 만들지 못했습니다. 다시 시도해 주세요.', true);
        return;
      }
      var safe = C.sanitizeFilename(view.title, 'poster').slice(0, 40);
      triggerDownload(blob, 'qr-poster-' + view.paper + '-' + safe + '.png');
      setStatus('✅ PNG 파일을 저장했습니다 (' + view.width + '×' + view.height + 'px).', false);
    }, 'image/png');
  }

  function preparePrint() {
    if (!view) return false;
    dom.posterPrintImg.src = dom.posterPreview.toDataURL('image/png');
    dom.posterPrintRoot.classList.toggle('paper-a5', state.paper === 'a5');
    dom.posterPrintRoot.classList.toggle('paper-a4', state.paper !== 'a5');
    ensurePageStyle().textContent = '@page { size: ' + (state.paper === 'a5' ? 'A5' : 'A4') + ' portrait; margin: 0; }';
    return true;
  }

  function doPrint() {
    if (!preparePrint()) return;
    var paper = PAPERS[state.paper];
    setStatus('🖨 인쇄 대화상자에서 용지 ' + paper.label + ', 여백 ‘없음’, ‘배경 그래픽’ 켬을 선택하세요.', false);
    window.print();
  }

  /* ---------------- 이벤트 ---------------- */

  function syncSwatches() {
    for (var i = 0; i < swatches.length; i++) {
      var color = String(swatches[i].getAttribute('data-color') || '').toLowerCase();
      swatches[i].setAttribute('aria-pressed', color === state.accent ? 'true' : 'false');
    }
  }

  function fillSample() {
    dom.posterTitle.value = '매장 Wi-Fi 안내';
    dom.posterSubtitle.value = '휴대폰 카메라로 QR을 비춰 주세요';
    dom.posterFooter.value = '문의는 카운터로 부탁드립니다';
    var urlRadio = document.querySelector('input[name="poster-type"][value="url"]');
    if (urlRadio) urlRadio.checked = true;
    dom.posterUrl.value = 'https://example.com/store';
    dom.posterWifiSsid.value = '';
    dom.posterWifiPassword.value = '';
    renderNow();
  }

  function clearAll() {
    dom.posterTitle.value = '';
    dom.posterSubtitle.value = '';
    dom.posterFooter.value = '';
    dom.posterUrl.value = '';
    dom.posterWifiSsid.value = '';
    dom.posterWifiPassword.value = '';
    setStatus('', false);
    renderNow();
  }

  function bindEvents() {
    var inputs = document.querySelectorAll('#tool input, #tool select, #tool textarea');
    Array.prototype.forEach.call(inputs, function (input) {
      if (input.type === 'file') return;
      if (input.type === 'radio' || input.type === 'color') {
        input.addEventListener('change', function () { readSettings(); syncSwatches(); renderNow(); });
        input.addEventListener('input', function () { readSettings(); syncSwatches(); requestRender(); });
      } else {
        input.addEventListener('input', requestRender);
        input.addEventListener('change', requestRender);
      }
    });

    swatches.forEach(function (btn) {
      btn.addEventListener('click', function () {
        dom.posterAccent.value = btn.getAttribute('data-color');
        readSettings();
        syncSwatches();
        renderNow();
      });
    });

    dom.posterSample.addEventListener('click', fillSample);
    dom.posterClear.addEventListener('click', clearAll);
    dom.posterDownload.addEventListener('click', downloadPng);
    dom.posterPrint.addEventListener('click', doPrint);
    window.addEventListener('beforeprint', preparePrint);
  }

  function init() {
    cacheDom();
    ensurePageStyle();
    bindEvents();
    readSettings();
    syncSwatches();
    renderNow();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
