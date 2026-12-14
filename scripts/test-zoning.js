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

var lateShare = "土地標示部 地號 0059-0000 面積 100平方公尺 所有權部 權利範圍 10000分之250 住址 臺北市信義區市府路1號";
var late = Z.landRecord(lateShare);
assert.strictEqual(late.parcels[0].shareValue, null);
assert.ok(late.clipped.indexOf("市府路") < 0);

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
