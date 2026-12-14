/* 臺北市土地使用分區：謄本／手動地號解析，以及本地 shard 查詢。不上傳地號。 */
(function (root) {
  "use strict";

  var DISTRICTS = ["中正區", "大同區", "中山區", "松山區", "大安區", "萬華區", "信義區", "士林區", "北投區", "內湖區", "南港區", "文山區"];
  var CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

  function normalize(s) {
    s = String(s == null ? "" : s);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 0x3000) out += " ";
      else if (c >= 0xff01 && c <= 0xff5e) out += String.fromCharCode(c - 0xfee0);
      else out += s.charAt(i);
    }
    return out.replace(/[～〜]/g, "~").replace(/[—–－]/g, "-").replace(/台北/g, "臺北").replace(/／/g, "/");
  }

  function compact(s) {
    return normalize(s)
      .replace(/[\s\u00a0\u200b:：,，。、]+/g, "")
      .replace(/[*＊※]+/g, "")
      .replace(/\.(?![0-9])/g, "");
  }

  function pad4(n) {
    var s = String(parseInt(n, 10));
    if (!/^[0-9]+$/.test(s)) return null;
    if (s.length > 4) return null;
    while (s.length < 4) s = "0" + s;
    return s;
  }

  function parcelKey(mother, child) {
    var a = pad4(mother);
    var b = pad4(child == null ? "0" : child);
    if (!a || !b) return null;
    return a + "-" + b;
  }

  function cnDigit(token) {
    if (token == null || token === "") return null;
    if (/^[0-9]+$/.test(token)) return parseInt(token, 10);
    if (Object.prototype.hasOwnProperty.call(CN, token)) return CN[token];
    return null;
  }

  function subToKey(raw) {
    if (raw == null) return null;
    var t = compact(raw);
    if (!t || t === "無" || t === "無小段") return "0";
    t = t.replace(/小段$/, "");
    if (!t || t === "無") return "0";
    if (t.indexOf("重劃") === 0) {
      var rest = t.slice(2);
      var n = cnDigit(rest);
      return "重劃" + (n == null ? rest : String(n));
    }
    var n2 = cnDigit(t);
    if (n2 == null) return t;
    return String(n2);
  }

  function subLabel(sub) {
    if (sub === "0") return "無小段";
    if (/^[0-9]+$/.test(sub)) {
      var n = parseInt(sub, 10);
      if (n === 10) return "十小段";
      if (n > 0 && n < 10) {
        var names = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
        return names[n] + "小段";
      }
      return sub + "小段";
    }
    if (sub.slice(-2) === "小段") return sub;
    return sub + "小段";
  }

  function mainLabel(main) {
    return main ? main + "段" : "";
  }

  function sectionLabel(main, sub) {
    if (!main) return "";
    if (sub === "0") return main + "段";
    return main + "段" + subLabel(sub);
  }

  function displayZone(text) {
    var t = String(text || "").trim();
    if (t.length > 1 && t.charAt(t.length - 1) === "。") t = t.slice(0, -1);
    return t;
  }

  function isRoadSection(name, nameIndex, text) {
    if (!name) return true;
    if (/^[0-9一二三四五六七八九十]+$/.test(name)) return true;
    if (nameIndex <= 0) return false;
    var prev = text.charAt(nameIndex - 1);
    return "路街道".indexOf(prev) >= 0;
  }

  function pushLot(lots, mother, child) {
    var key = parcelKey(mother, child);
    if (!key) return;
    for (var i = 0; i < lots.length; i++) if (lots[i].key === key) return;
    lots.push({ mother: String(parseInt(mother, 10)), child: String(parseInt(child, 10)), key: key });
  }

  function findLots(text) {
    var lots = [];
    var re = /地號([0-9]{1,4})[-之]([0-9]{1,4})/g;
    var m;
    while ((m = re.exec(text))) pushLot(lots, m[1], m[2]);
    if (!lots.length) {
      re = /地號([0-9]{8})/g;
      while ((m = re.exec(text))) pushLot(lots, m[1].slice(0, 4), m[1].slice(4));
    }
    if (!lots.length) {
      re = /([0-9]{1,4})[-之]([0-9]{1,4})地號/g;
      while ((m = re.exec(text))) pushLot(lots, m[1], m[2]);
    }
    if (!lots.length) {
      re = /地號([0-9]{1,4})號/g;
      while ((m = re.exec(text))) pushLot(lots, m[1], "0");
    }
    if (!lots.length) {
      re = /段(?:[0-9一二三四五六七八九十]+小段|小段[0-9一二三四五六七八九十]+|重劃[0-9一二三四五六七八九十]+小段)?([0-9]{3,4})-([0-9]{3,4})/g;
      while ((m = re.exec(text))) pushLot(lots, m[1], m[2]);
    }
    return lots;
  }

  function findSections(text) {
    var distAlt = DISTRICTS.join("|");
    var name = "(?:(?![路街道巷弄號市區段])[\\u4e00-\\u9fff]){2,3}";
    var subNum = "[0-9一二三四五六七八九十]+";
    var re = new RegExp(
      "(" + distAlt + ")?(" + name + ")段(?:(" + subNum + ")小段|小段(" + subNum + ")|(重劃" + subNum + ")小段)?",
      "g"
    );
    var out = [];
    var m;
    while ((m = re.exec(text))) {
      var nameIndex = m.index + (m[1] ? m[1].length : 0);
      if (isRoadSection(m[2], nameIndex, text)) continue;
      var subRaw = m[3] || m[4] || m[5] || null;
      if (!subRaw) {
        var ahead = text.slice(m.index, m.index + 24);
        var sm = ahead.match(/小段(無|[0-9一二三四五六七八九十]+|重劃[0-9一二三四五六七八九十]+)/);
        if (sm) subRaw = sm[1];
      }
      var district = m[1] || null;
      if (!district) {
        var before = text.slice(Math.max(0, m.index - 12), m.index);
        for (var d = 0; d < DISTRICTS.length; d++) {
          if (before.indexOf(DISTRICTS[d]) >= 0) district = DISTRICTS[d];
        }
      }
      out.push({
        district: district,
        main: m[2],
        sub: subRaw ? subToKey(subRaw) : null,
        subExplicit: !!subRaw,
        index: m.index,
      });
    }
    return out;
  }

  function parseLand(raw) {
    var text = compact(raw);
    var sections = text ? findSections(text) : [];
    var lots = text ? findLots(text) : [];
    var district = null;
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].district) { district = sections[i].district; break; }
    }
    if (!district && text) {
      for (var d = 0; d < DISTRICTS.length; d++) {
        if (text.indexOf(DISTRICTS[d]) >= 0) { district = DISTRICTS[d]; break; }
      }
    }
    var queries = [];
    if (sections.length && lots.length) {
      for (var L = 0; L < lots.length; L++) {
        var lot = lots[L];
        var lotPos = text.indexOf("地號");
        if (lotPos < 0) lotPos = text.indexOf(lot.key);
        var best = sections[0];
        var bestD = 1e9;
        for (var s = 0; s < sections.length; s++) {
          var dist = lotPos - sections[s].index;
          if (dist < 0) dist = -dist + 1000;
          if (dist < bestD) { bestD = dist; best = sections[s]; }
        }
        queries.push({
          district: best.district || district,
          main: best.main,
          sub: best.sub,
          subExplicit: best.subExplicit,
          lot: lot,
        });
      }
    } else if (sections.length) {
      queries.push({
        district: sections[0].district || district,
        main: sections[0].main,
        sub: sections[0].sub,
        subExplicit: sections[0].subExplicit,
        lot: lots[0] || null,
      });
    } else if (lots.length) {
      for (var k = 0; k < lots.length; k++) {
        queries.push({ district: district, main: null, sub: null, subExplicit: false, lot: lots[k] });
      }
    }
    return { district: district, sections: sections, lots: lots, queries: queries };
  }

  function parcelKeyFromInput(raw) {
    var t = compact(raw);
    if (!t) return null;
    var m = t.match(/^([0-9]{1,4})[-之]([0-9]{1,4})$/);
    if (m) return parcelKey(m[1], m[2]);
    m = t.match(/^([0-9]{8})$/);
    if (m) return parcelKey(m[1].slice(0, 4), m[1].slice(4));
    m = t.match(/^([0-9]{1,4})$/);
    if (m) return parcelKey(m[1], "0");
    m = t.match(/([0-9]{1,4})[-之]([0-9]{1,4})/);
    if (m) return parcelKey(m[1], m[2]);
    return null;
  }

  function resolveQuery(index, query) {
    var district = query.district;
    var main = query.main;
    var sub = query.sub;
    var key = query.lot ? query.lot.key : query.key;
    if (!index || !index.districts) return { status: "nodata" };
    if (!district || !index.districts[district]) return { status: "nodistrict", district: district };
    var mains = index.districts[district];
    if (main && main.slice(-1) === "段") main = main.slice(0, -1);
    if (!main || !mains[main]) return { status: "nosection", district: district, main: main };
    var subs = mains[main];
    var subKeys = Object.keys(subs);
    if (sub == null || sub === "") {
      if (subKeys.length === 1) sub = subKeys[0];
      else return { status: "needsub", district: district, main: main, subs: subKeys };
    }
    sub = subToKey(sub);
    if (!Object.prototype.hasOwnProperty.call(subs, sub)) {
      return { status: "nosub", district: district, main: main, sub: sub, subs: subKeys };
    }
    if (!key) return { status: "nolot", district: district, main: main, sub: sub, file: subs[sub] };
    return {
      status: "ready",
      district: district,
      main: main,
      sub: sub,
      key: key,
      file: subs[sub],
      label: district + sectionLabel(main, sub) + " " + key,
    };
  }

  function zonesFromShard(shard, key) {
    if (!shard || !shard.p || !Object.prototype.hasOwnProperty.call(shard.p, key)) return null;
    var id = shard.p[key];
    var ids = typeof id === "number" ? [id] : id;
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var text = shard.z && shard.z[ids[i]];
      if (text) out.push(displayZone(text));
    }
    return out.length ? out : null;
  }

  function padN(n, width) {
    var s = String(parseInt(n, 10));
    if (!/^[0-9]+$/.test(s) || s.length > width) return null;
    while (s.length < width) s = "0" + s;
    return s;
  }

  function toPing(m2) {
    if (m2 == null || !isFinite(Number(m2))) return null;
    return Math.round(Number(m2) * 0.3025 * 100) / 100;
  }

  function shareInfo(raw) {
    if (raw == null || raw === "") return null;
    if (root.Transcript && root.Transcript.parseShare) {
      var parsed = root.Transcript.parseShare(raw);
      return parsed ? { value: parsed.value, text: parsed.text } : null;
    }
    var t = compact(raw);
    if (!t) return null;
    if (/全部|所有權全部|^1\/1$/.test(t)) return { value: 1, text: "全部" };
    var m = t.match(/([0-9]+)分之([0-9]+)/);
    if (m) {
      var den = parseInt(m[1], 10);
      var num = parseInt(m[2], 10);
      if (den) return { value: Math.round((num / den) * 10000) / 10000, text: m[1] + "分之" + m[2] };
    }
    m = t.match(/([0-9]+(?:\.[0-9]+)?)\/([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      var a = Number(m[1]);
      var b = Number(m[2]);
      if (b) return { value: Math.round((a / b) * 10000) / 10000, text: m[1] + "/" + m[2] };
    }
    return null;
  }

  function areaIn(chunk) {
    if (!chunk) return null;
    var labeled = chunk.match(/[面而][積績][^0-9]{0,24}([0-9]+\.[0-9]{2})/);
    if (labeled) return Number(labeled[1]);
    labeled = chunk.match(/[面而][積績][^0-9]{0,4}([0-9]+(?:\.[0-9]+)?)(?=平方公尺|平方米|㎡|$)/);
    if (labeled) return Number(labeled[1]);
    var decimals = chunk.match(/([0-9]+\.[0-9]{2})平方公尺/g);
    if (decimals && decimals.length === 1) {
      var only = decimals[0].match(/([0-9]+\.[0-9]{2})/);
      var n = Number(only[1]);
      if (n > 0 && n < 5000) return n;
    }
    return null;
  }

  function shareIn(chunk) {
    if (!chunk) return null;
    var m = chunk.match(/權利範圍(全部|所有權全部|[0-9]+分之[0-9]+|[0-9.]+\/[0-9.]+|[0-9.]+[%％])/);
    if (m) return shareInfo(m[1]);
    m = chunk.match(/([0-9]+分之[0-9]+)/);
    if (m) return shareInfo(m[1]);
    return null;
  }

  function lotMatches(text) {
    text = String(text || "").replace(/[oO○〇]/g, "0");
    var found = [];
    function add(index, end, mother, child, weak) {
      var key = parcelKey(mother, child);
      if (!key) return;
      for (var i = 0; i < found.length; i++) {
        if (found[i].key === key && Math.abs(found[i].index - index) < 6) return;
      }
      found.push({
        index: index,
        end: end,
        key: key,
        mother: String(parseInt(mother, 10)),
        child: String(parseInt(child, 10)),
        weak: !!weak,
      });
    }
    var re = /地號([0-9]{1,4})[-之]([0-9]{1,4})/g;
    var m;
    while ((m = re.exec(text))) add(m.index, m.index + m[0].length, m[1], m[2]);
    re = /([0-9]{1,4})[-之]([0-9]{1,4})地號/g;
    while ((m = re.exec(text))) add(m.index, m.index + m[0].length, m[1], m[2]);
    if (!found.length) {
      re = /地號([0-9]{8})/g;
      while ((m = re.exec(text))) add(m.index, m.index + m[0].length, m[1].slice(0, 4), m[1].slice(4));
    }
    if (!found.length) {
      re = /地號([0-9]{1,4})號/g;
      while ((m = re.exec(text))) add(m.index, m.index + m[0].length, m[1], "0", true);
    }
    if (!found.length) {
      re = /段(?:[0-9一二三四五六七八九十]+小段|小段[0-9一二三四五六七八九十]+|重劃[0-9一二三四五六七八九十]+小段)?([0-9]{3,4})-([0-9]{3,4})/g;
      while ((m = re.exec(text))) add(m.index, m.index + m[0].length, m[1], m[2]);
    }
    re = /([0-9]{4})-([0-9]{4,8})/g;
    while ((m = re.exec(text))) {
      var child = m[2];
      if (child.length > 4) {
        if (!/^0+$/.test(child.slice(0, child.length - 4))) continue;
        child = child.slice(-4);
      }
      add(m.index, m.index + m[0].length, m[1], child, child === "0000");
    }
    found.sort(function (a, b) { return a.index - b.index; });
    return found;
  }

  function sectionAt(sections, index, fallbackDistrict) {
    var best = null;
    var i;
    for (i = 0; i < sections.length; i++) {
      if (sections[i].index <= index && (!best || sections[i].index > best.index)) best = sections[i];
    }
    if (!best) {
      var bestD = 1e9;
      for (i = 0; i < sections.length; i++) {
        var d = Math.abs(sections[i].index - index);
        if (d < bestD) { bestD = d; best = sections[i]; }
      }
    }
    if (!best) return { district: fallbackDistrict || null, main: null, sub: null, subExplicit: false };
    return {
      district: best.district || fallbackDistrict || null,
      main: best.main,
      sub: best.sub,
      subExplicit: best.subExplicit,
    };
  }

  function parcelId(p) {
    return [p.district || "", p.main || "", p.sub == null ? "" : String(p.sub), p.lotKey || ""].join("|");
  }

  function parcelLabel(p) {
    var sec = "";
    if (p.main) {
      if (p.sub == null || p.sub === "") sec = (p.district || "") + p.main + "段";
      else sec = (p.district || "") + sectionLabel(p.main, p.sub);
    } else sec = p.district || "";
    return (sec ? sec + " " : "") + (p.lotKey || "");
  }

  function labelIndex(text, label) {
    var pattern = String(label).split("").join("\\s*");
    var m = String(text || "").match(new RegExp(pattern));
    return m ? m.index : -1;
  }

  function clipMarkSection(raw, kind) {
    var s = String(raw || "");
    var starts = kind === "building" ? ["建物標示部", "建物標示"] : ["土地標示部", "土地標示"];
    var start = -1;
    var i;
    for (i = 0; i < starts.length; i++) {
      var at = labelIndex(s, starts[i]);
      if (at >= 0 && (start < 0 || at < start)) start = at;
    }
    var body = start >= 0 ? s.slice(start) : s;
    var stops = ["所有權部", "他項權利部", "所有權人", "統一編號", "抵押權", "住址"];
    var cut = -1;
    for (i = 0; i < stops.length; i++) {
      var pos = labelIndex(body, stops[i]);
      if (pos > 0 && (cut < 0 || pos < cut)) cut = pos;
    }
    if (cut >= 0) body = body.slice(0, cut);
    return body;
  }

  function hasBareLandTitle(t) {
    var re = /地登[記紀]/g;
    var m;
    while ((m = re.exec(t))) {
      var prev = m.index > 0 ? t.charAt(m.index - 1) : "";
      if (prev !== "建") return true;
    }
    return false;
  }

  function classifyTranscript(raw) {
    // 地上建物建號 is a land-標示部 field (buildings sitting on the parcel), not a building transcript.
    var t = compact(raw).replace(/地上建物建[號記紀]/g, "");
    var landTitle = /[土士]地登[記紀]/.test(t) || hasBareLandTitle(t);
    var bldTitle = /建物登[記紀]/.test(t);
    var landMark = /[土士]地標示/.test(t);
    var bldMark = /建物標示/.test(t);
    if (landTitle && !bldTitle) return "land";
    if (bldTitle && !landTitle) return "building";
    if (landTitle && bldTitle) {
      return t.search(/[土士]地登/) <= t.search(/建物登/) ? "land" : "building";
    }
    if (landMark && !bldMark) return "land";
    if (bldMark && !landMark) return "building";
    if (landMark && bldMark) {
      return t.search(/[土士]地標示/) <= t.search(/建物標示/) ? "land" : "building";
    }
    var door = /建物門牌|主建物|附屬建物/.test(t);
    var landLine = /地號/.test(t) || /段[0-9一二三四五六七八九十]*小段/.test(t);
    if (door && !landLine) return "building";
    if (landLine && !door) return "land";
    if (door && landLine) return "building";
    return "unknown";
  }

  function headerText(raw) {
    var text = compact(raw);
    var cut = text.search(/[土士]地標示|建物標示/);
    if (cut > 12) return text.slice(0, cut);
    return text.slice(0, 360);
  }

  function parseTitleParcel(raw) {
    var head = headerText(raw).replace(/[oO○〇]/g, "0");
    var sections = findSections(head);
    var lots = lotMatches(head);
    if (!lots.length) {
      var loose = head.match(/([0-9]{4})-([0-9]{4})/);
      if (loose) {
        lots = [{ index: loose.index, end: loose.index + loose[0].length, key: parcelKey(loose[1], loose[2]), mother: loose[1], child: loose[2] }];
      }
    }
    if (!lots.length) return null;
    var lot = lots[0];
    var sec = sections.length ? sectionAt(sections, lot.index, null) : { main: null, district: null, sub: null };
    if (!sec.main || sec.sub == null) {
      var fuzzy = fuzzySectionNear(head, lot.index);
      if (fuzzy) {
        if (!sec.main) sec = fuzzy;
        else if (sec.sub == null && fuzzy.sub) {
          sec.sub = fuzzy.sub;
          sec.subExplicit = true;
        }
      } else if (!sec.main) return null;
    }
    if (!sec.district) {
      var d;
      for (d = 0; d < DISTRICTS.length; d++) {
        if (head.indexOf(DISTRICTS[d]) >= 0) { sec.district = DISTRICTS[d]; break; }
      }
    }
    return {
      district: sec.district,
      main: sec.main,
      sub: sec.sub,
      lotKey: lot.key,
      areaM2: null,
      shareText: null,
      shareValue: null,
      ping: null,
    };
  }

  function canonicalShare(token) {
    var raw = String(token || "");
    var info = shareInfo(raw);
    var m = raw.match(/([0-9]+)分之([0-9]+)/);
    if (!m) return info;
    var denoms = ["1000000", "100000", "10000", "1000"];
    var digits = m[1];
    var i;
    if (/^0{3,5}$/.test(digits)) digits = "1" + digits;
    for (i = 0; i < denoms.length; i++) {
      var den = denoms[i];
      if (digits.slice(-den.length) !== den) continue;
      if (digits.length - den.length > 2) continue;
      var num = String(parseInt(m[2], 10));
      if (den === "10000" && num.length > 3) return null;
      if (den !== "10000" && den !== "1000") return null;
      return shareInfo(den + "分之" + num);
    }
    return null;
  }

  function ownershipShare(raw) {
    var s = String(raw || "");
    var start = labelIndex(s, "土地所有權部");
    if (start < 0) start = labelIndex(s, "所有權部");
    var rest;
    if (start < 0) {
      var mark = labelIndex(s, "權利範圍");
      if (mark < 0) return null;
      rest = s.slice(mark);
    } else {
      rest = s.slice(start);
    }
    var endPos = labelIndex(rest, "他項權利部");
    var hist = labelIndex(rest, "歷次取得");
    if (hist > 0 && (endPos < 0 || hist < endPos)) endPos = hist;
    if (endPos > 0) rest = rest.slice(0, endPos);
    var t = compact(rest);
    var re = /權利範圍[^0-9全]{0,12}(全部|所有權全部|[0-9]+分之[0-9]+|[0-9]+(?:\.[0-9]+)?\/[0-9]+(?:\.[0-9]+)?)/g;
    var m = re.exec(t);
    if (!m) return null;
    return canonicalShare(m[1]);
  }

  function fuzzySectionNear(head, lotIndex) {
    var win = head.slice(Math.max(0, lotIndex - 18), lotIndex);
    var re = /([\u4e00-\u9fff]{2})[\u4e00-\u9fff]{0,2}([0-9一二三四五六七八九十])小/g;
    var m;
    var best = null;
    while ((m = re.exec(win))) best = m;
    if (!best) return null;
    var pre = win.slice(Math.max(0, best.index - 6), best.index);
    var district = null;
    var d;
    for (d = 0; d < DISTRICTS.length; d++) {
      var shortName = DISTRICTS[d].slice(0, DISTRICTS[d].length - 1);
      if (pre.indexOf(DISTRICTS[d]) >= 0 || pre.indexOf(shortName) >= 0) district = DISTRICTS[d];
    }
    return { district: district, main: best[1], sub: String(subToKey(best[2])), subExplicit: true };
  }

  function parseBuildingId(text) {
    var commonAt = text.search(/共有部分/);
    var headEnd = commonAt >= 0 ? commonAt : Math.min(text.length, 180);
    var early = text.slice(0, headEnd).match(/([0-9]{4,5})-([0-9]{3})/);
    if (early) {
      var ea = padN(early[1], 5);
      var eb = padN(early[2], 3);
      if (ea && eb) return { buildNo: ea + "-" + eb, index: early.index };
    }
    var candidates = [];
    var re = /建號([0-9]{1,5})-([0-9]{1,3})/g;
    var m;
    while ((m = re.exec(text))) candidates.push({ index: m.index, a: m[1], b: m[2] });
    re = /([0-9]{3,5})-([0-9]{3})建號/g;
    while ((m = re.exec(text))) candidates.push({ index: m.index, a: m[1], b: m[2] });
    candidates.sort(function (x, y) { return x.index - y.index; });
    var i;
    function pack(item) {
      var a = padN(item.a, 5);
      var b = padN(item.b, 3);
      if (!a || !b) return null;
      return { buildNo: a + "-" + b, index: item.index };
    }
    for (i = 0; i < candidates.length; i++) {
      if (commonAt >= 0 && candidates[i].index > commonAt) continue;
      var hit = pack(candidates[i]);
      if (hit) return hit;
    }
    if (candidates.length) return pack(candidates[0]);
    m = text.match(/建號([0-9]{8})/);
    if (m) return { buildNo: m[1].slice(0, 5) + "-" + m[1].slice(5), index: m.index };
    return null;
  }

  function sameBuilding(a, b) {
    if (!a || !b || !a.buildNo || !b.buildNo) return false;
    if (a.buildNo !== b.buildNo) return false;
    if (a.commonShareText && b.commonShareText && a.commonShareText !== b.commonShareText) return false;
    return true;
  }

  function buildingLabel(b) {
    var sec = "";
    if (b && (b.district || b.main)) sec = (b.district || "") + sectionLabel(b.main, b.sub == null ? "0" : b.sub) + " ";
    return sec + "建號 " + (b && b.buildNo ? b.buildNo : "");
  }

  function parseHoldings(raw, transcriptParsed) {
    var text = compact(raw);
    var sections = text ? findSections(text) : [];
    var district = null;
    var i;
    for (i = 0; i < sections.length; i++) {
      if (sections[i].district) { district = sections[i].district; break; }
    }
    if (!district && text) {
      for (i = 0; i < DISTRICTS.length; i++) {
        if (text.indexOf(DISTRICTS[i]) >= 0) { district = DISTRICTS[i]; break; }
      }
    }
    var matches = text ? lotMatches(text) : [];
    var parcels = [];
    for (i = 0; i < matches.length; i++) {
      var lot = matches[i];
      var next = i + 1 < matches.length ? matches[i + 1].index : text.length;
      var chunk = text.slice(lot.index, Math.min(next, lot.index + 180));
      var sec = sectionAt(sections, lot.index, district);
      var area = areaIn(chunk);
      var share = shareIn(chunk);
      var ping = share ? toPing(area == null ? null : area * share.value) : null;
      void transcriptParsed;
      parcels.push({
        district: sec.district,
        main: sec.main,
        sub: sec.sub,
        lotKey: lot.key,
        areaM2: area,
        shareText: share ? share.text : null,
        shareValue: share ? share.value : null,
        ping: ping,
      });
    }
    parcels = collapseParcels(parcels);
    var building = null;
    var bid = text ? parseBuildingId(text) : null;
    if (bid) {
      var bsec = sectionAt(sections, bid.index, district);
      var totalPing = transcriptParsed && transcriptParsed.totalPing != null ? transcriptParsed.totalPing : null;
      building = {
        buildNo: bid.buildNo,
        district: bsec.district,
        main: bsec.main,
        sub: bsec.sub,
        address: transcriptParsed && transcriptParsed.address ? transcriptParsed.address : null,
        totalPing: totalPing,
      };
    }
    return { parcels: parcels, building: building, district: district };
  }

  function collapseParcels(records) {
    var map = {};
    var order = [];
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      var id = parcelId(rec);
      if (!map[id]) {
        map[id] = rec;
        order.push(id);
      } else {
        var cur = map[id];
        if (cur.areaM2 == null && rec.areaM2 != null) cur.areaM2 = rec.areaM2;
        if (cur.shareValue == null && rec.shareValue != null) {
          cur.shareValue = rec.shareValue;
          cur.shareText = rec.shareText;
        }
        if (cur.ping == null && cur.areaM2 != null && cur.shareValue != null) cur.ping = toPing(cur.areaM2 * cur.shareValue);
      }
    }
    var out = [];
    for (var j = 0; j < order.length; j++) out.push(map[order[j]]);
    return out;
  }

  function sumPing(records, field) {
    var sum = 0;
    var n = 0;
    var missing = 0;
    for (var i = 0; i < records.length; i++) {
      var v = records[i][field];
      if (v == null || !isFinite(Number(v))) missing += 1;
      else { sum += Number(v); n += 1; }
    }
    return { sum: n ? Math.round(sum * 100) / 100 : null, n: n, missing: missing };
  }

  function sameParcelRecord(a, b) {
    if (!a || !b || parcelId(a) !== parcelId(b)) return false;
    if (a.shareText && b.shareText && a.shareText !== b.shareText) return false;
    return true;
  }

  function mergeHoldings(state, incoming) {
    var parcels = (state.parcels || []).slice();
    var buildings = (state.buildings || []).slice();
    var skippedParcels = [];
    var skippedBuildings = [];
    var fresh = collapseParcels(incoming.parcels || []);
    var i;
    for (i = 0; i < fresh.length; i++) {
      var incomingParcel = fresh[i];
      var folded = false;
      for (var p = 0; p < parcels.length; p++) {
        if (!sameParcelRecord(parcels[p], incomingParcel)) continue;
        if (parcels[p].areaM2 == null && incomingParcel.areaM2 != null) parcels[p].areaM2 = incomingParcel.areaM2;
        if (parcels[p].shareValue == null && incomingParcel.shareValue != null) {
          parcels[p].shareText = incomingParcel.shareText;
          parcels[p].shareValue = incomingParcel.shareValue;
          if (parcels[p].areaM2 != null) parcels[p].ping = toPing(parcels[p].areaM2 * parcels[p].shareValue);
        }
        skippedParcels.push(incomingParcel);
        folded = true;
        break;
      }
      if (!folded) parcels.push(incomingParcel);
    }
    if (incoming.building) {
      var dup = false;
      for (i = 0; i < buildings.length; i++) if (sameBuilding(buildings[i], incoming.building)) dup = true;
      if (dup) skippedBuildings.push(incoming.building);
      else buildings.push(incoming.building);
    }
    return {
      parcels: parcels,
      buildings: buildings,
      skippedParcels: skippedParcels,
      skippedBuildings: skippedBuildings,
    };
  }

  function buildingRecord(raw) {
    var clipped = clipMarkSection(raw, "building");
    var text = compact(headerText(raw) + "\n" + clipped);
    var parsed = root.Transcript && root.Transcript.parseTranscript ? root.Transcript.parseTranscript(text) : null;
    var ownerShareText = null;
    if (/權利範圍.{0,8}全部/.test(text)) ownerShareText = "全部";
    var bid = text ? parseBuildingId(text) : null;
    var sections = text ? findSections(text) : [];
    var anchor = bid ? bid.index : 0;
    var sec = sectionAt(sections, anchor, null);
    var useful = bid || (parsed && (parsed.address || parsed.totalPing != null || parsed.mainM2 != null || parsed.floor != null));
    if (!useful) return { clipped: clipped, building: null };
    return {
      clipped: clipped,
      building: {
        buildNo: bid ? bid.buildNo : "",
        district: sec.district,
        main: sec.main,
        sub: sec.sub,
        address: parsed && parsed.address ? parsed.address : "",
        mainPing: parsed ? parsed.mainPing : null,
        attachedPing: parsed ? parsed.attachedPing : null,
        commonSharePing: parsed ? parsed.commonSharePing : null,
        commonShareText: parsed ? parsed.commonShareText : null,
        ownerShareText: ownerShareText,
        totalPing: parsed ? parsed.totalPing : null,
        parkingM2: parsed ? parsed.parkingM2 : null,
        parkingPing: parsed ? parsed.parkingPing : null,
        floor: parsed ? parsed.floor : null,
        completeDate: parsed && parsed.completeDate ? parsed.completeDate.raw : "",
        age: parsed ? parsed.age : null,
        suggestedType: parsed ? parsed.suggestedType : "",
      },
    };
  }

  var LOOKALIKE = [
    ["懷", "壞", 0.92], ["懷", "懐", 0.95], ["懷", "怀", 0.75],
    ["生", "主", 0.5], ["生", "牛", 0.45],
    ["人", "入", 0.7], ["人", "仁", 0.62], ["人", "八", 0.4],
    ["大", "太", 0.72], ["土", "士", 0.78], ["日", "曰", 0.82],
    ["己", "已", 0.85], ["己", "巳", 0.8], ["已", "巳", 0.8],
    ["未", "末", 0.72], ["木", "本", 0.55], ["王", "玉", 0.5],
    ["力", "刀", 0.62], ["天", "夫", 0.5], ["安", "女", 0.35],
    ["文", "交", 0.45], ["東", "束", 0.55], ["石", "右", 0.6], ["金", "全", 0.45],
  ];

  function charSim(a, b) {
    if (a === b) return 1;
    var best = 0;
    var i;
    for (i = 0; i < LOOKALIKE.length; i++) {
      var pair = LOOKALIKE[i];
      if ((pair[0] === a && pair[1] === b) || (pair[0] === b && pair[1] === a)) best = Math.max(best, pair[2]);
    }
    return best;
  }

  function assignScore(x, y) {
    var n = x.length;
    var used = [];
    function walk(i) {
      if (i === n) return 0;
      var best = -1;
      var j;
      for (j = 0; j < n; j++) {
        if (used[j]) continue;
        used[j] = 1;
        var score = charSim(x.charAt(i), y.charAt(j)) + walk(i + 1);
        if (score > best) best = score;
        used[j] = 0;
      }
      return best;
    }
    return n ? walk(0) / n : 0;
  }

  function nameScore(a, b) {
    if (a === b) return 1;
    if (!a || !b || Math.abs(a.length - b.length) > 1) return 0;
    if (a.length !== b.length && Math.min(a.length, b.length) < 2) return 0;
    if (a.length === b.length) return assignScore(a, b);
    var longer = a.length > b.length ? a : b;
    var shorter = a.length > b.length ? b : a;
    var best = 0;
    var i;
    for (i = 0; i < longer.length; i++) {
      var cut = longer.slice(0, i) + longer.slice(i + 1);
      var score = assignScore(shorter, cut) * 0.85;
      if (score > best) best = score;
    }
    return best;
  }

  function sectionCatalog(index) {
    var out = [];
    if (!index || !index.districts) return out;
    Object.keys(index.districts).forEach(function (district) {
      var mains = index.districts[district];
      Object.keys(mains).forEach(function (main) {
        out.push({ district: district, main: main, subs: Object.keys(mains[main]) });
      });
    });
    return out;
  }

  function finishSnap(item, sub, snapped, score, from) {
    var subKey = sub == null || sub === "" ? null : String(sub);
    var subUncertain = !!(subKey != null && item.subs.indexOf(subKey) < 0);
    return {
      district: item.district,
      main: item.main,
      sub: subKey,
      matched: true,
      snapped: !!snapped,
      uncertain: false,
      subUncertain: subUncertain,
      score: score == null ? 1 : score,
      from: from || item.main,
    };
  }

  function snapName(name, sub, index) {
    var catalog = sectionCatalog(index);
    if (!name || !catalog.length) {
      return { main: name, sub: sub, district: null, matched: false, uncertain: true, snapped: false, score: 0 };
    }
    var i;
    for (i = 0; i < catalog.length; i++) {
      if (catalog[i].main === name) return finishSnap(catalog[i], sub, false, 1, name);
    }
    var scored = [];
    for (i = 0; i < catalog.length; i++) {
      var score = nameScore(name, catalog[i].main);
      if (score >= 0.42) scored.push({ item: catalog[i], score: score });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    if (!scored.length || scored[0].score < 0.45) {
      return { main: name, sub: sub, district: null, matched: false, uncertain: true, snapped: false, score: scored.length ? scored[0].score : 0 };
    }
    if (scored[1] && scored[0].score - scored[1].score < 0.12) {
      return {
        main: name,
        sub: sub,
        district: null,
        matched: false,
        uncertain: true,
        snapped: false,
        score: scored[0].score,
        candidates: [scored[0].item.main, scored[1].item.main],
      };
    }
    return finishSnap(scored[0].item, sub, true, scored[0].score, name);
  }

  function snapSection(main, sub, index) {
    var name = String(main || "").replace(/段$/, "");
    var tries = [name];
    if (name.length > 2) tries.push(name.slice(-2));
    if (name.length > 3) tries.push(name.slice(-3));
    var i;
    var best = null;
    for (i = 0; i < tries.length; i++) {
      var hit = snapName(tries[i], sub, index);
      if (hit.matched && !hit.snapped) return hit;
      if (hit.matched && hit.snapped && (!best || hit.score > best.score)) best = hit;
    }
    if (best) return best;
    return snapName(name, sub, index);
  }

  function snapPrefix(name, sub, index) {
    if (!name || name.length < 2) return { matched: false };
    var catalog = sectionCatalog(index);
    var hits = [];
    var i;
    for (i = 0; i < catalog.length; i++) {
      if (catalog[i].main.charAt(0) === name.charAt(0) && catalog[i].main.length === name.length) hits.push(catalog[i]);
    }
    if (hits.length !== 1) return { matched: false };
    return finishSnap(hits[0], sub, true, 0.8, name);
  }

  function isDistrictStem(main) {
    var i;
    for (i = 0; i < DISTRICTS.length; i++) {
      if (DISTRICTS[i].slice(0, -1) === main) return true;
    }
    return false;
  }

  function snapWindows(text, sub, index) {
    var best = null;
    var i;
    for (i = 0; i + 1 < text.length; i++) {
      var pair = text.substr(i, 2);
      if (!/^[\u4e00-\u9fff]{2}$/.test(pair)) continue;
      var hit = snapName(pair, sub, index);
      if (!hit.matched) hit = snapPrefix(pair, sub, index);
      if (!hit.matched || !hit.main) continue;
      if (isDistrictStem(hit.main)) continue;
      if (!best || (hit.score || 0) > (best.score || 0)) best = hit;
    }
    return best;
  }

  function subFromXiao(text) {
    var m = String(text || "").match(/([一二三四五六七八九十])小/);
    if (!m) return null;
    return String(subToKey(m[1]));
  }

  function applySnap(parcel, index) {
    if (!parcel) return parcel;
    if (!parcel.main) {
      parcel.sectionUncertain = true;
      return parcel;
    }
    var snap = snapSection(parcel.main, parcel.sub, index);
    if (snap.matched && snap.main) {
      if (snap.main !== parcel.main) {
        parcel.sectionFrom = snap.from && snap.from !== snap.main ? snap.from : parcel.main;
        parcel.sectionCorrected = true;
      }
      parcel.main = snap.main;
      if (snap.district) parcel.district = snap.district;
      if (snap.sub != null) parcel.sub = snap.sub;
      if (snap.subUncertain) parcel.sectionUncertain = true;
    } else if (snap.uncertain) {
      parcel.sectionUncertain = true;
      parcel.sectionCandidates = snap.candidates || [];
    }
    return parcel;
  }

  function lotSides(titleKey, bodyKey, used) {
    return "標題地號 " + titleKey + " 和標示部地號 " + bodyKey + " 不一致，已採用 " + used + "。請核對。";
  }

  function chooseLot(titleLots, bodyLots) {
    function strong(list) {
      var out = [];
      var i;
      for (i = 0; i < list.length; i++) if (!list[i].weak) out.push(list[i]);
      return out;
    }
    var title = strong(titleLots)[0] || null;
    var body = strong(bodyLots)[0] || null;
    if (!title && !body) {
      title = titleLots[0] || null;
      body = bodyLots[0] || null;
    }
    if (title && body && title.key === body.key && !title.weak && !body.weak) {
      return { key: title.key, warning: "", uncertain: false };
    }
    if (title && body && title.key.slice(0, 4) === body.key.slice(0, 4)) {
      var titleZero = /0000$/.test(title.key);
      var bodyZero = /0000$/.test(body.key);
      if (titleZero && !bodyZero) return { key: body.key, warning: lotSides(title.key, body.key, body.key), uncertain: false };
      if (bodyZero && !titleZero) return { key: title.key, warning: lotSides(title.key, body.key, title.key), uncertain: false };
      if (title.key !== body.key) return { key: title.key, warning: lotSides(title.key, body.key, title.key), uncertain: true };
    }
    var only = title || body;
    if (!only) return null;
    if (only.weak) return { key: only.key, warning: "子號沒有讀到，請核對，不要直接當成 0000。", uncertain: true };
    return { key: only.key, warning: "", uncertain: false };
  }

  function applyShareAndArea(parcel, area, share) {
    if (area != null) parcel.areaM2 = area;
    if (share) {
      parcel.shareText = share.text;
      parcel.shareValue = share.value;
    }
    parcel.ping = parcel.shareValue != null && parcel.areaM2 != null ? toPing(parcel.areaM2 * parcel.shareValue) : null;
    return parcel;
  }

  function landRecord(raw, index) {
    var clipped = clipMarkSection(raw, "land");
    var body = compact(clipped);
    var matter = body.search(/其他登記事項/);
    var mainBody = matter > 0 ? body.slice(0, matter) : body;
    var head = headerText(raw).replace(/[oO○〇]/g, "0");
    var chosen = chooseLot(lotMatches(head), lotMatches(mainBody.replace(/[oO○〇]/g, "0")));
    var area = areaIn(mainBody);
    var share = ownershipShare(raw);
    if (!share) share = shareIn(mainBody);
    var title = parseTitleParcel(raw);
    var parcel = title && (title.lotKey || title.main) ? title : null;
    if (!parcel) {
      var holdings = parseHoldings(mainBody, null);
      parcel = holdings.parcels[0] || null;
    }
    if (!parcel) return { parcels: [], building: null, clipped: clipped, district: null };
    if (chosen && chosen.key) parcel.lotKey = chosen.key;
    if (chosen && chosen.warning) {
      parcel.lotWarning = chosen.warning;
      parcel.lotUncertain = !!chosen.uncertain;
    }
    applyShareAndArea(parcel, area != null ? area : parcel.areaM2, share);
    if (area == null) parcel.areaUncertain = true;
    if (!parcel.shareText) parcel.shareUncertain = true;
    if (index) {
      applySnap(parcel, index);
      var hinted = snapWindows(head, parcel.sub, index);
      if (hinted && hinted.main && (parcel.sectionUncertain || !parcel.main || isDistrictStem(parcel.main))) {
        if (hinted.main !== parcel.main) parcel.sectionFrom = hinted.from || parcel.main;
        parcel.main = hinted.main;
        if (hinted.district) parcel.district = hinted.district;
        parcel.sectionCorrected = true;
        parcel.sectionUncertain = false;
      }
    }
    var xiao = subFromXiao(head) || subFromXiao(compact(raw));
    if (xiao) parcel.sub = xiao;
    if (!parcel.main || parcel.sub == null || parcel.sub === "") parcel.sectionUncertain = true;
    return { parcels: [parcel], building: null, clipped: clipped, district: parcel.district };
  }

  function distinctZones(parcels) {
    var seen = {};
    var out = [];
    for (var i = 0; i < parcels.length; i++) {
      var zones = parcels[i].zones || [];
      for (var z = 0; z < zones.length; z++) {
        if (!seen[zones[z]]) {
          seen[zones[z]] = 1;
          out.push(zones[z]);
        }
      }
    }
    return out;
  }

  var api = {
    DISTRICTS: DISTRICTS,
    normalize: normalize,
    compact: compact,
    pad4: pad4,
    parcelKey: parcelKey,
    subToKey: subToKey,
    subLabel: subLabel,
    mainLabel: mainLabel,
    sectionLabel: sectionLabel,
    displayZone: displayZone,
    parseLand: parseLand,
    parcelKeyFromInput: parcelKeyFromInput,
    resolveQuery: resolveQuery,
    zonesFromShard: zonesFromShard,
    toPing: toPing,
    shareInfo: shareInfo,
    parcelId: parcelId,
    parcelLabel: parcelLabel,
    clipMarkSection: clipMarkSection,
    classifyTranscript: classifyTranscript,
    buildingLabel: buildingLabel,
    sameBuilding: sameBuilding,
    parseHoldings: parseHoldings,
    landRecord: landRecord,
    snapSection: snapSection,
    buildingRecord: buildingRecord,
    mergeHoldings: mergeHoldings,
    sumPing: sumPing,
    distinctZones: distinctZones,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.Zoning = api;
})(typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : this);
