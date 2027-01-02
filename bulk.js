/* 모두닷 QR 툴 — CSV·텍스트 일괄 QR 생성기 (bulk.html)
 * 줄 단위/CSV(이름,내용) 목록 → QR 썸네일 미리보기 → PNG 일괄 생성 → 로컬 ZIP 다운로드.
 * 최대 200건, 오류 건수 표시, 파일명 자동 안전화. 모든 처리는 브라우저 안에서만 이뤄집니다.
 */
(function () {
  'use strict';

  var C = window.QRCore;
  if (!C) return;

  var THUMB_MAX = 88;
  var QUIET = 4;
  var FILE_MAX_BYTES = 1024 * 1024;

  var dom = {};
  var state = { size: 512, ecc: 'M', autoHttps: true };
  var results = [];
  var errors = [];
  var generating = false;
  var renderTimer = null;
  var renderSeq = 0;

  var IDS = [
    'bulk-input', 'bulk-file', 'bulk-file-name', 'bulk-auto-https', 'bulk-size', 'bulk-ecc',
    'bulk-sample', 'bulk-clear', 'bulk-summary', 'bulk-errors', 'bulk-grid', 'bulk-empty',
    'bulk-download', 'bulk-status'
  ];

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, ch) { return ch.toUpperCase(); });
  }

  function cacheDom() {
    for (var i = 0; i < IDS.length; i++) dom[toCamel(IDS[i])] = document.getElementById(IDS[i]);
  }

  function setStatus(text, isError) {
    dom.bulkStatus.textContent = text || '';
    dom.bulkStatus.classList.toggle('is-error', !!isError);
  }

  function readSettings() {
    state.size = parseInt(dom.bulkSize.value, 10) || 512;
    state.ecc = dom.bulkEcc.value || 'M';
    state.autoHttps = !!dom.bulkAutoHttps.checked;
  }

  /* ---------------- QR 그리기 ---------------- */

  function paintQr(canvas, qr, cell) {
    var total = qr.count + QUIET * 2;
    canvas.width = total * cell;
    canvas.height = total * cell;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < qr.count; r++) {
      var row = qr.modules[r];
      var c = 0;
      while (c < qr.count) {
        if (row[c]) {
          var start = c;
          while (c < qr.count && row[c]) c++;
          ctx.fillRect((start + QUIET) * cell, (r + QUIET) * cell, (c - start) * cell, cell);
        } else {
          c++;
        }
      }
    }
  }

  function canvasToPngBytes(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('PNG를 만들지 못했습니다.')); return; }
        if (typeof blob.arrayBuffer === 'function') {
          blob.arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }, reject);
        } else {
          var fr = new FileReader();
          fr.onload = function () { resolve(new Uint8Array(fr.result)); };
          fr.onerror = function () { reject(new Error('PNG를 읽지 못했습니다.')); };
          fr.readAsArrayBuffer(blob);
        }
      }, 'image/png');
    });
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 6000);
  }

  /* ---------------- 렌더 ---------------- */

  function renderErrors() {
    dom.bulkErrors.textContent = '';
    var shown = 0;
    for (var i = 0; i < errors.length && shown < 8; i++) {
      var err = errors[i];
      var p = document.createElement('p');
      p.className = 'warn-line danger';
      p.textContent = (err.line ? '줄 ' + err.line + ': ' : '') + (err.message || '오류');
      dom.bulkErrors.appendChild(p);
      shown += 1;
    }
    var extra = errors.length - shown;
    if (extra > 0) {
      var more = document.createElement('p');
      more.className = 'warn-line danger';
      more.textContent = '외 ' + extra + '건의 오류가 더 있습니다.';
      dom.bulkErrors.appendChild(more);
    }
  }

  function renderGrid() {
    dom.bulkGrid.textContent = '';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < results.length; i++) {
      var item = results[i];
      var fig = document.createElement('figure');
      fig.className = 'bulk-item';
      var canvas = document.createElement('canvas');
      var total = item.qr.count + QUIET * 2;
      var cell = Math.max(1, Math.floor(THUMB_MAX / total));
      paintQr(canvas, item.qr, cell);
      canvas.style.width = canvas.width + 'px';
      canvas.style.height = canvas.height + 'px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', item.filename + ' QR 미리보기');
      var cap = document.createElement('figcaption');
      var strong = document.createElement('strong');
      strong.textContent = item.filename;
      var span = document.createElement('span');
      span.textContent = item.entry.payload;
      cap.appendChild(strong);
      cap.appendChild(span);
      fig.appendChild(canvas);
      fig.appendChild(cap);
      frag.appendChild(fig);
    }
    dom.bulkGrid.appendChild(frag);
  }

  function renderNow() {
    readSettings();
    var inputVal = dom.bulkInput.value;
    var parsed = C.parseBulkInput(inputVal, { ecc: state.ecc, autoHttps: state.autoHttps });

    results = [];
    errors = parsed.errors.slice();
    var used = {};
    for (var i = 0; i < parsed.entries.length; i++) {
      var entry = parsed.entries[i];
      var enc = C.encodeQR(entry.payload, state.ecc);
      if (!enc.ok) {
        errors.push({ line: entry.line, reason: 'encode', message: enc.message || 'QR 코드를 만들지 못했습니다.' });
        continue;
      }
      entry.qr = enc;
      results.push({
        entry: entry,
        qr: enc,
        filename: C.buildBulkFilename(entry, results.length, used)
      });
    }
    var errorCount = 0;
    for (var e = 0; e < errors.length; e++) errorCount += errors[e].count || 1;

    renderGrid();
    renderErrors();

    var hasInput = inputVal.trim().length > 0;
    if (!hasInput) {
      dom.bulkSummary.textContent = '';
      dom.bulkEmpty.hidden = false;
    } else if (results.length === 0) {
      dom.bulkSummary.textContent = '생성 가능 0건 · 오류 ' + errorCount + '건';
      dom.bulkEmpty.hidden = false;
      dom.bulkEmpty.textContent = '생성할 수 있는 항목이 없습니다. 오류 내용을 확인해 주세요.';
    } else {
      dom.bulkSummary.textContent = '생성 가능 ' + results.length + '건 · 오류 ' + errorCount + '건' +
        (parsed.headerSkipped ? ' (머리글 1줄은 건너뜀)' : '') +
        ' · PNG ' + state.size + 'px · 오류 복원 ' + state.ecc;
      dom.bulkEmpty.hidden = true;
    }

    dom.bulkDownload.disabled = results.length === 0 || generating;
    dom.bulkDownload.textContent = results.length > 0
      ? '⬇ ZIP 다운로드 (' + results.length + '개)'
      : '⬇ ZIP 다운로드';
    if (hasInput) setStatus('', false);

    renderSeq += 1;
    document.documentElement.dataset.bulkRender = String(renderSeq);
    document.documentElement.dataset.bulkValid = String(results.length);
    document.documentElement.dataset.bulkErrors = String(errorCount);
    document.documentElement.dataset.bulkState = results.length > 0 ? 'ok' : (hasInput ? 'error' : 'empty');
  }

  function requestRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(function () {
      renderTimer = null;
      renderNow();
    }, 140);
  }

  /* ---------------- ZIP 다운로드 ---------------- */

  function buildZip() {
    if (generating || results.length === 0) return Promise.resolve();
    generating = true;
    dom.bulkDownload.disabled = true;
    var snapshot = results.slice();
    var size = state.size;
    var zipEntries = [];
    var canvas = document.createElement('canvas');
    var idx = 0;

    function step() {
      if (idx >= snapshot.length) return Promise.resolve();
      var item = snapshot[idx];
      var layout = C.computePixelLayout(item.qr.count, QUIET, size);
      paintQr(canvas, item.qr, layout.cell);
      dom.bulkStatus.textContent = 'ZIP 만드는 중… ' + (idx + 1) + '/' + snapshot.length;
      return canvasToPngBytes(canvas).then(function (bytes) {
        zipEntries.push({ name: item.filename, bytes: bytes });
        idx += 1;
        return step();
      });
    }

    return step().then(function () {
      var blob = C.createZipBlob(zipEntries, { date: new Date() });
      var filename = 'qr-bulk-' + zipEntries.length + '.zip';
      triggerDownload(blob, filename);
      document.documentElement.dataset.bulkZipName = filename;
      document.documentElement.dataset.bulkZipSize = String(blob.size);
      dom.bulkStatus.textContent = '✅ ZIP 파일을 저장했습니다 (' + zipEntries.length + '개 · ' + Math.max(1, Math.round(blob.size / 1024)) + 'KB).';
      dom.bulkStatus.classList.remove('is-error');
    }, function (err) {
      dom.bulkStatus.textContent = '⚠️ ' + (err && err.message ? err.message : 'ZIP을 만들지 못했습니다. 다시 시도해 주세요.');
      dom.bulkStatus.classList.add('is-error');
    }).then(function () {
      generating = false;
      dom.bulkDownload.disabled = results.length === 0;
    });
  }

  /* ---------------- 파일 · 예시 · 초기화 ---------------- */

  function handleFile(file) {
    if (!file) return;
    if (file.size > FILE_MAX_BYTES) {
      setStatus('⚠️ 파일이 너무 큽니다(' + Math.round(file.size / 1024) + 'KB). 1MB 이하의 CSV·TXT 파일을 올려 주세요.', true);
      dom.bulkFile.value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      dom.bulkInput.value = String(reader.result || '').replace(/^\uFEFF/, '');
      dom.bulkFileName.textContent = '불러온 파일: ' + file.name + ' (' + Math.max(1, Math.round(file.size / 1024)) + 'KB)';
      dom.bulkInput.dispatchEvent(new Event('input', { bubbles: true }));
      renderNow();
    };
    reader.onerror = function () {
      setStatus('⚠️ 파일을 읽지 못했습니다. 다른 파일로 다시 시도해 주세요.', true);
    };
    reader.readAsText(file, 'utf-8');
  }

  function fillSample() {
    dom.bulkInput.value = '이름,내용\n매장 안내,https://example.com/store\n테이블 1번,example.com/table1\nhttps://example.com/menu';
    dom.bulkFileName.textContent = '예시 목록을 채웠습니다';
    renderNow();
  }

  function clearAll() {
    dom.bulkInput.value = '';
    dom.bulkFile.value = '';
    dom.bulkFileName.textContent = '파일을 고르면 내용이 위 칸에 채워집니다 (1MB 이하, UTF-8 권장)';
    setStatus('', false);
    renderNow();
  }

  function bindEvents() {
    dom.bulkInput.addEventListener('input', requestRender);
    dom.bulkAutoHttps.addEventListener('change', renderNow);
    dom.bulkSize.addEventListener('change', renderNow);
    dom.bulkEcc.addEventListener('change', renderNow);
    dom.bulkFile.addEventListener('change', function () {
      var file = dom.bulkFile.files && dom.bulkFile.files[0];
      handleFile(file);
    });
    dom.bulkSample.addEventListener('click', fillSample);
    dom.bulkClear.addEventListener('click', clearAll);
    dom.bulkDownload.addEventListener('click', function () { buildZip(); });
  }

  function init() {
    cacheDom();
    bindEvents();
    readSettings();
    renderNow();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
