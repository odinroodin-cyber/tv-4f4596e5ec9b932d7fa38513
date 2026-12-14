/* 拍照讀謄本。土地與建物分開累加；按「完成，帶入試算」才寫入估價。不上傳、不寫入 localStorage。 */
(function () {
  "use strict";

  function el(id) { return document.getElementById(id); }

  function showProgress(kind, info) {
    var box = el(kind + "-progress");
    if (!box) return;
    box.hidden = false;
    var text = el(kind + "-progress-text");
    if (text) text.textContent = (info && info.message) || "處理中…";
    var bar = el(kind + "-progress-bar");
    if (bar) {
      if (info && typeof info.progress === "number") bar.style.width = Math.round(Math.max(0, Math.min(1, info.progress)) * 100) + "%";
      else bar.style.width = "15%";
    }
  }

  function hideProgress(kind) {
    var box = el(kind + "-progress");
    if (box) box.hidden = true;
  }

  function handleFile(file, kind) {
    if (!file) return Promise.resolve();
    showProgress(kind, { message: "正在本機讀取檔案（不會上傳）…", progress: 0 });
    return window.TranscriptOcr.extractFromFile(file, function (info) { showProgress(kind, info); })
      .then(function (result) {
        var text = (result && result.text) || "";
        if (window.ZoningUI && window.ZoningUI.ingestKind) window.ZoningUI.ingestKind(text, kind, "upload");
        hideProgress(kind);
      })
      .catch(function (err) {
        hideProgress(kind);
        var box = el(kind === "land" ? "land-notices" : "bldg-notices");
        if (box) {
          box.innerHTML = "";
          var p = document.createElement("div");
          p.className = "callout danger";
          p.textContent = (err && err.message) ? err.message : "辨識失敗。請改選較清晰的照片或可複製文字的 PDF。謄本未被上傳。";
          box.appendChild(p);
        }
      });
  }

  function handleFiles(list, kind) {
    var files = [];
    var i;
    for (i = 0; i < list.length; i++) if (list[i]) files.push(list[i]);
    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain.then(function () { return handleFile(file, kind); });
    });
    return chain.then(function () {
      ["land-camera", "land-file", "bldg-camera", "bldg-file"].forEach(function (id) {
        var node = el(id);
        if (node) node.value = "";
      });
    });
  }

  function bind() {
    var landCam = el("land-camera");
    var landFile = el("land-file");
    var bldgCam = el("bldg-camera");
    var bldgFile = el("bldg-file");
    if (landCam) landCam.addEventListener("change", function (e) { handleFiles(e.target.files || [], "land"); });
    if (landFile) landFile.addEventListener("change", function (e) { handleFiles(e.target.files || [], "land"); });
    if (bldgCam) bldgCam.addEventListener("change", function (e) { handleFiles(e.target.files || [], "building"); });
    if (bldgFile) bldgFile.addEventListener("change", function (e) { handleFiles(e.target.files || [], "building"); });
    var landRe = el("land-reparse");
    if (landRe) landRe.addEventListener("click", function (e) {
      e.preventDefault();
      if (window.ZoningUI) window.ZoningUI.ingestKind(el("land-raw").value, "land", "reparse");
    });
    var bldgRe = el("bldg-reparse");
    if (bldgRe) bldgRe.addEventListener("click", function (e) {
      e.preventDefault();
      if (window.ZoningUI) window.ZoningUI.ingestKind(el("bldg-raw").value, "building", "reparse");
    });
    var landClear = el("land-clear");
    if (landClear) landClear.addEventListener("click", function (e) {
      e.preventDefault();
      if (window.ZoningUI && window.ZoningUI.clearSide) window.ZoningUI.clearSide("land");
    });
    var bldgClear = el("bldg-clear");
    if (bldgClear) bldgClear.addEventListener("click", function (e) {
      e.preventDefault();
      if (window.ZoningUI && window.ZoningUI.clearSide) window.ZoningUI.clearSide("bldg");
    });
    window.addEventListener("pagehide", function () {
      if (window.ZoningUI && window.ZoningUI.clearTranscript) window.ZoningUI.clearTranscript();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
