document.querySelectorAll('[data-file]').forEach(function (b) {
  b.onclick = function () { openPreview(b.dataset.file); };
});
