#!/usr/bin/env node
"use strict";

var assert = require("assert");
var fs = require("fs");
var path = require("path");
var Z = require("../zoning.js");

function q0(text) {
  var parsed = Z.parseLand(text);
  return parsed.queries[0] || null;
}

var land = "土地登記謄本 臺北市大安區大安段一小段 地號 0059-0000 面積 120.5平方公尺";
var hit = q0(land);
assert.ok(hit, "parsed a land query");
assert.strictEqual(hit.district, "大安區");
assert.strictEqual(hit.main, "大安");
assert.strictEqual(hit.sub, "1");
assert.strictEqual(hit.lot.key, "0059-0000");

var dashed = q0("大安區大安段三小段地號123-4");
assert.strictEqual(dashed.sub, "3");
assert.strictEqual(dashed.lot.key, "0123-0004");

var zhi = q0("信義區信義段二小段地號8之12");
assert.strictEqual(zhi.main, "信義");
assert.strictEqual(zhi.sub, "2");
assert.strictEqual(zhi.lot.key, "0008-0012");

var road = Z.parseLand("臺北市內湖區民權東路六段173號9樓");
assert.strictEqual(road.sections.length, 0, "road 段 is not a 地段");
assert.strictEqual(road.lots.length, 0);

var noSub = q0("松山區民生段地號0010-0000");
assert.strictEqual(noSub.main, "民生");
assert.strictEqual(noSub.sub, null);

var none = Z.parseLand("這張照片太模糊");
assert.strictEqual(none.queries.length, 0);

assert.strictEqual(Z.parcelKeyFromInput("123-4"), "0123-0004");
assert.strictEqual(Z.parcelKeyFromInput("01230004"), "0123-0004");
assert.strictEqual(Z.parcelKeyFromInput("59"), "0059-0000");
assert.strictEqual(Z.parcelKeyFromInput("abc"), null);
assert.strictEqual(Z.subLabel("0"), "無小段");
assert.strictEqual(Z.subLabel("1"), "一小段");
assert.strictEqual(Z.sectionLabel("大安", "1"), "大安段一小段");
assert.strictEqual(Z.sectionLabel("民生", "0"), "民生段");

var index = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/zoning/index.json"), "utf8"));
assert.ok(index.updated);
assert.ok(index.districts["大安區"]["大安"]["1"]);

function lookup(query) {
  var resolved = Z.resolveQuery(index, query);
  assert.strictEqual(resolved.status, "ready", JSON.stringify(resolved));
  var shard = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/zoning", resolved.file), "utf8"));
  var zones = Z.zonesFromShard(shard, resolved.key);
  return { resolved: resolved, zones: zones };
}

var known = lookup({ district: "大安區", main: "大安", sub: "1", lot: { key: "0059-0000" } });
assert.deepStrictEqual(known.zones, ["第三種住宅區"]);

var omitted = lookup({ district: "松山區", main: "民生", sub: null, lot: q0("松山區民生段地號0010-0000").lot });
assert.strictEqual(omitted.resolved.sub, "0");
assert.ok(omitted.zones && omitted.zones.length);

var missing = Z.resolveQuery(index, { district: "大安區", main: "大安", sub: "1", lot: { key: "9999-9999" } });
assert.strictEqual(missing.status, "ready");
var missingShard = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/zoning", missing.file), "utf8"));
assert.strictEqual(Z.zonesFromShard(missingShard, "9999-9999"), null);

var ambiguous = Z.resolveQuery(index, { district: "大安區", main: "大安", sub: null, lot: { key: "0059-0000" } });
assert.strictEqual(ambiguous.status, "needsub");

var parsedKnown = lookup(q0(land));
assert.deepStrictEqual(parsedKnown.zones, ["第三種住宅區"]);

var T = require("../transcript.js");
var buildingDoc = [
  "建物標示部",
  "建號 01234-000",
  "建物門牌 臺北市大安區復興南路一段100號5樓",
  "主建物 80.00平方公尺",
  "所有權部",
  "所有權人 王小明",
  "住址 臺北市信義區市府路1號",
  "統一編號 A123456789",
  "他項權利部",
  "抵押權",
].join("\n");
var clippedB = Z.clipMarkSection(buildingDoc, "building");
assert.ok(clippedB.indexOf("建物門牌") >= 0);
assert.ok(clippedB.indexOf("王小明") < 0, "owner name removed");
assert.ok(clippedB.indexOf("市府路") < 0, "owner address removed");
assert.ok(clippedB.indexOf("抵押") < 0);
assert.strictEqual(Z.classifyTranscript(buildingDoc), "building");
var parsedB = T.parseTranscript(clippedB);
assert.ok(parsedB.address && parsedB.address.indexOf("復興南路") >= 0, parsedB.address);
assert.ok(parsedB.address.indexOf("市府路") < 0);
var rec = Z.buildingRecord(buildingDoc);
assert.strictEqual(rec.building.buildNo, "01234-000");
assert.ok(rec.building.address.indexOf("復興南路") >= 0);

