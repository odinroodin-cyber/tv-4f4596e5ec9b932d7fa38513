/* 本機 OCR／PDF 文字擷取。謄本檔案不會上傳到任何伺服器。 */
(function (root) {
  "use strict";

  var TESS_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
  var TESS_WORKER = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js";
  var TESS_CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-lstm.wasm.js";
  var LANG_PATH = "https://tessdata.projectnaptha.com/4.0.0_fast";
  var PDF_SRC = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
  var PDF_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  var KEYWORDS = /門牌|平方公|主要用途|主要建材|建築完成|權利範圍|層次|層數|謄本|共有部分|主建物/;
  var MAX_PAGES = 8;
  var PDF_DPI = 220;
  var PDF_BASE_DPI = 72;
  var MAX_EDGE = 3400;
  var worker = null;
  var workerLoading = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var found = document.querySelector('script[data-ocr-src="' + src + '"]');
      if (found && found.getAttribute("data-ocr-ready") === "1") return resolve();
      if (found) {
        found.addEventListener("load", function () { resolve(); });
        found.addEventListener("error", function () { reject(new Error("無法載入 " + src)); });
        return;
      }
      var s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.setAttribute("data-ocr-src", src);
      s.onload = function () {
        s.setAttribute("data-ocr-ready", "1");
        resolve();
      };
      s.onerror = function () { reject(new Error("無法載入辨識程式（CDN）。謄本本身並未上傳。")); };
      document.head.appendChild(s);
    });
  }

  function progress(cb, message, value) {
    if (cb) cb({ message: message, progress: value == null ? null : value });
  }

  function ensureTess(cb) {
    if (worker) return Promise.resolve(worker);
    if (workerLoading) return workerLoading;
    workerLoading = loadScript(TESS_SRC)
      .then(function () {
        progress(cb, "正在載入中文辨識語系（僅程式，不上傳謄本）…", 0);
        return window.Tesseract.createWorker("chi_tra", 1, {
          workerPath: TESS_WORKER,
          corePath: TESS_CORE,
          langPath: LANG_PATH,
          logger: function (m) {
            if (!m || !cb) return;
            var label = m.status === "loading tesseract core" ? "載入辨識核心"
              : m.status === "loading language traineddata" ? "載入中文／英文語系"
              : m.status === "initializing tesseract" || m.status === "initializing api" ? "初始化辨識引擎"
              : m.status === "recognizing text" ? "正在辨識文字"
              : null;
            if (label) progress(cb, label + "…", typeof m.progress === "number" ? m.progress : null);
          },
        });
      })
      .then(function (w) {
        return w.setParameters({ tessedit_pageseg_mode: "6" }).then(function () {
          worker = w;
          workerLoading = null;
          return w;
        });
      })
      .catch(function (err) {
        workerLoading = null;
        throw err;
      });
    return workerLoading;
  }

  function ensurePdf() {
    return loadScript(PDF_SRC).then(function () {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
      }
    });
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("無法讀取圖片"));
      };
      img.src = url;
    });
  }

  function imageToCanvas(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var max = 2400;
    var scale = Math.max(w, h) > max ? max / Math.max(w, h) : 1;
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return suppressStamp(canvas);
  }

  function suppressStamp(canvas, grayscaleOnly) {
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    var d = img.data;
    var i, r, g, b, y, v, red;
    for (i = 0; i < d.length; i += 4) {
      r = d[i];
      g = d[i + 1];
      b = d[i + 2];
      y = (r * 77 + g * 150 + b * 29) >> 8;
      red = r > g + 12 && r > b + 12;
      if (red && y > 155) {
        d[i] = d[i + 1] = d[i + 2] = 255;
        continue;
      }
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function upscale(canvas, factor) {
    var out = document.createElement("canvas");
    out.width = canvas.width * factor;
    out.height = canvas.height * factor;
    var ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    return out;
  }

  function cropBand(canvas, y0, y1) {
    var y = Math.max(0, Math.round(y0));
    var h = Math.max(1, Math.round(y1) - y);
    var out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = h;
    var ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    return out;
  }

  function releaseCanvas(canvas) {
    if (!canvas) return;
    canvas.width = 1;
    canvas.height = 1;
  }

  function lineBands(canvas) {
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var w = canvas.width;
    var h = canvas.height;
    var img = ctx.getImageData(0, 0, w, h);
    var data = img.data;
    var rows = [];
    var y;
    var x;
    var dark;
    var step = 4;
    for (y = 0; y < h; y++) {
      dark = 0;
      for (x = 0; x < w; x += step) {
        if (data[(y * w + x) * 4] < 128) dark += 1;
      }
      rows.push(dark);
    }
    var minDark = Math.max(3, Math.round((w / step) * 0.012));
    var bands = [];
    var start = -1;
    var gap = 0;
    for (y = 0; y < h; y++) {
      if (rows[y] >= minDark) {
        if (start < 0) start = y;
        gap = 0;
      } else if (start >= 0) {
        gap += 1;
        if (gap > 5) {
          var end = y - gap;
          if (end - start >= 12 && end - start < 110) bands.push([Math.max(0, start - 2), Math.min(h, end + 3)]);
          start = -1;
          gap = 0;
        }
      }
    }
    if (start >= 0 && h - start >= 12) bands.push([start, h]);
    return bands;
  }

  function ocrCanvas(canvas, cb, label) {
    return ensureTess(cb).then(function (w) {
      progress(cb, label || "正在辨識文字…", 0);
      return w.recognize(canvas).then(function (res) {
        return (res && res.data && res.data.text) || "";
      });
    });
  }

  function cropRect(canvas, x0, y0, x1, y1) {
    var x = Math.max(0, Math.round(x0));
    var y = Math.max(0, Math.round(y0));
    var w = Math.max(1, Math.min(canvas.width - x, Math.round(x1 - x0)));
    var h = Math.max(1, Math.min(canvas.height - y, Math.round(y1 - y0)));
    var out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    var ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return out;
  }

  function ocrTitleBand(canvas, cb) {
    var y0 = Math.round(canvas.height * 0.05);
    var y1 = Math.round(canvas.height * 0.16);
    var band = cropBand(canvas, y0, y1);
    var big = upscale(band, 2);
    releaseCanvas(band);
    return ocrCanvas(big, cb, "正在辨識標題…").then(function (text) {
      releaseCanvas(big);
      return text || "";
    });
  }

  function ocrPage(canvas, cb, label) {
    return ensureTess(cb).then(function (w) {
      progress(cb, label || "正在辨識文字…", 0);
      return w.setParameters({ tessedit_pageseg_mode: "6", tessedit_char_whitelist: "" }).then(function () {
        return w.recognize(canvas).then(function (res) {
          var data = (res && res.data) || {};
          return { text: data.text || "", words: data.words || [] };
        });
      });
    });
  }

  function refineFields(canvas, words, cb) {
    var jobs = [];
    var i;
    for (i = 0; i < words.length && jobs.length < 5; i++) {
      var word = words[i];
      var t = String(word.text || "").replace(/\s/g, "");
      if (!word.bbox) continue;
      if (t.indexOf("面積") >= 0 || t.indexOf("權利") >= 0 || t.indexOf("地號") >= 0 || t.indexOf("建號") >= 0) jobs.push(word.bbox);
    }
    if (!jobs.length) return Promise.resolve("");
    return ensureTess(cb).then(function (w) {
      return w.setParameters({
        tessedit_pageseg_mode: "7",
        tessedit_char_whitelist: "0123456789分之平方公尺.",
      }).then(function () {
        var bits = [];
        var seq = Promise.resolve();
        jobs.forEach(function (b) {
          seq = seq.then(function () {
            var slice = cropRect(canvas, b.x0 - 6, b.y0 - 8, b.x1 + 420, b.y1 + 12);
            var big = upscale(slice, 2);
            releaseCanvas(slice);
            progress(cb, "正在核對數字…", 0);
            return w.recognize(big).then(function (res) {
              releaseCanvas(big);
              var text = res && res.data && res.data.text;
              if (text && String(text).trim()) bits.push(String(text).trim());
            });
          });
        });
        return seq.then(function () {
          return w.setParameters({ tessedit_pageseg_mode: "6", tessedit_char_whitelist: "" }).then(function () {
            return bits.join("\n");
          });
        });
      });
    });
  }

  function ocrLines(canvas, cb, label) {
    var bands = lineBands(canvas).filter(function (band) { return band[0] < canvas.height * 0.78; });
    if (bands.length < 3) return ocrCanvas(canvas, cb, label);
    return ensureTess(cb).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: "7" }).then(function () {
        var parts = [];
        var seq = Promise.resolve();
        bands.forEach(function (band, idx) {
          seq = seq.then(function () {
            var slice = cropBand(canvas, band[0], band[1]);
            progress(cb, (label || "正在辨識") + "（" + (idx + 1) + "／" + bands.length + "）", idx / bands.length);
            return w.recognize(slice).then(function (res) {
              releaseCanvas(slice);
              var t = res && res.data && res.data.text;
              if (t && String(t).trim()) parts.push(String(t).trim());
            });
          });
        });
        return seq.then(function () {
          return w.setParameters({ tessedit_pageseg_mode: "6" }).then(function () {
            return parts.join("\n");
          });
        });
      });
    });
  }

  function extractImage(file, cb) {
    return loadImage(file).then(function (img) {
      var canvas = imageToCanvas(img);
      img.src = "";
      return ocrCanvas(canvas, cb, "正在辨識圖片中的文字…").then(function (text) {
        releaseCanvas(canvas);
        return { text: text, source: "ocr-image" };
      });
    });
  }

  function pageText(page) {
    return page.getTextContent().then(function (tc) {
      var items = (tc && tc.items) || [];
      var parts = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].str) parts.push(items[i].str);
      }
      return parts.join(" ");
    });
  }

  function renderPage(page) {
    var scale = PDF_DPI / PDF_BASE_DPI;
    var viewport = page.getViewport({ scale: scale });
    var edge = Math.max(viewport.width, viewport.height);
    if (edge > MAX_EDGE) viewport = page.getViewport({ scale: scale * (MAX_EDGE / edge) });
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
      return canvas;
    });
  }

  function extractPdf(file, cb) {
    return ensurePdf()
      .then(function () {
        progress(cb, "正在讀取 PDF 文字層…", 0);
        return file.arrayBuffer();
      })
      .then(function (buf) {
        var data = new Uint8Array(buf);
        return window.pdfjsLib.getDocument({ data: data }).promise;
      })
      .then(function (pdf) {
        var n = Math.min(pdf.numPages, MAX_PAGES);
        var texts = [];
        var seq = Promise.resolve();
        var i;
        function makeText(i) {
          return function () {
            return pdf.getPage(i).then(pageText).then(function (t) {
              texts.push(t || "");
            });
          };
        }
        for (i = 1; i <= n; i++) seq = seq.then(makeText(i));
        return seq.then(function () {
          var joined = texts.join("\n");
          var hits = (joined.match(/門牌|平方公|主要用途|建築完成|權利範圍|層次|層數|共有部分|主建物/g) || []).length;
          if (joined.replace(/\s+/g, "").length >= 80 && hits >= 2) {
            progress(cb, "已使用 PDF 文字層（未做圖片辨識）", 1);
            return pdf.destroy().then(function () {
              return { text: joined, source: "pdf-text" };
            });
          }
          var ocrParts = [];
          var pages = Promise.resolve();
          function pageEnough(t) {
            var c = String(t || "").replace(/\s+/g, "");
            return /地號|建號/.test(c) && /平方公尺|㎡|門牌/.test(c) && /權利範圍/.test(c);
          }
          function makeOcr(i) {
            return function () {
              if (i > 1 && pageEnough(ocrParts.join("\n"))) return;
              progress(cb, "文字層不足，改在本機辨識第 " + i + "／" + n + " 頁…", (i - 1) / n);
              return pdf.getPage(i).then(function (page) {
                return renderPage(page).then(function (canvas) {
                  suppressStamp(canvas, true);
                  var titlePromise = i === 1 ? ocrTitleBand(canvas, cb) : Promise.resolve("");
                  return titlePromise.then(function (titleText) {
                    return ocrPage(canvas, cb, "正在辨識第 " + i + "／" + n + " 頁…").then(function (pageResult) {
                      return refineFields(canvas, pageResult.words, cb).then(function (extra) {
                        releaseCanvas(canvas);
                        ocrParts.push([titleText, pageResult.text || "", extra].filter(Boolean).join("\n"));
                      });
                    });
                  });
                });
              });
            };
          }
          for (i = 1; i <= n; i++) pages = pages.then(makeOcr(i));
          return pages.then(function () {
            var more = pdf.numPages > MAX_PAGES ? "\n（僅辨識前 " + MAX_PAGES + " 頁）" : "";
            return pdf.destroy().then(function () {
              return { text: ocrParts.join("\n") + more, source: "ocr-pdf" };
            });
          });
        });
      });
  }

  function extractFromFile(file, cb) {
    if (!file) return Promise.reject(new Error("未選擇檔案"));
    var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    if (isPdf) return extractPdf(file, cb);
    if (file.type && file.type.indexOf("image/") !== 0 && !/\.(png|jpe?g|webp|gif|bmp|tif?f)$/i.test(file.name || "")) {
      return Promise.reject(new Error("請選擇圖片或 PDF"));
    }
    return extractImage(file, cb);
  }

  window.addEventListener("pagehide", function () {
    if (worker) {
      try { worker.terminate(); } catch (e) {}
      worker = null;
    }
  });

  root.TranscriptOcr = {
    extractFromFile: extractFromFile,
    KEYWORDS: KEYWORDS,
  };
})(typeof window !== "undefined" ? window : this);
