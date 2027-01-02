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

const sample = (t, E, speed = null, heading = null, accuracy = 4) => ({ t, E, N: 0, speed, heading, accuracy });
const direct = Engine.trackGps();
assert.deepEqual(direct(sample(1000, 0, 1)), { speed: 1, heading: null, driving: false, duration: 0 });
assert.equal(direct(sample(2000, 4, 4, 92)).driving, false, 'gång och löpning tänder inte hastigheten');
assert.deepEqual(direct(sample(3000, 24, 20, 90)), { speed: 20, heading: 90, driving: true, duration: 950 });
assert.equal(direct(sample(4000, 28, 4, 90)).driving, true, 'hastigheten visas vid inbromsning');
assert.equal(direct(sample(5000, 28, 0)).speed, 0, 'ett tillfälligt stopp kan visas som noll');
assert.equal(direct(sample(4990, 28, 0)), null, 'en äldre fix flyttar inte pilen bakåt');
assert.deepEqual(direct(sample(16000, 28, 0)), { speed: 0, heading: null, driving: false, duration: 0 });

const fallback = Engine.trackGps();
assert.equal(fallback(sample(1000, 0)).driving, false);
assert.equal(fallback(sample(2000, 20)).speed, null, 'reservmätningen använder mer än ett kort intervall');
assert.deepEqual(fallback(sample(3000, 40)), { speed: 20, heading: 90, driving: true, duration: 950 });
assert.equal(fallback(sample(4000, 60, null, null, 65)).speed, null, 'osäkert GPS-underlag ger ingen beräknad hastighet');
assert.equal(fallback(sample(5000, 600)).duration, 0, 'ett stort positionssprång animeras inte');

const stationary = Engine.trackGps();
stationary(sample(1000, 0));
assert.equal(stationary(sample(3000, 6)).speed, null, 'små rörelser inom GPS-osäkerheten ger ingen hastighet');
console.log('OK · fart från GPS och positioner, gång, körning, stopp och tidsstyrd interpolation');
