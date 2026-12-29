'use strict';
const assert = require('node:assert/strict');
global.window = global;
require('../roads.js');
require('../engine.js');
Engine.load(ROADS);

const road = Engine.findRoad('62');
const station = Engine.pointAt(road, 11624, 'med');
const heading = station.bearing * Math.PI / 180;
const offset = d => [station.E + d * Math.cos(heading), station.N - d * Math.sin(heading)];
const accuracy = 2;

assert.equal(Engine.locateGps(...offset(4), { accuracy }).hit.med, 11624);
for (const distance of [62, 91]) {
  const position = offset(distance);
  assert.equal(Engine.locateGps(...position, { accuracy, prevName: road.name }).hit, null);
  const nearest = Engine.nearestAny(...position);
  assert.equal(nearest.name, road.name);
  assert.equal(Math.round(nearest.d), distance);
  assert.equal(Engine.locate(...position, { maxD: 100 }).hit.name, road.name);
}
assert.equal(Engine.locateGps(...offset(18), { accuracy }).hit, null);
const withWidth = Engine.locateGps(...offset(18), { accuracy, widthAt(name, med) {
  assert.equal(name, road.name);
  assert.equal(med, 11624);
  return 18;
} });
assert.equal(withWidth.hit.name, road.name);
assert.equal(Engine.locateGps(...offset(4), { accuracy: 80 }).poorAccuracy, true);
assert.equal(Engine.locateGps(...offset(4)).hit, null);
console.log('OK · GPS vid väg 62, båda sidolägena, känd vägbredd, osäker GPS och manuellt kartval');
