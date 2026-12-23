// 在任意网页引入本脚本后调用 openPreview('合同.docx') 即可弹窗预览。
(function () {
  var base = new URL('.', document.currentScript.src).href;
  window.openPreview = function (file) {
    var mask = document.createElement('div');
    mask.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);padding:3vh 4vw;display:flex;flex-direction:column';
    var close = document.createElement('button');
    close.textContent = '关闭 ✕';
    close.style.cssText = 'align-self:flex-end;margin-bottom:6px;padding:4px 14px;cursor:pointer';
    var frame = document.createElement('iframe');
    frame.style.cssText = 'flex:1;border:0;background:#fff';
    frame.src = base + '?file=' + encodeURIComponent(file);
    close.onclick = function () { mask.remove(); };
    mask.append(close, frame);
    document.body.append(mask);
  };
})();
