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
assert.deepEqual(direct(sample(1000, 0, 1)), { heading: null, duration: 0 });
assert.equal(direct(sample(2000, 4, 4, 92)).heading, 92);
assert.deepEqual(direct(sample(3000, 24, 20, 90)), { heading: 90, duration: 950 });
assert.equal(direct(sample(4000, 28, 4, 90)).heading, 90);
assert.equal(direct(sample(5000, 28, 0)).heading, null, 'stillastående ger ingen ny färdriktning');
assert.equal(direct(sample(4990, 28, 0)), null, 'en äldre fix flyttar inte pilen bakåt');
assert.deepEqual(direct(sample(16000, 28, 0)), { heading: null, duration: 0 });

const fallback = Engine.trackGps();
assert.equal(fallback(sample(1000, 0)).heading, null);
assert.equal(fallback(sample(2000, 20)).heading, null, 'reservmätningen använder mer än ett kort intervall');
assert.deepEqual(fallback(sample(3000, 40)), { heading: 90, duration: 950 });
assert.equal(fallback(sample(4000, 60, null, null, 65)).heading, null, 'osäkert GPS-underlag ger ingen beräknad riktning');
assert.equal(fallback(sample(5000, 600)).duration, 0, 'ett stort positionssprång animeras inte');

const stationary = Engine.trackGps();
stationary(sample(1000, 0));
assert.equal(stationary(sample(3000, 6)).heading, null, 'små rörelser inom GPS-osäkerheten ger ingen riktning');
console.log('OK · färdriktning från GPS och positioner, stopp och tidsstyrd interpolation');
