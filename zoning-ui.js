/* 分區查詢、房仲搜尋連結、免金鑰地圖。地號只查本地 shard；地址只在按下對應按鈕或套用謄本時才外送。 */
(function () {
  "use strict";

  var Z = function () { return window.Zoning; };
  var index = null;
  var indexPromise = null;
  var shardCache = {};
  var fromTranscript = false;
  var mapAddress = "";
  var book = { parcels: [], buildings: [] };
  var landGen = 0;
  var bldgGen = 0;
  var landNotices = [];
  var bldgNotices = [];
  var landChain = Promise.resolve();
  var session = false;
  var applied = false;
  var appliedNote = "";

  function el(id) { return document.getElementById(id); }

  function text(node, value) {
    if (node) node.textContent = value == null ? "" : String(value);
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function addP(node, className, value) {
    var p = document.createElement("div");
    if (className) p.className = className;
    p.textContent = value;
    node.appendChild(p);
    return p;
  }

  function subSort(a, b) {
    var na = /^[0-9]+$/.test(a) ? parseInt(a, 10) : 1000;
    var nb = /^[0-9]+$/.test(b) ? parseInt(b, 10) : 1000;
    if (na !== nb) return na - nb;
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function fillDistricts() {
    var sel = el("zone-dist");
    if (!sel || !index) return;
    var current = sel.value;
    sel.innerHTML = "";
    var blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "請選擇";
    sel.appendChild(blank);
    var names = Z().DISTRICTS.filter(function (d) { return index.districts[d]; });
    Object.keys(index.districts).forEach(function (d) {
      if (names.indexOf(d) < 0) names.push(d);
    });
    names.forEach(function (d) {
      var opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      sel.appendChild(opt);
    });
    if (current && index.districts[current]) sel.value = current;
  }

  function fillMains() {
    var sel = el("zone-main");
    if (!sel) return;
    var current = sel.value;
    sel.innerHTML = "";
    var blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "請選擇";
    sel.appendChild(blank);
    var dist = el("zone-dist") && el("zone-dist").value;
    if (!index || !dist || !index.districts[dist]) {
      fillSubs();
      return;
    }
    var mains = Object.keys(index.districts[dist]).sort(function (a, b) {
      return a.localeCompare(b, "zh-Hant");
    });
    mains.forEach(function (m) {
      var opt = document.createElement("option");
      opt.value = m;
      opt.textContent = Z().mainLabel(m);
      sel.appendChild(opt);
    });
    if (current && index.districts[dist][current]) sel.value = current;
    fillSubs();
  }

  function fillSubs() {
    var sel = el("zone-sub");
    if (!sel) return;
    var current = sel.value;
    sel.innerHTML = "";
    var blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "請選擇";
    sel.appendChild(blank);
    var dist = el("zone-dist") && el("zone-dist").value;
    var main = el("zone-main") && el("zone-main").value;
    if (!index || !dist || !main || !index.districts[dist] || !index.districts[dist][main]) return;
    var keys = Object.keys(index.districts[dist][main]).sort(subSort);
    keys.forEach(function (sub) {
      var opt = document.createElement("option");
      opt.value = sub;
      opt.textContent = Z().subLabel(sub);
      sel.appendChild(opt);
    });
    if (current && index.districts[dist][main][current]) sel.value = current;
    else if (keys.length === 1) sel.value = keys[0];
  }

  function fillMeta() {
    text(el("zone-updated"), index && index.updated ? index.updated : "（日期未知）");
  }

  function ensureIndex() {
    if (index) return Promise.resolve(index);
    if (indexPromise) return indexPromise;
    indexPromise = fetch("data/zoning/index.json")
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        index = json;
        fillDistricts();
        fillMains();
        fillMeta();
        return json;
      })
      .catch(function (err) {
        indexPromise = null;
        throw err;
      });
    return indexPromise;
  }

  function loadShard(file) {
    if (shardCache[file]) return Promise.resolve(shardCache[file]);
    var v = index && index.updated ? "?v=" + encodeURIComponent(index.updated) : "";
    return fetch("data/zoning/" + file + v)
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        shardCache[file] = json;
        return json;
      });
  }

  function explain(result) {
    var label = "";
    if (result.district || result.main) {
      label = (result.district || "") + Z().sectionLabel(result.main, result.sub || "0");
      if (result.key) label += " " + result.key;
    }
    if (result.status === "hit") {
      return { kind: "info", title: label || "查詢結果", body: "使用分區：" + result.zones.join("、") };
    }
    if (result.status === "nomatch") {
      return { kind: "warn", title: label, body: "查無此筆地號的使用分區。資料裡沒有這筆，不會用鄰地或相似地號推測。" };
    }
    if (result.status === "needsub") {
      var names = (result.subs || []).map(function (s) { return Z().subLabel(s); }).join("、");
      return { kind: "warn", title: (result.district || "") + Z().mainLabel(result.main), body: "這個段有多個小段（" + names + "）。請選小段後再查，尚未對上單一地號，所以不顯示分區。" };
    }
    if (result.status === "nosection") {
      return { kind: "warn", title: "", body: "這份資料裡沒有「" + (result.district || "") + (result.main || "") + "段」。查無使用分區。" };
    }
    if (result.status === "nosub") {
      return { kind: "warn", title: "", body: "這份資料裡沒有這個小段。查無使用分區。" };
    }
    if (result.status === "nodistrict") {
      return { kind: "warn", title: "", body: "讀不到臺北市的行政區，或這個區不在這份資料裡。查無使用分區。" };
    }
    if (result.status === "nolot") {
      return { kind: "warn", title: (result.district || "") + Z().sectionLabel(result.main, result.sub), body: "有地段，但沒有地號。請補地號後再查，不顯示分區。" };
    }
    if (result.status === "badlot") {
      return { kind: "warn", title: "", body: "地號請用母號-子號，例如 0123-0004 或 123-4。" };
    }
    return { kind: "warn", title: "", body: "查無使用分區。" };
  }

  function paint(target, blocks) {
    if (!target) return;
    clearNode(target);
    if (!blocks || !blocks.length) return;
    blocks.forEach(function (block) {
      var div = document.createElement("div");
      div.className = "callout " + (block.kind || "info");
      if (block.title) {
        var strong = document.createElement("strong");
        strong.textContent = block.title;
        div.appendChild(strong);
        div.appendChild(document.createTextNode(" "));
      }
      div.appendChild(document.createTextNode(block.body));
      target.appendChild(div);
    });
  }

  function lookupQuery(query) {
    var resolved = Z().resolveQuery(index, query);
    if (resolved.status !== "ready") return Promise.resolve(resolved);
    return loadShard(resolved.file).then(function (shard) {
      var zones = Z().zonesFromShard(shard, resolved.key);
      resolved.zones = zones;
      resolved.status = zones ? "hit" : "nomatch";
      return resolved;
    });
  }

  function showBlocks(blocks, alsoTranscript) {
    paint(el("zone-result"), blocks);
    if (alsoTranscript) paint(el("tr-zone"), blocks);
  }

  function runQueries(queries, alsoTranscript) {
    return ensureIndex().then(function () {
      if (!queries.length) {
        showBlocks([{ kind: "warn", title: "", body: "這段文字裡讀不到地段或地號。請用下方欄位查，不會猜測分區。" }], alsoTranscript);
        return;
      }
      return Promise.all(queries.map(lookupQuery)).then(function (results) {
        showBlocks(results.map(explain), alsoTranscript);
      });
    }).catch(function () {
      showBlocks([{ kind: "danger", title: "", body: "無法載入分區資料。請用網頁伺服器開啟本站後再查，不會猜測分區。" }], alsoTranscript);
    });
  }

  function setFormFromQuery(query) {
    if (!query || !el("zone-dist")) return;
    el("zone-dist").value = query.district && index && index.districts[query.district] ? query.district : "";
    fillMains();
    if (query.main && el("zone-dist").value && index.districts[query.district][query.main]) {
      el("zone-main").value = query.main;
    }
    fillSubs();
    if (query.sub != null && query.sub !== "" && el("zone-sub")) {
      var key = Z().subToKey(query.sub);
      var opts = el("zone-sub").options;
      for (var i = 0; i < opts.length; i++) if (opts[i].value === key) el("zone-sub").value = key;
    }
    if (query.lot && el("zone-lot")) el("zone-lot").value = query.lot.key;
  }

  function zoneText(p) {
    if (p.zoneStatus === "loading") return "查詢中…";
    if (p.zones && p.zones.length) return p.zones.join("、");
    if (p.zoneStatus === "nomatch") return "查無此筆地號的使用分區";
    if (p.zoneStatus === "needsub") return "有多個小段，未顯示分區";
    if (p.zoneStatus === "nodistrict" || p.zoneStatus === "nosection" || p.zoneStatus === "nosub") return "查無使用分區";
    return "—";
  }

  function fmtNum(n) {
    if (n == null || !isFinite(Number(n))) return "—";
    return String(Math.round(Number(n) * 100) / 100);
  }

  function isPending() {
    return session && !applied;
  }

  function counts() {
    return { land: book.parcels.length, buildings: book.buildings.length };
  }

  function hideApplied() {
    var summary = el("applied-zone-summary");
    if (summary) {
      summary.hidden = true;
      while (summary.firstChild) summary.removeChild(summary.firstChild);
    }
    mapAddress = "";
    var frame = el("map-frame");
    var box = el("map-box");
    if (frame) {
      frame.removeAttribute("src");
      frame.hidden = true;
    }
    if (box) box.hidden = true;
    text(el("map-status"), "");
  }

  function renderStatus() {
    var node = el("scan-status");
    if (!node) return;
    var c = counts();
    if (!session) {
      node.className = "callout info";
      node.textContent = "尚未讀取謄本。讀取只會累加上面的清單，不會改估價、分區摘要或地圖。";
      return;
    }
    if (!applied) {
      node.className = "callout warn";
      node.textContent = "尚未完成：已讀 " + c.land + " 筆土地、" + c.buildings + " 筆建物";
      return;
    }
    node.className = "callout info";
    node.textContent = "已帶入試算：" + c.land + " 筆土地、" + c.buildings + " 筆建物。若再增刪或修改，要再按一次完成。" + (appliedNote ? appliedNote : "");
  }

  function markDirty() {
    session = true;
    applied = false;
    hideApplied();
    renderStatus();
    writeTotals();
    if (window.ValuationApp && window.ValuationApp.refresh) window.ValuationApp.refresh();
    scheduleCloudSave();
  }

  function writeTotals() {
    var land = el("land-total");
    if (land) {
      var totals = Z().sumPing(book.parcels, "ping");
      var msg = totals.sum == null ? "持分後坪合計：尚無可加總的坪數。" : "持分後坪合計：" + fmtNum(totals.sum) + " 坪（" + totals.n + " 筆）";
      if (totals.missing) msg += "。另有 " + totals.missing + " 筆沒有持分後坪，未計入合計。";
      land.textContent = msg;
    }
    var btot = el("bldg-total");
    if (btot) {
      var parts = [
        ["主建物", "mainPing"],
        ["附屬建物", "attachedPing"],
        ["共有持分", "commonSharePing"],
        ["權狀坪（不含車位）", "totalPing"],
        ["車位", "parkingPing"],
      ];
      var bits = [];
      parts.forEach(function (pair) {
        var sum = Z().sumPing(book.buildings, pair[1]);
        if (sum.sum != null) bits.push(pair[0] + " " + fmtNum(sum.sum) + " 坪");
      });
      btot.textContent = bits.length ? "建物合計：" + bits.join("；") : "";
    }
  }

  function paintNotices() {
    var landBox = el("land-notices");
    var bldgBox = el("bldg-notices");
    clearNode(landBox);
    clearNode(bldgBox);
    landNotices.forEach(function (msg) { addP(landBox, "callout warn", msg); });
    bldgNotices.forEach(function (msg) { addP(bldgBox, "callout warn", msg); });
  }

  function numOrNull(raw) {
    var t = String(raw == null ? "" : raw).replace(/,/g, "").trim();
    if (!t) return null;
    var n = Number(t);
    return isFinite(n) ? n : null;
  }

  function renderBook() {
    paintNotices();
    var list = el("parcel-list");
    clearNode(list);
    if (list) {
      if (!book.parcels.length) addP(list, "muted", "尚未加入地號。");
      book.parcels.forEach(function (p, idx) {
        var card = document.createElement("div");
        card.className = "chip";
        var title = document.createElement("div");
        title.className = "v";
        title.textContent = Z().parcelLabel(p);
        card.appendChild(title);
        if (p.sectionFrom) addP(card, "muted", "段名已對照清單：" + p.sectionFrom + "段 → " + Z().sectionLabel(p.main, p.sub == null ? "0" : p.sub) + (p.district ? "（" + p.district + "）" : "") + "。");
        if (p.sectionUncertain) addP(card, "callout warn", "段名不確定，請從下面改選。沒有把握就不會猜。");
        if (p.lotWarning) addP(card, "callout warn", p.lotWarning);
        card.appendChild(identityGrid(p));
        var grid = document.createElement("div");
        grid.className = "tr-grid";
        grid.appendChild(labeled("面積（平方公尺）", bindNum(p, "areaM2", function () { recomputeParcel(p, card); })));
        grid.appendChild(labeled("權利範圍", bindShare(p, card)));
        var ping = document.createElement("div");
        ping.className = "parcel-ping";
        ping.textContent = "持分後坪：" + fmtNum(p.ping);
        var zone = document.createElement("div");
        zone.textContent = "使用分區：" + zoneText(p);
        card.appendChild(grid);
        card.appendChild(ping);
        card.appendChild(zone);
        var rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "移除";
        rm.addEventListener("click", function () {
          book.parcels.splice(idx, 1);
          landNotices = [];
          renderBook();
          markDirty();
        });
        card.appendChild(rm);
        list.appendChild(card);
      });
      var total = document.createElement("p");
      total.id = "land-total";
      list.appendChild(total);
    }

    var builds = el("building-list");
    clearNode(builds);
    if (builds) {
      if (!book.buildings.length) addP(builds, "muted", "尚未加入建號。");
      book.buildings.forEach(function (b, idx) {
        var card = document.createElement("div");
        card.className = "chip";
        var title = document.createElement("div");
        title.className = "v";
        title.textContent = b.buildNo ? "建號 " + b.buildNo : "建號未讀到";
        card.appendChild(title);
        if (!b.buildNo) addP(card, "callout warn", "建號沒讀清楚，請補上。不會猜一個建號。");
        var grid = document.createElement("div");
        grid.className = "tr-grid";
        grid.appendChild(labeled("門牌（建物門牌）", bindText(b, "address")));
        grid.appendChild(labeled("主建物（坪）", bindNum(b, "mainPing")));
        grid.appendChild(labeled("附屬建物（坪）", bindNum(b, "attachedPing")));
        grid.appendChild(labeled("共有部分×持分（坪）", bindNum(b, "commonSharePing")));
        grid.appendChild(labeled("共有權利範圍", bindText(b, "commonShareText")));
        grid.appendChild(labeled("所有權範圍", bindText(b, "ownerShareText")));
        grid.appendChild(labeled("權狀坪（不含車位）", bindNum(b, "totalPing")));
        grid.appendChild(labeled("車位（坪，不計入權狀）", bindNum(b, "parkingPing")));
        grid.appendChild(labeled("層次", bindText(b, "floor")));
        grid.appendChild(labeled("建築完成日期", bindText(b, "completeDate")));
        grid.appendChild(labeled("屋齡（年）", bindNum(b, "age")));
        card.appendChild(grid);
        var rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "移除";
        rm.addEventListener("click", function () {
          book.buildings.splice(idx, 1);
          bldgNotices = [];
          renderBook();
          markDirty();
        });
        card.appendChild(rm);
        builds.appendChild(card);
      });
      var totalB = document.createElement("p");
      totalB.id = "bldg-total";
      builds.appendChild(totalB);
    }
    writeTotals();
    renderStatus();
  }

  function option(value, label) {
    var node = document.createElement("option");
    node.value = value;
    node.textContent = label;
    return node;
  }

  function selectBox(current, options, onChange, highlight) {
    var sel = document.createElement("select");
    if (highlight) sel.className = "need-edit";
    options.forEach(function (item) { sel.appendChild(option(item.value, item.label)); });
    if (current && !options.some(function (item) { return item.value === current; })) {
      sel.appendChild(option(current, current));
    }
    sel.value = current || "";
    sel.addEventListener("change", function () { onChange(sel.value); });
    return sel;
  }

  function identityChanged(p) {
    p.sectionUncertain = false;
    p.sectionFrom = "";
    p.sectionCorrected = false;
    p.lotUncertain = false;
    p.lotWarning = "";
    p.zones = null;
    p.zoneStatus = "";
    markDirty();
    renderBook();
    refreshZones();
  }

  function identityGrid(p) {
    var grid = document.createElement("div");
    grid.className = "tr-grid";
    var districts = [{ value: "", label: "請選擇" }];
    if (index && index.districts) {
      Z().DISTRICTS.forEach(function (name) {
        if (index.districts[name]) districts.push({ value: name, label: name });
      });
    }
    var sectionGap = !p.district || !p.main || p.sub == null || p.sub === "";
    grid.appendChild(labeled("行政區", selectBox(p.district || "", districts, function (value) {
      p.district = value;
      if (!index || !index.districts[value] || !index.districts[value][p.main]) p.main = "";
      p.sub = "";
      identityChanged(p);
    }, sectionGap)));
    var mains = [{ value: "", label: "請選擇" }];
    if (index && p.district && index.districts[p.district]) {
      Object.keys(index.districts[p.district]).sort(function (a, b) { return a.localeCompare(b, "zh-Hant"); }).forEach(function (name) {
        mains.push({ value: name, label: Z().mainLabel(name) });
      });
    }
    grid.appendChild(labeled("段", selectBox(p.main || "", mains, function (value) {
      p.main = value;
      p.sub = "";
      identityChanged(p);
    }, sectionGap)));
    var subs = [{ value: "", label: "請選擇" }];
    if (index && p.district && p.main && index.districts[p.district] && index.districts[p.district][p.main]) {
      Object.keys(index.districts[p.district][p.main]).sort(subSort).forEach(function (sub) {
        subs.push({ value: sub, label: Z().subLabel(sub) });
      });
    }
    grid.appendChild(labeled("小段", selectBox(p.sub == null ? "" : String(p.sub), subs, function (value) {
      p.sub = value;
      identityChanged(p);
    }, sectionGap)));
    var lot = document.createElement("input");
    lot.type = "text";
    lot.inputMode = "numeric";
    lot.autocomplete = "off";
    lot.value = p.lotKey || "";
    if (!p.lotKey || p.lotUncertain) lot.className = "need-edit";
    lot.addEventListener("change", function () {
      var key = Z().parcelKeyFromInput(lot.value);
      if (!key) {
        p.lotWarning = "地號請寫成母號-子號，例如 0430-0001。";
        p.lotUncertain = true;
        renderBook();
        return;
      }
      p.lotKey = key;
      identityChanged(p);
    });
    grid.appendChild(labeled("地號", lot));
    return grid;
  }

  function labeled(title, input) {
    var wrap = document.createElement("div");
    var lab = document.createElement("label");
    lab.textContent = title;
    wrap.appendChild(lab);
    wrap.appendChild(input);
    return wrap;
  }

  function bindText(obj, key) {
    var input = document.createElement("input");
    input.type = "text";
    input.value = obj[key] == null ? "" : String(obj[key]);
    if ((key === "address" || key === "commonShareText" || key === "ownerShareText") && !obj[key]) input.className = "need-edit";
    input.addEventListener("input", function () {
      obj[key] = input.value.trim();
      markDirty();
    });
    return input;
  }

  function bindNum(obj, key, after) {
    var input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.value = obj[key] == null ? "" : String(obj[key]);
    if (key === "areaM2" && (obj[key] == null || obj.areaUncertain)) input.className = "need-edit";
    if ((key === "mainPing" || key === "attachedPing" || key === "commonSharePing") && (obj[key] == null || obj[key] === "")) input.className = "need-edit";
    input.addEventListener("input", function () {
      obj[key] = numOrNull(input.value);
      if (after) after();
      markDirty();
    });
    return input;
  }

  function bindShare(p, card) {
    var input = document.createElement("input");
    input.type = "text";
    input.value = p.shareText || "";
    if (!p.shareText || p.shareUncertain) input.className = "need-edit";
    input.placeholder = "例如 10000分之250 或 全部";
    input.addEventListener("input", function () {
      var share = Z().shareInfo(input.value);
      p.shareText = share ? share.text : (input.value.trim() || null);
      p.shareValue = share ? share.value : null;
      recomputeParcel(p, card);
      markDirty();
    });
    return input;
  }

  function recomputeParcel(p, card) {
    p.ping = p.shareValue != null && p.areaM2 != null ? Z().toPing(p.areaM2 * p.shareValue) : null;
    var node = card.querySelector(".parcel-ping");
    if (node) node.textContent = "持分後坪：" + fmtNum(p.ping);
    writeTotals();
  }

  function dropSide(side, gen) {
    if (side === "land") book.parcels = book.parcels.filter(function (p) { return !(p.side === "land" && p.gen === gen); });
    else book.buildings = book.buildings.filter(function (b) { return !(b.side === "bldg" && b.gen === gen); });
  }

  function refreshZones() {
    return ensureIndex().then(function () {
      var jobs = book.parcels.map(function (p) {
        if (p.zones) return Promise.resolve();
        p.zoneStatus = "loading";
        return lookupQuery({
          district: p.district,
          main: p.main,
          sub: p.sub,
          key: p.lotKey,
          lot: { key: p.lotKey },
        }).then(function (result) {
          if (result.sub != null && result.sub !== "" && (p.sub == null || p.sub === "") && result.status !== "needsub") p.sub = result.sub;
          if (result.status === "hit") {
            p.zones = result.zones;
            p.zoneStatus = "hit";
          } else if (result.status === "nomatch") {
            p.zones = [];
            p.zoneStatus = "nomatch";
          } else {
            p.zones = [];
            p.zoneStatus = result.status;
          }
        });
      });
      return Promise.all(jobs).then(function () { renderBook(); });
    }).catch(function () { renderBook(); });
  }

  function showSectionText(kind, raw) {
    var node = el(kind === "land" ? "land-raw" : "bldg-raw");
    if (!node) return;
    var clipped = Z().clipMarkSection(raw || "", kind);
    node.value = clipped && String(clipped).replace(/\s+/g, "").length ? clipped : String(raw || "");
  }

  function ingestKind(raw, kind, mode) {
    showSectionText(kind, raw);
    var got = Z().classifyTranscript(raw);
    if (got !== "unknown" && got !== kind) {
      var msg = got === "building" ? "這份看起來是建物謄本，請用建物區上傳" : "這份看起來是土地謄本，請用土地區上傳";
      if (kind === "land") landNotices = [msg];
      else bldgNotices = [msg];
      renderBook();
      return { rejected: true, notices: [msg] };
    }
    if (kind === "land") {
      if (mode === "upload") landGen += 1;
      if (mode === "reparse") {
        if (!landGen) landGen = 1;
        else dropSide("land", landGen);
      }
      var gen = landGen;
      landChain = landChain.then(function () {
        return ensureIndex().catch(function () { return null; });
      }).then(function (idx) {
        var land = Z().landRecord(raw, idx);
        if (el("land-raw")) el("land-raw").value = land.clipped || "";
        land.parcels.forEach(function (p) {
          p.gen = gen;
          p.side = "land";
          p.zones = null;
          p.zoneStatus = "";
        });
        var merged = Z().mergeHoldings(book, { parcels: land.parcels, building: null });
        book.parcels = merged.parcels;
        landNotices = merged.skippedParcels.map(function () { return "這筆已讀過，未重複加入。地號若兩次讀得不一樣，請在清單裡改。"; });
        if (!land.parcels.length) landNotices.push("土地標示部裡沒有讀到地號。請核對文字，或手動加入。不會猜測。");
        renderBook();
        refreshZones();
        markDirty();
      });
      return { notices: landNotices.slice() };
    }
    if (mode === "upload") bldgGen += 1;
    if (mode === "reparse") {
      if (!bldgGen) bldgGen = 1;
      else dropSide("bldg", bldgGen);
    }
    var rec = Z().buildingRecord(raw);
    if (el("bldg-raw")) el("bldg-raw").value = rec.clipped || "";
    bldgNotices = [];
    if (!rec.building) {
      bldgNotices = ["建物標示部裡沒有讀到建號或建物門牌。請改在建物區核對文字。"];
      renderBook();
      return { notices: bldgNotices.slice() };
    }
    rec.building.gen = bldgGen;
    rec.building.side = "bldg";
    if (!rec.building.buildNo) bldgNotices.push("沒有讀到建號，已先列入清單。請補建號，才能判斷是否重複。");
    var mergedB = Z().mergeHoldings(book, { parcels: [], building: rec.building });
    book.buildings = mergedB.buildings;
    mergedB.skippedBuildings.forEach(function (b) {
      bldgNotices.push("這筆已讀過，未重複加入：" + (b.buildNo ? "建號 " + b.buildNo : "建物"));
    });
    renderBook();
    markDirty();
    return { notices: bldgNotices.slice() };
  }

  function manualAdd() {
    var key = Z().parcelKeyFromInput(el("zone-lot").value);
    if (!el("zone-dist").value || !el("zone-main").value || !key) {
      landNotices = ["請選擇行政區和段，並填寫地號。不會猜測缺漏的地段。"];
      renderBook();
      return;
    }
    var share = Z().shareInfo(el("zone-share").value);
    var area = numOrNull(el("zone-m2").value);
    var parcel = {
      district: el("zone-dist").value,
      main: el("zone-main").value,
      sub: el("zone-sub").value || null,
      lotKey: key,
      areaM2: area,
      shareText: share ? share.text : null,
      shareValue: share ? share.value : null,
      ping: share && area != null ? Z().toPing(area * share.value) : null,
      gen: -1,
      side: "manual",
      zones: null,
      zoneStatus: "",
    };
    var merged = Z().mergeHoldings(book, { parcels: [parcel], building: null });
    book.parcels = merged.parcels;
    landNotices = merged.skippedParcels.length ? ["這筆已讀過，未重複加入：" + Z().parcelLabel(parcel)] : [];
    renderBook();
    refreshZones();
    markDirty();
  }

  function showAppliedSummary() {
    var box = el("applied-zone-summary");
    if (!box) return;
    clearNode(box);
    box.hidden = false;
    if (!book.parcels.length) {
      addP(box, "muted", "這次沒有土地地號可顯示分區。");
      return;
    }
    addP(box, null, "已帶入的土地分區：");
    book.parcels.forEach(function (p) {
      addP(box, null, Z().parcelLabel(p) + "：" + zoneText(p));
    });
    var totals = Z().sumPing(book.parcels, "ping");
    var msg = totals.sum == null ? "持分後坪合計：尚無可加總的坪數。" : "持分後坪合計：" + fmtNum(totals.sum) + " 坪。";
    addP(box, null, msg);
    var zones = Z().distinctZones(book.parcels);
    if (zones.length > 1) addP(box, "callout warn", "這些地號的使用分區不一致：" + zones.join("、") + "。");
  }

  function finishScan() {
    var addr = "";
    var floor = "";
    var age = "";
    var typ = "";
    var i;
    for (i = 0; i < book.buildings.length; i++) {
      var b = book.buildings[i];
      if (!addr && b.address) addr = String(b.address).trim();
      if (!floor && b.floor != null && String(b.floor).trim() !== "") floor = String(b.floor).trim();
      if (!age && b.age != null && String(b.age).trim() !== "") age = String(b.age).trim();
      if (!typ && b.suggestedType) typ = b.suggestedType;
    }
    var ping = Z().sumPing(book.buildings, "totalPing");
    applied = true;
    session = session || book.parcels.length + book.buildings.length > 0;
    appliedNote = addr ? "" : "沒有讀到建物門牌，試算仍用畫面上的門牌。";
    if (window.ValuationApp && window.ValuationApp.applyFields) {
      window.ValuationApp.applyFields({
        address: addr || undefined,
        ping: ping.sum != null ? String(ping.sum) : undefined,
        floor: floor || undefined,
        age: age || undefined,
        typ: typ || undefined,
      });
    } else if (window.ValuationApp && window.ValuationApp.refresh) {
      window.ValuationApp.refresh();
    }
    showAppliedSummary();
    renderStatus();
    if (addr && window.ZoningUI && window.ZoningUI.showMap) window.ZoningUI.showMap(addr);
    var status = el("scan-status");
    if (status && status.scrollIntoView) status.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearSide(side) {
    var had = side === "land" ? book.parcels.length : book.buildings.length;
    if (side === "land") {
      book.parcels = [];
      landGen = 0;
      landNotices = [];
      if (el("land-raw")) el("land-raw").value = "";
    } else {
      book.buildings = [];
      bldgGen = 0;
      bldgNotices = [];
      if (el("bldg-raw")) el("bldg-raw").value = "";
    }
    renderBook();
    if (had) markDirty();
  }

  function clearTranscript() {
    book = { parcels: [], buildings: [] };
    landGen = 0;
    bldgGen = 0;
    landNotices = [];
    bldgNotices = [];
    session = false;
    applied = false;
    hideApplied();
    ["zone-dist", "zone-main", "zone-sub", "zone-lot", "zone-m2", "zone-share", "land-raw", "bldg-raw"].forEach(function (id) {
      var node = el(id);
      if (node) node.value = "";
    });
    fillMains();
    paint(el("zone-result"), []);
    renderBook();
    renderStatus();
    if (window.ValuationApp && window.ValuationApp.refresh) window.ValuationApp.refresh();
  }
  function manualLookup() {
    fromTranscript = false;
    var key = Z().parcelKeyFromInput(el("zone-lot").value);
    if (!key) {
      showBlocks([{ kind: "warn", title: "", body: "地號請用母號-子號，例如 0123-0004 或 123-4。" }], false);
      return;
    }
    runQueries([{
      district: el("zone-dist").value,
      main: el("zone-main").value,
      sub: el("zone-sub").value,
      subExplicit: true,
      key: key,
      lot: { key: key },
    }], false);
  }

  function searchCore() {
    var project = (el("project") && el("project").value || "").trim();
    var address = (el("addr") && el("addr").value || "").trim();
    return { project: project, address: address, q: project || address };
  }

  function lejuHref(q) {
    return "https://www.leju.com.tw/community_list?city=A&keyword=" + encodeURIComponent(q);
  }

  function href591(q) {
    return "https://sale.591.com.tw/?regionid=1&shType=list&keywords=" + encodeURIComponent(q);
  }

  function housepriceHref(q) {
    return "https://community.houseprice.tw/list/" + encodeURIComponent("台北市") + "_city/" + encodeURIComponent(q) + "_kw/";
  }

  function googleHref(q) {
    return "https://www.google.com/search?hl=zh-TW&q=" + encodeURIComponent(q + " 建案 評價");
  }

  function mapsHref(address) {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address) + "&hl=zh-TW";
  }

  function embedUrl(address) {
    var b64 = btoa(unescape(encodeURIComponent(address))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    return "https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1z" + b64 + "!6i17!3m1!1szh-TW!5m1!1szh-TW";
  }

  function refreshLinks() {
    var core = searchCore();
    var links = [
      ["link-leju", lejuHref],
      ["link-591", href591],
      ["link-hp", housepriceHref],
      ["link-google", googleHref],
    ];
    links.forEach(function (pair) {
      var node = el(pair[0]);
      if (!node) return;
      if (!core.q) {
        node.removeAttribute("href");
        return;
      }
      node.href = pair[1](core.q);
    });
    var gmap = el("link-gmap");
    if (gmap) {
      if (core.address) gmap.href = mapsHref(core.address);
      else gmap.removeAttribute("href");
    }
    var note = el("search-query");
    if (note) {
      note.textContent = core.q
        ? "按下後才會開新分頁。本次搜尋：" + core.q + (core.project ? "（有建案名稱時用建案名稱，否則用門牌）" : "（門牌）")
        : "請先輸入門牌或建案名稱。按下按鈕前不會把文字送到這些網站。";
    }
  }

  function guardLink(event) {
    var node = event.currentTarget;
    if (node.id === "link-gmap") {
      if (!searchCore().address) {
        event.preventDefault();
        text(el("map-status"), "請先輸入門牌，再打開地圖。");
      }
      return;
    }
    if (!searchCore().q) {
      event.preventDefault();
      text(el("search-query"), "請先輸入門牌或建案名稱。");
    }
  }

  function showMap(address) {
    address = String(address || "").trim();
    if (isPending()) {
      text(el("map-status"), "尚未完成。請先按「完成，帶入試算」，才會載入地圖。");
      return;
    }
    if (!address) {
      text(el("map-status"), "請先輸入門牌，再顯示地圖。");
      return;
    }
    var frame = el("map-frame");
    var box = el("map-box");
    if (!frame || !box) return;
    box.hidden = false;
    frame.hidden = false;
    if (mapAddress !== address) {
      mapAddress = address;
      frame.src = embedUrl(address);
    }
    text(el("map-status"), "已依這個門牌載入 Google 地圖。");
    if (box.scrollIntoView) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function taipeiPoint(candidate) {
    if (!candidate || !candidate.location) return null;
    var lat = Number(candidate.location.y);
    var lon = Number(candidate.location.x);
    var attrs = candidate.attributes || {};
    var score = candidate.score != null ? Number(candidate.score) : Number(attrs.Score);
    var kind = attrs.Addr_type || "";
    if (!isFinite(lat) || !isFinite(lon) || !isFinite(score)) return null;
    if (score < 90) return null;
    if (kind !== "PointAddress" && kind !== "StreetAddress" && kind !== "Subaddress") return null;
    if (lat < 24.9 || lat > 25.3 || lon < 121.4 || lon > 121.7) return null;
    return { lat: lat, lon: lon };
  }

  function geocode(address) {
    var url = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&maxLocations=1&countryCode=TWN&outFields=Addr_type,Score&SingleLine=" + encodeURIComponent(address);
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      var list = data && data.candidates;
      return list && list.length ? taipeiPoint(list[0]) : null;
    });
  }

  function openStreet() {
    var address = searchCore().address;
    if (!address) {
      text(el("map-status"), "請先輸入門牌，再打開街景。");
      return;
    }
    var popup = window.open("about:blank", "_blank");
    text(el("map-status"), "正在查門牌座標…");
    geocode(address).then(function (point) {
      var url = point
        ? "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=" + point.lat + "," + point.lon + "&hl=zh-TW"
        : mapsHref(address);
      if (popup) popup.location = url;
      else window.open(url, "_blank");
      text(el("map-status"), point
        ? "已用門牌座標開啟街景。"
        : "查不到門牌座標，已改開 Google 地圖，請再點街景。");
    }).catch(function () {
      var url = mapsHref(address);
      if (popup) popup.location = url;
      else window.open(url, "_blank");
      text(el("map-status"), "座標服務暫時無法使用，已改開 Google 地圖，請再點街景。");
    });
  }

  var CLOUD_URL = "https://tv-valuation-store.rec-draw.workers.dev/records";
  var CLOUD_PASS = "tv-public-shared-v1";
  var cloudTimer = null;
  var cloudHydrated = false;
  var cloudDirty = false;

  function cloudStatus(message) {
    text(el("cloud-status"), message || "");
  }

  function taipeiClock(iso) {
    var when = iso ? new Date(iso) : new Date();
    if (!isFinite(when.getTime())) when = new Date();
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Taipei",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(when);
  }

  function numOrKeep(value) {
    if (value == null || value === "") return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }

  function cloudPayload() {
    return {
      land: book.parcels.map(function (p) {
        return {
          district: p.district || "",
          main: p.main || "",
          sub: p.sub == null ? "" : String(p.sub),
          lotKey: p.lotKey || "",
          areaM2: numOrKeep(p.areaM2),
          shareText: p.shareText || "",
          shareValue: numOrKeep(p.shareValue),
          ping: numOrKeep(p.ping),
          zones: Array.isArray(p.zones) ? p.zones.slice() : [],
          zoneStatus: p.zoneStatus || "",
        };
      }),
      building: book.buildings.map(function (b) {
        return {
          buildNo: b.buildNo || "",
          district: b.district || "",
          main: b.main || "",
          sub: b.sub == null ? "" : String(b.sub),
          address: b.address || "",
          mainPing: numOrKeep(b.mainPing),
          attachedPing: numOrKeep(b.attachedPing),
          commonSharePing: numOrKeep(b.commonSharePing),
          commonShareText: b.commonShareText || "",
          totalPing: numOrKeep(b.totalPing),
          parkingPing: numOrKeep(b.parkingPing),
          floor: b.floor == null ? null : b.floor,
          completeDate: b.completeDate || "",
          age: numOrKeep(b.age),
          suggestedType: b.suggestedType || "",
        };
      }),
    };
  }

  function cloudRequest(method, body) {
    var headers = { "X-Passcode": CLOUD_PASS };
    var opts = { method: method, headers: headers };
    if (body) {
      var raw = JSON.stringify(body);
      if (raw.length > 200000) return Promise.reject(new Error("清單超過 200KB，無法儲存。"));
      headers["Content-Type"] = "application/json";
      opts.body = raw;
    }
    return fetch(CLOUD_URL, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (method === "GET" && res.status === 404) return { land: [], building: [] };
        if (!res.ok || (data && data.ok === false)) {
          throw new Error((data && (data.error || data.message)) || ("雲端回應 " + res.status));
        }
        return data || {};
      });
    });
  }

  function restoreCloud(data) {
    var land = Array.isArray(data.land) ? data.land : [];
    var building = Array.isArray(data.building) ? data.building : [];
    book.parcels = land.map(function (p) {
      return {
        district: p.district || "",
        main: p.main || "",
        sub: p.sub === "" || p.sub == null ? null : String(p.sub),
        lotKey: p.lotKey || "",
        areaM2: numOrKeep(p.areaM2),
        shareText: p.shareText || null,
        shareValue: numOrKeep(p.shareValue),
        ping: numOrKeep(p.ping),
        zones: Array.isArray(p.zones) ? p.zones.slice() : null,
        zoneStatus: p.zoneStatus || (Array.isArray(p.zones) && p.zones.length ? "hit" : ""),
        gen: -1,
        side: "cloud",
      };
    });
    book.buildings = building.map(function (b) {
      return {
        buildNo: b.buildNo || "",
        district: b.district || "",
        main: b.main || "",
        sub: b.sub === "" || b.sub == null ? null : String(b.sub),
        address: b.address || "",
        mainPing: numOrKeep(b.mainPing),
        attachedPing: numOrKeep(b.attachedPing),
        commonSharePing: numOrKeep(b.commonSharePing),
        commonShareText: b.commonShareText || null,
        totalPing: numOrKeep(b.totalPing),
        parkingPing: numOrKeep(b.parkingPing),
        floor: b.floor == null || b.floor === "" ? null : b.floor,
        completeDate: b.completeDate || "",
        age: numOrKeep(b.age),
        suggestedType: b.suggestedType || "",
        gen: -1,
        side: "cloud",
      };
    });
    if (el("land-raw")) el("land-raw").value = "";
    if (el("bldg-raw")) el("bldg-raw").value = "";
    landNotices = [];
    bldgNotices = [];
    applied = false;
    appliedNote = "";
    session = book.parcels.length + book.buildings.length > 0;
    hideApplied();
    renderBook();
    renderStatus();
  }

  function scheduleCloudSave() {
    cloudDirty = true;
    if (!cloudHydrated) return;
    if (cloudTimer) clearTimeout(cloudTimer);
    cloudTimer = setTimeout(flushCloud, 1000);
  }

  function flushCloud() {
    cloudTimer = null;
    if (!cloudHydrated || !cloudDirty) return;
    cloudDirty = false;
    cloudRequest("PUT", cloudPayload()).then(function (data) {
      cloudStatus("已自動儲存 " + taipeiClock(data && data.savedAt));
    }).catch(function (err) {
      cloudDirty = true;
      cloudStatus(err && err.message ? err.message : "自動儲存失敗。");
    });
  }

  function loadCloud(done) {
    cloudStatus("正在讀取雲端清單…");
    cloudRequest("GET").then(function (data) {
      if (!cloudDirty) restoreCloud(data || {});
      if (data && ((data.land && data.land.length) || (data.building && data.building.length))) {
        cloudStatus(data.savedAt ? "已讀回公開清單。上次儲存 " + taipeiClock(data.savedAt) + "。請按完成才會帶入試算。" : "已讀回公開清單。請按完成才會帶入試算。");
      } else if (!cloudDirty) {
        cloudStatus("公開清單目前是空的。");
      }
      if (done) done();
    }).catch(function (err) {
      cloudStatus(err && err.message ? err.message : "雲端暫時讀不到。");
      if (done) done();
    });
  }

  function deleteCloud() {
    var ok = window.confirm("清除後，所有打開這個網站的人都看不到這份雲端清單。這支手機上的清單會留著。確定清除？");
    if (!ok) return;
    if (cloudTimer) clearTimeout(cloudTimer);
    cloudDirty = false;
    cloudRequest("DELETE").then(function () {
      cloudStatus("已清除雲端資料。這支手機上的清單還在。");
    }).catch(function (err) {
      cloudStatus(err && err.message ? err.message : "清除失敗。");
    });
  }

  function initCloud() {
    loadCloud(function () { cloudHydrated = true; if (cloudDirty) scheduleCloudSave(); });
  }

  function bind() {
    ["zone-dist"].forEach(function (id) {
      var node = el(id);
      if (node) node.addEventListener("change", fillMains);
    });
    var main = el("zone-main");
    if (main) main.addEventListener("change", fillSubs);
    var go = el("zone-go");
    if (go) go.addEventListener("click", function (e) {
      e.preventDefault();
      manualLookup();
    });
    var add = el("zone-add");
    if (add) add.addEventListener("click", function (e) {
      e.preventDefault();
      manualAdd();
    });
    ["addr", "project"].forEach(function (id) {
      var node = el(id);
      if (!node) return;
      node.addEventListener("input", refreshLinks);
      node.addEventListener("change", refreshLinks);
    });
    ["link-leju", "link-591", "link-hp", "link-google", "link-gmap"].forEach(function (id) {
      var node = el(id);
      if (node) node.addEventListener("click", guardLink);
    });
    var show = el("btn-map");
    if (show) show.addEventListener("click", function (e) {
      e.preventDefault();
      showMap(searchCore().address);
    });
    var street = el("btn-street");
    if (street) street.addEventListener("click", function (e) {
      e.preventDefault();
      if (isPending()) {
        text(el("map-status"), "尚未完成。請先按「完成，帶入試算」，才會開啟街景。");
        return;
      }
      openStreet();
    });
    var finish = el("btn-finish");
    if (finish) finish.addEventListener("click", function (e) {
      e.preventDefault();
      finishScan();
    });
    var cloudDelete = el("cloud-delete");
    if (cloudDelete) cloudDelete.addEventListener("click", function (e) { e.preventDefault(); deleteCloud(); });
    initCloud();
    refreshLinks();
    renderBook();
    ensureIndex().catch(function () {
      text(el("zone-updated"), "無法載入");
      showBlocks([{ kind: "danger", title: "", body: "無法載入分區資料。請用網頁伺服器開啟本站。" }], false);
    });
  }

  window.ScanFlow = {
    isPending: isPending,
    counts: counts,
  };
  window.ZoningUI = {
    ingestKind: ingestKind,
    clearTranscript: clearTranscript,
    clearSide: clearSide,
    showMap: showMap,
    onAddressChanged: refreshLinks,
    refreshLinks: refreshLinks,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