var landDoc = "土地標示部\n臺北市大安區大安段一小段\n地號 0059-0000\n面積 100平方公尺\n權利範圍 10000分之250\n所有權部\n所有權人 王小明\n住址 臺北市中山區中山北路1號\n";
assert.strictEqual(Z.classifyTranscript(landDoc), "land");
assert.ok(Z.clipMarkSection(landDoc, "land").indexOf("王小明") < 0);
var holdings = Z.landRecord(landDoc);
assert.strictEqual(holdings.parcels.length, 1);
assert.strictEqual(holdings.parcels[0].lotKey, "0059-0000");
assert.strictEqual(holdings.parcels[0].areaM2, 100);
assert.ok(holdings.parcels[0].shareValue > 0 && holdings.parcels[0].shareValue < 1);

var lateShare = "土地標示部 地號 0059-0000 面積 100平方公尺 所有權部 權利範圍 10000分之250 住址 臺北市信義區市府路1號 他項權利部 權利範圍 10000分之1";
var late = Z.landRecord(lateShare);
assert.strictEqual(late.parcels[0].shareText, "10000分之250");
assert.ok(Math.abs(late.parcels[0].shareValue - 0.025) < 0.0001);
assert.ok(late.clipped.indexOf("市府路") < 0);
assert.ok(late.clipped.indexOf("10000分之1") < 0);

