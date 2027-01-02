/* 모두닷 QR 툴 — QR 이미지 판독기 (scanner.html)
 * 이미지 파일(선택·드래그&드롭·클립보드 붙여넣기) 속 QR 코드를 브라우저 안에서 판독합니다.
 * BarcodeDetector(지원 브라우저) 우선 → 내장 jsQR(Apache-2.0) 폴백. 서버 전송·저장 없음.
 */
(function () {
  'use strict';

  var C = window.QRCore;
  if (!C) return;

  var MAX_SIDE_PRIMARY = 1800;
  var MAX_SIDE_FALLBACK = 1100;
  var MAX_FILE_BYTES = 20 * 1024 * 1024;
  var PHISH_URL = 'https://networktool.modudot.com/phishing-check.html';
  var EMPTY_TEXT = '이미지를 넣으면 여기에 QR 판독 결과가 표시됩니다.';

  var dom = {};
  var busy = false;
  var seq = 0;
  var objectUrl = null;
  var lastResult = null;

  var IDS = [
    'scan-drop', 'scan-file', 'scan-pick', 'scan-paste', 'scan-clear',
    'scan-preview-wrap', 'scan-preview', 'scan-empty', 'scan-error', 'scan-result',
    'scan-type', 'scan-meta', 'scan-text', 'scan-url-box', 'scan-phish-link',
    'scan-copy', 'scan-copy-status'
  ];

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, ch) { return ch.toUpperCase(); });
  }

  function cacheDom() {
    for (var i = 0; i < IDS.length; i++) dom[toCamel(IDS[i])] = document.getElementById(IDS[i]);
  }

  function setState(value) {
    document.documentElement.dataset.scanState = value;
  }

  function setCopyStatus(text, isError) {
    dom.scanCopyStatus.textContent = text || '';
    dom.scanCopyStatus.classList.toggle('is-error', !!isError);
  }

  function revokePreview() {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  function resetOutput(message) {
    revokePreview();
    lastResult = null;
    dom.scanPreview.removeAttribute('src');
    dom.scanPreviewWrap.hidden = true;
    dom.scanResult.hidden = true;
    dom.scanUrlBox.hidden = true;
    dom.scanError.hidden = true;
    dom.scanError.textContent = '';
    dom.scanText.textContent = '';
    dom.scanType.textContent = 'QR';
    dom.scanMeta.textContent = '';
    setCopyStatus('', false);
    dom.scanEmpty.hidden = false;
    dom.scanEmpty.textContent = message || EMPTY_TEXT;
    setState('empty');
  }

  function showError(message) {
    dom.scanEmpty.hidden = true;
    dom.scanResult.hidden = true;
    dom.scanUrlBox.hidden = true;
    dom.scanError.hidden = false;
    dom.scanError.textContent = message;
    setState('error');
  }

  /* ---------------- 이미지 불러오기 ---------------- */

  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('이미지를 읽지 못했습니다. PNG·JPG·WebP 등 브라우저가 열 수 있는 이미지인지 확인해 주세요.'));
      };
      img.src = url;
    });
  }

  function showPreview(url, img) {
    revokePreview();
    objectUrl = url;
    dom.scanPreview.src = url;
    dom.scanPreviewWrap.hidden = false;
    dom.scanEmpty.hidden = true;
    dom.scanPreview.setAttribute('alt', '선택한 QR 이미지 미리보기 (' + (img.naturalWidth || img.width) + '×' + (img.naturalHeight || img.height) + 'px)');
  }

  function makeCanvas(img, maxSide) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    var scale = Math.min(1, maxSide / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext('2d');
    // 투명 PNG도 모듈 대비가 유지되도록 흰 바탕에 합성한다
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    return canvas;
  }

  /* ---------------- 판독 엔진 ---------------- */

  function tryBarcodeDetector(canvas) {
    return new Promise(function (resolve) {
      if (typeof window.BarcodeDetector !== 'function') { resolve(null); return; }
      var supported;
      try {
        supported = (typeof window.BarcodeDetector.getSupportedFormats === 'function')
          ? window.BarcodeDetector.getSupportedFormats()
          : Promise.resolve(['qr_code']);
      } catch (err) {
        resolve(null);
        return;
      }
      Promise.resolve(supported).then(function (formats) {
        if (formats && formats.indexOf && formats.indexOf('qr_code') < 0) { resolve(null); return; }
        var detector;
        try {
          detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch (err) {
          resolve(null);
          return;
        }
        Promise.resolve(detector.detect(canvas)).then(function (codes) {
          if (codes && codes.length && codes[0] && codes[0].rawValue) {
            resolve({ text: String(codes[0].rawValue), engine: 'BarcodeDetector' });
          } else {
            resolve(null);
          }
        }, function () { resolve(null); });
      }, function () { resolve(null); });
    });
  }

  function tryJsQr(canvas) {
    if (!canvas || typeof window.jsQR !== 'function') return null;
    var ctx = canvas.getContext('2d');
    var imageData;
    try {
      imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch (err) {
      return null;
    }
    var found = null;
    try {
      found = window.jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
    } catch (err) {
      found = null;
    }
    if (found && found.data) return { text: String(found.data), engine: 'jsQR' };
    return null;
  }

  function decodeImage(img) {
    var canvas = makeCanvas(img, MAX_SIDE_PRIMARY);
    if (!canvas) return Promise.resolve(null);
    return tryBarcodeDetector(canvas).then(function (res) {
      if (res) return res;
      var quick = tryJsQr(canvas);
      if (quick) return quick;
      var smaller = makeCanvas(img, MAX_SIDE_FALLBACK);
      if (!smaller) return null;
      return tryBarcodeDetector(smaller).then(function (res2) {
        return res2 || tryJsQr(smaller);
      });
    });
  }

  /* ---------------- 결과 표시 ---------------- */

  function showResult(found, img) {
    var text = found.text;
    lastResult = found;
    var info = C.classifyQRPayload(text);

    dom.scanEmpty.hidden = true;
    dom.scanError.hidden = true;
    dom.scanError.textContent = '';
    dom.scanResult.hidden = false;
    dom.scanType.textContent = info.label;
    dom.scanText.textContent = text;
    dom.scanMeta.textContent = '판독 방식: ' + found.engine + ' · 이미지 ' + (img.naturalWidth || img.width) + '×' +
      (img.naturalHeight || img.height) + 'px · 원문 ' + text.length + '자';
    dom.scanUrlBox.hidden = !info.isUrl;
    dom.scanPhishLink.setAttribute('href', PHISH_URL);
    if (info.dangerous) {
      dom.scanError.hidden = false;
      dom.scanError.textContent = '⚠️ javascript:·data: 같은 위험한 주소 형식이 담겨 있습니다. 링크로 열지 마세요.';
    }
    setCopyStatus('', false);

    document.documentElement.dataset.scanKind = info.kind;
    document.documentElement.dataset.scanEngine = found.engine;
    document.documentElement.dataset.scanTextLength = String(text.length);
    setState('ok');
  }

  function processBlob(blob) {
    if (!blob) return;
    if (blob.type && blob.type.indexOf('image/') !== 0) {
      showError('이미지 파일이 아닙니다. PNG·JPG·WebP 등 이미지 파일을 넣어 주세요.');
      return;
    }
    if (blob.size > MAX_FILE_BYTES) {
      showError('이미지가 너무 큽니다(' + Math.round(blob.size / 1024 / 1024) + 'MB). 20MB 이하의 이미지를 넣어 주세요.');
      return;
    }
    if (busy) return;
    busy = true;
    seq += 1;
    var mySeq = seq;
    resetOutput('QR 코드를 찾고 있습니다…');
    dom.scanPreviewWrap.hidden = true;
    setState('decoding');

    loadImage(blob).then(function (loaded) {
      if (mySeq !== seq) { URL.revokeObjectURL(loaded.url); return null; }
      showPreview(loaded.url, loaded.img);
      return decodeImage(loaded.img).then(function (found) {
        if (mySeq !== seq) return;
        busy = false;
        if (found) {
          showResult(found, loaded.img);
        } else {
          showError('QR 코드를 찾지 못했습니다. QR이 너무 작거나 흐리면 인식되지 않을 수 있습니다. 원본 이미지나 고해상도 스크린샷으로 다시 시도해 보세요.');
        }
      });
    }).catch(function (err) {
      if (mySeq !== seq) return;
      busy = false;
      showError(err && err.message ? err.message : '이미지를 처리하지 못했습니다. 다른 이미지로 다시 시도해 주세요.');
    });
  }

  /* ---------------- 복사 · 붙여넣기 ---------------- */

  function copyResult() {
    if (!lastResult) return;
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      setCopyStatus('이 브라우저에서는 클립보드 복사를 지원하지 않습니다. 원문을 길게 눌러 복사해 주세요.', true);
      return;
    }
    navigator.clipboard.writeText(lastResult.text).then(function () {
      setCopyStatus('✅ 원문을 클립보드에 복사했습니다.', false);
    }, function () {
      setCopyStatus('⚠️ 브라우저가 클립보드 복사를 막았습니다. 원문을 길게 눌러 복사해 주세요.', true);
    });
  }

  function pasteFromClipboard() {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      showError('이 브라우저에서는 클립보드 읽기를 지원하지 않습니다. 이미지를 복사한 뒤 Ctrl+V(맥 ⌘V)로 붙여넣거나 ‘이미지 선택’을 이용해 주세요.');
      return;
    }
    navigator.clipboard.read().then(function (items) {
      for (var i = 0; i < items.length; i++) {
        var types = items[i].types || [];
        for (var t = 0; t < types.length; t++) {
          var type = types[t];
          if (type && type.indexOf('image/') === 0) {
            items[i].getType(type).then(function (blob) { processBlob(blob); }, function () {
              showError('클립보드의 이미지를 읽지 못했습니다. 이미지 선택을 이용해 주세요.');
            });
            return;
          }
        }
      }
      showError('클립보드에 이미지가 없습니다. 이미지를 복사한 뒤 다시 시도해 주세요.');
    }, function () {
      showError('브라우저가 클립보드 읽기를 막았습니다. 이미지 선택 또는 Ctrl+V 붙여넣기를 이용해 주세요.');
    });
  }

  function handlePasteEvent(e) {
    if (!e.clipboardData) return;
    var items = e.clipboardData.items || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        var file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          processBlob(file);
          return;
        }
      }
    }
  }

  function clearAll() {
    seq += 1;
    busy = false;
    resetOutput();
    dom.scanFile.value = '';
  }

  function bindEvents() {
    dom.scanDrop.addEventListener('click', function () { dom.scanFile.click(); });
    dom.scanDrop.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dom.scanFile.click(); }
    });
    dom.scanPick.addEventListener('click', function () { dom.scanFile.click(); });
    dom.scanFile.addEventListener('change', function () {
      var file = dom.scanFile.files && dom.scanFile.files[0];
      if (file) processBlob(file);
      dom.scanFile.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (evt) {
      dom.scanDrop.addEventListener(evt, function (e) {
        e.preventDefault();
        dom.scanDrop.classList.add('is-drag');
      });
    });
    ['dragleave', 'dragend'].forEach(function (evt) {
      dom.scanDrop.addEventListener(evt, function () { dom.scanDrop.classList.remove('is-drag'); });
    });
    dom.scanDrop.addEventListener('drop', function (e) {
      e.preventDefault();
      dom.scanDrop.classList.remove('is-drag');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) processBlob(files[0]);
    });
    dom.scanPaste.addEventListener('click', pasteFromClipboard);
    dom.scanClear.addEventListener('click', clearAll);
    dom.scanCopy.addEventListener('click', copyResult);
    document.addEventListener('paste', handlePasteEvent);
  }

  function init() {
    cacheDom();
    bindEvents();
    resetOutput();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
