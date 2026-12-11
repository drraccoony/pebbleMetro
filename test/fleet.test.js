// Tests for src/pkjs/fleet.js (power user vehicle info). Run with `npm test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/pkjs/fleet');
const T = require('../src/pkjs/transit');

// A minimal protobuf writer, enough to build GTFS-realtime test feeds.
const varint = (n) => {
  const out = [];
  while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
  return out;
};
const bytes = (field, payload) => {
  const b = typeof payload === 'string' ? [...Buffer.from(payload)] : payload;
  return [...varint(field * 8 + 2), ...varint(b.length), ...b];
};
const int = (field, n) => [...varint(field * 8), ...varint(n)];
const float = (field) => [...varint(field * 8 + 5), 0, 0, 0x34, 0x42];

// A FeedEntity carrying a VehiclePosition, shaped like Metro Transit's.
function entity(tripId, routeId, vehicle) {
  const trip = [...bytes(1, tripId), ...bytes(3, '20261211'), ...bytes(5, routeId), ...int(6, 1)];
  const vp = [...bytes(1, trip), ...bytes(2, [...float(1), ...float(2)]), ...int(3, 45), ...int(5, 1797027195)];
  if (vehicle) {
    const desc = [...bytes(1, vehicle.id || ''), ...(vehicle.label !== undefined ? bytes(2, vehicle.label) : [])];
    vp.push(...bytes(8, desc));
  }
  return bytes(2, [...bytes(1, 'e' + tripId), ...bytes(4, vp)]);
}
function feed(...entities) {
  const header = [...bytes(1, '2.0'), ...int(2, 0), ...int(3, 1797027212)];
  return new Uint8Array([...bytes(1, header), ...entities.flat()]);
}

test('parseVehiclePositions', async (t) => {
  await t.test('maps trips to the fleet number on the bus', () => {
    const byTrip = F.parseVehiclePositions(feed(
      entity('857810', '904', { id: '8141', label: '8141' }),
      entity('860308', '21', { id: '1545', label: '1545' })
    ));
    assert.deepEqual(byTrip, { 857810: '8141', 860308: '1545' });
  });

  await t.test('falls back to the vehicle id when there is no label', () => {
    assert.deepEqual(F.parseVehiclePositions(feed(entity('1', '901', { id: '31246' }))), { 1: '31246' });
  });

  await t.test('skips entities with no vehicle', () => {
    assert.deepEqual(F.parseVehiclePositions(feed(entity('1', '21', null))), {});
  });

  await t.test('handles an empty feed and throws on a truncated one', () => {
    assert.deepEqual(F.parseVehiclePositions(new Uint8Array(0)), {});
    const whole = feed(entity('857810', '904', { id: '8141', label: '8141' }));
    assert.throws(() => F.parseVehiclePositions(whole.subarray(0, whole.length - 3)));
  });
});

test('vehicleModel', async (t) => {
  await t.test('looks up fleet number ranges, ends included', () => {
    assert.equal(F.vehicleModel('8141'), '2021 New Flyer XD60');
    assert.equal(F.vehicleModel('1750'), '2016 Gillig Low Floor');
    assert.equal(F.vehicleModel('1787'), '2016 Gillig Low Floor');
  });

  await t.test('covers the suburban agencies and zero-padded numbers', () => {
    assert.equal(F.vehicleModel('60100'), '2016 Gillig BRT');  // Plymouth Metrolink
    assert.equal(F.vehicleModel('5842'), '2018 Prevost X3-45');  // SouthWest Transit
    assert.equal(F.vehicleModel('0223'), '2014 MCI D4500CT');
  });

  await t.test('reads the number behind an operator code', () => {
    assert.equal(F.vehicleModel('SW-5506'), '2025 Glaval Bus Universal');
    assert.equal(F.vehicleModel('SL-60156'), '2023 Gillig Low Floor 29ft');
  });

  await t.test('is empty for unknown numbers and other agencies', () => {
    assert.equal(F.vehicleModel('1788'), '');
    assert.equal(F.vehicleModel('FS-99999'), '');
    assert.equal(F.vehicleModel('block_1352_schedBasedVehicle'), '');
    assert.equal(F.vehicleModel(''), '');
  });

  await t.test('ranges are ordered, do not overlap and fit on the watch', () => {
    F.FLEET.forEach(([first, last, desc], i) => {
      assert.ok(first <= last, desc);
      if (i > 0) assert.ok(first > F.FLEET[i - 1][1], 'overlap at ' + first);
      assert.ok(Buffer.byteLength(desc) < 28, 'too long for Aplite: ' + desc);
    });
  });
});

test('departureRecords with vehicles', async (t) => {
  const departures = [
    { actual: true, trip_id: '857810', departure_text: '5 Min', departure_time: 1797027500,
      route_id: '904', route_short_name: 'Orange', direction_text: 'SB', description: 'Burnsville' },
    { actual: true, trip_id: '855763', departure_text: '7 Min', departure_time: 1797027620,
      route_id: '901', route_short_name: 'Blue', direction_text: 'SB', description: 'Mall of America' },
    { actual: false, trip_id: '999', departure_text: '1:05', departure_time: 1797030300,
      route_id: '21', route_short_name: '21', direction_text: 'EB', description: 'St Paul' }
  ];
  const byTrip = { 857810: '8141', 855763: '31246', 999: '1999' };

  await t.test('adds fleet number and model', () => {
    const rec = T.departureRecords(departures, '', byTrip)[0];
    assert.deepEqual(rec.slice(6), ['8141', '2021 New Flyer XD60']);
  });

  await t.test('sends a number without a model when the range is unknown', () => {
    assert.deepEqual(T.departureRecords(departures, '', byTrip)[2].slice(6), ['1999', '']);
  });

  await t.test('shows a prefixed bus by its number', () => {
    const rec = T.departureRecords(departures, '', { 999: 'SW-5506' })[2];
    assert.deepEqual(rec.slice(6), ['5506', '2025 Glaval Bus Universal']);
  });

  await t.test('leaves out placeholder vehicles', () => {
    assert.equal(T.departureRecords(departures, '', { 999: 'block_1352_schedBasedVehicle' })[2].length, 6);
  });

  await t.test('leaves out light rail train ids and unknown trips', () => {
    assert.equal(T.departureRecords(departures, '', byTrip)[1].length, 6);
    assert.equal(T.departureRecords(departures, '', {})[0].length, 6);
  });

  await t.test('is unchanged without vehicles', () => {
    assert.ok(T.departureRecords(departures).every((r) => r.length === 6));
  });

  await t.test('a full list of departures with vehicles fits the watch inbox', () => {
    const many = Array.from({ length: 16 }, (_, i) => Object.assign({}, departures[0], { trip_id: String(i) }));
    const all = Object.fromEntries(many.map((d) => [d.trip_id, '8141']));
    const payload = T.buildPayload(T.departureRecords(many, '', all));
    assert.equal(payload.split('\n').length, 16);
    const aplite = T.buildPayload(T.departureRecords(many, '', all), T.APLITE_LIMITS);
    assert.equal(aplite.split('\n').length, T.APLITE_LIMITS.maxItems);
  });
});