var huaiSheng = [
  "土地登記第一類謄本（所有權個人全部）",
  "大安區懷生段三小段 0430-0001地號",
  "列印時間：民國115年12月10日",
  "********** 土地標示部 **********",
  "登記日期：民國083年09月26日",
  "面積：******695.00平方公尺",
  "使用分區：（空白）",
  "地上建物建號：共49棟",
  "其他登記事項：分割自：430地號",
  "因分割增加地號：430-4地號",
  "因分割增加地號：430-6地號",
  "********** 土地所有權部 **********",
  "登記日期：民國100年01月01日",
  "權利範圍：10000分之2",
  "住址：臺北市某區某路1號",
  "統一編號：A000000000",
  "********** 他項權利部 **********",
  "權利範圍：10000分之9",
].join("\n");
assert.strictEqual(Z.classifyTranscript(huaiSheng), "land");
assert.strictEqual(Z.classifyTranscript("大安區懷生段三小段0430-0001地號\n面積695平方公尺\n地上建物建號共49棟"), "land");
assert.strictEqual(Z.classifyTranscript("士地登記第一類謄本\n大安區懷生段三小段0430-0001地號\n地上建物建號共49棟"), "land");
assert.strictEqual(Z.classifyTranscript("建物登記第二類謄本\n建物標示部\n建號01234-000\n建物門牌臺北市大安區復興南路一段100號"), "building");
assert.strictEqual(Z.classifyTranscript("地登記第一類謄本\n大安區懷生段三小段0430-0001地號\n地上建物建號共49棟"), "land");
var noisyOcr = "士地登記第一類謄本大安區懷生乙丙三小0430-0o01地號列印時間面積695.00平方公尺地上建物建號共49棟土地所有權部權利範圍110000分之102住址臺北市某路1號他項權利部權利範圍10000分之9";
assert.strictEqual(Z.classifyTranscript(noisyOcr), "land");
var noisyRec = Z.landRecord(noisyOcr);
assert.strictEqual(noisyRec.parcels.length, 1);
assert.strictEqual(noisyRec.parcels[0].district, "大安區");
assert.strictEqual(noisyRec.parcels[0].main, "懷生");
assert.strictEqual(noisyRec.parcels[0].sub, "3");
assert.strictEqual(noisyRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(noisyRec.parcels[0].areaM2, 695);
assert.strictEqual(noisyRec.parcels[0].shareText, "10000分之102");
var masked = "土地標示部大安區懷生段三小段地號0430-0001面積******695.00平方公尺土地所有權部權利範圍*****10000分之102*****歷次取得權利範圍10000分之2244他項權利部權利範圍10000分之9";
var maskedRec = Z.landRecord(masked, index);
assert.strictEqual(maskedRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(maskedRec.parcels[0].areaM2, 695);
assert.strictEqual(maskedRec.parcels[0].shareText, "10000分之102");
var zeroDen = Z.landRecord("土地標示部大安區懷生段三小段地號0430-0001面積695平方公尺所有權部權利範圍0000分之102歷次取得權利範圍1000000分之2244");
assert.strictEqual(zeroDen.parcels[0].shareText, "10000分之102");
var band = "天補歡人懷全披三小0O430-00O0O1地號\n面積******695.00平方公尺\n權利範圍※※※0000分之102";
var bandRec = Z.landRecord(band, index);
assert.strictEqual(bandRec.parcels[0].district, "大安區");
assert.strictEqual(bandRec.parcels[0].main, "懷生");
assert.strictEqual(bandRec.parcels[0].sub, "3");
assert.strictEqual(bandRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(bandRec.parcels[0].areaM2, 695);
assert.strictEqual(bandRec.parcels[0].shareText, "10000分之102");
assert.strictEqual(zeroDen.parcels[0].sub, "3");
assert.strictEqual(maskedRec.parcels[0].main, "懷生");
var noHead = "士地登記第一類謄本大安區懷生乙丙三小0430-0o01地號面積695.00平方公尺地上建物建號共49棟權利範圍110000分之102他項權利部權利範圍10000分之9";
var noHeadRec = Z.landRecord(noHead);
assert.strictEqual(noHeadRec.parcels[0].main, "懷生");
assert.strictEqual(noHeadRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(noHeadRec.parcels[0].shareText, "10000分之102");
assert.ok(noisyRec.clipped.indexOf("某路") < 0);
var hs = Z.landRecord(huaiSheng);
assert.strictEqual(hs.parcels.length, 1);
assert.strictEqual(hs.parcels[0].district, "大安區");
assert.strictEqual(hs.parcels[0].main, "懷生");
assert.strictEqual(hs.parcels[0].sub, "3");
assert.strictEqual(hs.parcels[0].lotKey, "0430-0001");
assert.strictEqual(hs.parcels[0].areaM2, 695);
assert.strictEqual(hs.parcels[0].shareText, "10000分之2");
assert.strictEqual(hs.parcels[0].ping, 0.04);
assert.ok(hs.clipped.indexOf("某路") < 0);
assert.ok(hs.clipped.indexOf("A000000000") < 0);
assert.ok(hs.clipped.indexOf("10000分之9") < 0);
var hsZone = lookup({ district: "大安區", main: "懷生", sub: "3", lot: { key: "0430-0001" } });
assert.ok(hsZone.zones[0].indexOf("第參種商業區") >= 0, hsZone.zones[0]);

var snapped = Z.snapSection("人壞", "3", index);
assert.strictEqual(snapped.district, "大安區");
assert.strictEqual(snapped.main, "懷生");
assert.strictEqual(snapped.sub, "3");
assert.strictEqual(snapped.snapped, true);
var exactSection = Z.snapSection("懷生", "3", index);
assert.strictEqual(exactSection.main, "懷生");
assert.strictEqual(exactSection.snapped, false);
assert.strictEqual(exactSection.district, "大安區");
var ambiguousName = Z.snapSection("仁壞", "3", index);
assert.strictEqual(ambiguousName.uncertain, true);
assert.strictEqual(ambiguousName.matched, false);
var unknownName = Z.snapSection("某某", "3", index);
assert.strictEqual(unknownName.uncertain, true);
assert.strictEqual(unknownName.matched, false);

var zeroChild = [
  "土地登記謄本",
  "大安區懷生段三小段 0430-0000地號",
  "土地標示部",
  "地號0430-0001",
  "面積695㎡",
].join("\n");
var zeroRec = Z.landRecord(zeroChild, index);
assert.strictEqual(zeroRec.parcels.length, 1);
assert.strictEqual(zeroRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(zeroRec.parcels[0].areaM2, 695);
assert.ok(zeroRec.parcels[0].lotWarning.indexOf("0430-0001") >= 0);
assert.ok(!zeroRec.parcels[0].lotUncertain);

var splitChild = [
  "土地登記謄本",
  "大安區懷生段三小段 0430-0001地號",
  "土地標示部",
  "地號0430-0002",
  "面績695.00平方米",
].join("\n");
var splitRec = Z.landRecord(splitChild, index);
assert.strictEqual(splitRec.parcels[0].lotKey, "0430-0001");
assert.strictEqual(splitRec.parcels[0].lotUncertain, true);
assert.strictEqual(splitRec.parcels[0].areaM2, 695);

var garbageSection = [
  "土地登記謄本",
  "人壞段三小段 0430-0002地號",
  "土地標示部",
  "地號0430-0002",
  "面積695",
].join("\n");
var garbageRec = Z.landRecord(garbageSection, index);
assert.strictEqual(garbageRec.parcels[0].district, "大安區");
assert.strictEqual(garbageRec.parcels[0].main, "懷生");
assert.strictEqual(garbageRec.parcels[0].sub, "3");
assert.strictEqual(garbageRec.parcels[0].sectionFrom, "人壞");
assert.strictEqual(garbageRec.parcels[0].areaM2, 695);

var keptApart = Z.mergeHoldings({ parcels: zeroRec.parcels, buildings: [] }, { parcels: garbageRec.parcels });
assert.strictEqual(keptApart.parcels.length, 2);
assert.strictEqual(keptApart.parcels[0].lotKey, "0430-0001");
assert.strictEqual(keptApart.parcels[1].lotKey, "0430-0002");

var separate = Z.mergeHoldings(
  { parcels: [{ district: "大安區", main: "懷生", sub: "3", lotKey: "0430-0001", areaM2: 695 }], buildings: [] },
  { parcels: [{ district: "大安區", main: "懷生", sub: "3", lotKey: "0430-0002", areaM2: 100 }] }
);
assert.strictEqual(separate.parcels.length, 2);
var sameLotDifferentShare = Z.mergeHoldings(
  { parcels: [{ district: "大安區", main: "懷生", sub: "3", lotKey: "0430-0001", areaM2: 695, shareText: "10000分之102", shareValue: 0.0102 }], buildings: [] },
  { parcels: [{ district: "大安區", main: "懷生", sub: "3", lotKey: "0430-0001", areaM2: 695, shareText: "10000分之2", shareValue: 0.0002 }] }
);
assert.strictEqual(sameLotDifferentShare.parcels.length, 2);
var bld = [
  "建物登記第一類謄本",
  "大安區懷生段三小段 02933-000建號",
  "建物標示部",
  "建物門牌忠孝東路三段52號十樓之1",
  "建物坐落地號懷生段三小段0430-0002",
  "層次十層",
  "層次面積95.38平方公尺",
  "附屬建物用途陽臺",
  "面積13.69平方公尺",
  "共有部分懷生段三小段02984-000建號3855.89平方公尺",
  "權利範圍10000分之101",
  "建物所有權部",
  "權利範圍全部",
].join("\n");
assert.strictEqual(Z.classifyTranscript(bld), "building");
var bldRec = Z.buildingRecord(bld);
assert.strictEqual(bldRec.building.buildNo, "02933-000");
assert.ok(bldRec.building.address.indexOf("忠孝東路三段52號") >= 0, bldRec.building.address);
assert.strictEqual(bldRec.building.mainPing, 28.85);
assert.strictEqual(bldRec.building.attachedPing, 4.14);
assert.strictEqual(bldRec.building.commonShareText, "10000分之101");

var bareChild = Z.landRecord("土地標示部\n大安區大安段一小段\n地號0059號\n面積100平方公尺\n");
assert.strictEqual(bareChild.parcels[0].lotKey, "0059-0000");
assert.strictEqual(bareChild.parcels[0].lotUncertain, true);

var once = Z.mergeHoldings({ parcels: [], buildings: [] }, { parcels: holdings.parcels, building: rec.building });
var twice = Z.mergeHoldings(once, { parcels: holdings.parcels, building: rec.building });
assert.strictEqual(twice.parcels.length, 1);
assert.strictEqual(twice.buildings.length, 1);
assert.strictEqual(twice.skippedParcels.length, 1);
assert.strictEqual(twice.skippedBuildings.length, 1);
var pingOnce = Z.sumPing(twice.parcels, "ping").sum;
var pingAdded = Z.sumPing(once.parcels.concat(holdings.parcels), "ping").sum;
assert.ok(pingOnce < pingAdded);

console.log("ok", index.updated, "parcel", known.resolved.label, known.zones[0]);
