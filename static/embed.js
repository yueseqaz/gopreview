// 在任意网页引入本脚本：
//   openPreview('合同.docx')
//   openPreview('合同.docx', { download: false, print: false, expires, sig, onReady, onError })
//   openPreview.warmup(['docx', 'xlsx', 'pdf'])   // 空闲时预先下载渲染库
// 也可以写成 <script src="/preview/embed.js" data-warmup="docx,xlsx,pdf"></script> 自动预热。
(function () {
  var script = document.currentScript;
  var base = new URL('.', script.src).href;
  var origin = new URL(base).origin;

  function node(tag, css, text) {
    var n = document.createElement(tag);
    n.style.cssText = css;
    if (text) n.textContent = text;
    return n;
  }

  window.openPreview = function (file, settings) {
    settings = settings || {};
    var query = { file: file };
    ['expires', 'sig', 'theme'].forEach(function (k) { if (settings[k]) query[k] = settings[k]; });
    ['download', 'print', 'toolbar'].forEach(function (k) { if (settings[k] === false) query[k] = '0'; });

    var mask = node('div', 'position:fixed;inset:0;z-index:99999;background:rgba(15,20,35,.6);padding:3vh 4vw;display:flex;flex-direction:column');
    var button = node('button', 'align-self:flex-end;margin-bottom:8px;padding:5px 16px;border:0;border-radius:8px;background:#fff;color:#222;cursor:pointer', '关闭 ✕');
    var stage = node('div', 'position:relative;flex:1;border-radius:10px;overflow:hidden;background:#eef1f6');
    // 点击后立即显示的占位界面，不依赖任何网络请求。
    var wait = node('div', 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#748094;font:14px system-ui,sans-serif');
    var spin = node('div', 'width:36px;height:36px;border-radius:50%;border:3px solid #8884;border-top-color:#3b6ff5');
    wait.append(spin, node('div', '', '正在打开 ' + String(file).split('/').pop()));
    if (spin.animate) spin.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 800, iterations: Infinity });
    var frame = node('iframe', 'position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0');
    frame.allow = 'fullscreen';
    frame.title = '文件预览';

    function reveal() {
      frame.style.opacity = '1';
      wait.remove();
    }
    function onMessage(e) {
      if (e.source !== frame.contentWindow || e.origin !== origin || !e.data) return;
      if (e.data.type === 'preview:shell') reveal();
      else if (e.data.type === 'preview:ready') { reveal(); if (settings.onReady) settings.onReady(); }
      else if (e.data.type === 'preview:error') { reveal(); if (settings.onError) settings.onError(); }
    }
    function close() {
      removeEventListener('message', onMessage);
      removeEventListener('keydown', onKey);
      mask.remove();
      if (settings.onClose) settings.onClose();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }

    addEventListener('message', onMessage);
    addEventListener('keydown', onKey);
    button.onclick = close;
    frame.onload = reveal; // 兜底：收不到消息时也要显示出来
    frame.src = base + '?' + new URLSearchParams(query);
    stage.append(wait, frame);
    mask.append(button, stage);
    document.body.append(mask);
    return { close: close };
  };

  var warmed;
  window.openPreview.warmup = function (types) {
    if (warmed || !types || !types.length) return;
    warmed = node('iframe', 'position:fixed;width:0;height:0;border:0;visibility:hidden');
    warmed.setAttribute('aria-hidden', 'true');
    warmed.src = base + '?' + new URLSearchParams({ warm: types.join(',') });
    document.body.append(warmed);
  };

  var auto = script.getAttribute('data-warmup');
  if (auto) {
    addEventListener('load', function () {
      (window.requestIdleCallback || setTimeout)(function () { window.openPreview.warmup(auto.split(',')); });
    });
  }
})();
