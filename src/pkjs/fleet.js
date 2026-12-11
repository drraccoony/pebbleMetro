// Power-user vehicle info: which bus is running a trip, and what model it is.
//
// NexTrip doesn't say which vehicle runs a trip. Metro Transit's GTFS-realtime VehiclePosition
// feed does (https://svc.metrotransit.org/mtgtfs/vehiclepositions.pb), as a fleet number per
// trip, but it's protobuf, not JSON, and it never gives the model. The model comes from FLEET
// below: fleet number ranges and what they are.
//
// Like transit.js, nothing here touches Pebble or network APIs, so the tests can run it in Node.

// Fleet number ranges in the Twin Cities: [first, last, description], sorted. Metro Transit and
// the suburban agencies share one numbering, so one table covers every bus in the feed. Light
// rail isn't here (see RAIL_ROUTES).
//
// Source: Pantograph's Minneapolis vehicle list (https://www.pantographapp.com/minneapolis/vehicles),
// December 2026. Model names are shortened to fit the watch: buses are 40 ft unless the name says
// otherwise, and "New Flyer XD60" is a 60 ft diesel Xcelsior. Keep each description under 28
// bytes (the watch's limit on Aplite). Buses outside these ranges show their number only.
var FLEET = [
  [220, 232, '2014 MCI D4500CT'],               // Metro Transit
  [1200, 1205, '2010 Gillig BRT'],              // Met Council
  [1206, 1230, '2010 Gillig BRT'],              // Metro Transit
  [1240, 1344, '2011 Gillig BRT'],              // Metro Transit
  [1400, 1419, '2012 Gillig BRT'],              // Metro Transit
  [1420, 1443, '2012 Gillig BRT'],              // Metro Transit
  [1444, 1449, '2012 Gillig BRT'],              // Met Council
  [1500, 1574, '2013 Gillig BRT'],              // Metro Transit
  [1600, 1619, '2014 Gillig Low Floor'],        // Metro Transit
  [1620, 1634, '2014 Gillig Low Floor'],        // Met Council
  [1635, 1674, '2014 Gillig Low Floor'],        // Metro Transit
  [1700, 1734, '2015 Gillig Low Floor'],        // Metro Transit
  [1750, 1787, '2016 Gillig Low Floor'],        // Metro Transit
  [1790, 1799, '2017 Gillig Low Floor'],        // Metro Transit
  [1800, 1816, '2019 Gillig Low Floor'],        // Metro Transit
  [1820, 1892, '2025 Gillig Low Floor'],        // Metro Transit
  [2000, 2127, '2026 Gillig Low Floor Plus'],   // Metro Transit
  [3300, 3328, '2010 New Flyer D60LFR'],        // Metro Transit
  [3330, 3340, '2010 New Flyer D60LFR'],        // Metro Transit
  [3350, 3374, '2011 New Flyer D60LFR'],        // Metro Transit
  [3400, 3415, '2015 New Flyer XD60'],          // Metro Transit
  [3420, 3449, '2016 New Flyer XD60'],          // Metro Transit
  [3460, 3466, '2017 New Flyer XD60'],          // Metro Transit
  [3470, 3489, '2023 New Flyer XD60'],          // Metro Transit
  [3810, 3821, '2008 Van Hool A300L'],          // University of Minnesota
  [3822, 3824, '2008 Van Hool AG300'],          // University of Minnesota
  [3825, 3825, '2008 Gillig BRT'],              // University of Minnesota
  [3826, 3826, '2008 Van Hool AG300'],          // University of Minnesota
  [3827, 3827, '2010 Gillig BRT'],              // University of Minnesota
  [3828, 3828, '2012 Gillig BRT'],              // University of Minnesota
  [3841, 3843, '2012 Van Hool A300L'],          // University of Minnesota
  [3848, 3848, '2021 Van Hool AG300'],          // University of Minnesota
  [4050, 4059, '2021 MCI D4500CT'],             // MVTA
  [4111, 4112, '2009 MCI D4500CT'],             // MVTA
  [4127, 4139, '2021 Gillig BRT'],              // MVTA
  [4140, 4150, '2021 Gillig BRT'],              // MVTA
  [4254, 4254, '2012 Nova Bus LFS'],            // Met Council
  [4263, 4263, '2012 MCI D4500CT'],             // MVTA
  [4265, 4266, '2022 Gillig BRT'],              // MVTA
  [4362, 4363, '2013 MCI D4500CT'],             // MVTA
  [4377, 4382, '2013 Gillig BRTPlus'],          // MVTA
  [4383, 4384, '2023 Gillig BRT'],              // MVTA
  [4483, 4485, '2014 MCI D4500CT'],             // MVTA
  [4501, 4522, '2015 Gillig BRT'],              // MVTA
  [4523, 4530, '2015 MCI D4500CT'],             // MVTA
  [4623, 4625, '2026 MCI D45 CRT LE'],          // MVTA
  [4755, 4773, '2017 Gillig BRT'],              // MVTA
  [4774, 4780, '2017 MCI D4500CT'],             // MVTA
  [4828, 4830, '2018 Glaval Titan II LF'],      // MVTA
  [4831, 4843, '2018 MCI D4500CT'],             // MVTA
  [4844, 4856, '2018 Gillig BRT'],              // MVTA
  [4948, 4951, '2019 Gillig BRT'],              // MVTA
  [5121, 5121, '2012 MCI D4500CT'],             // Southwest Transit
  [5190, 5193, '2021 MCI D45 CRT LE'],          // Southwest Transit
  [5235, 5240, '2012 MCI D4500CT'],             // Southwest Transit
  [5374, 5375, '2015 MCI D4500CT'],             // Southwest Transit
  [5427, 5430, '2015 MCI D4500CT'],             // Southwest Transit
  [5452, 5453, '2015 MCI D4500CT'],             // Southwest Transit
  [5460, 5463, '2014 MCI D4500CT'],             // Southwest Transit
  [5473, 5477, '2014 MCI D4500CT'],             // Southwest Transit
  [5479, 5479, '2014 MCI D4500CT'],             // Southwest Transit
  [5501, 5510, '2025 Glaval Bus Universal'],    // Southwest Transit
  [5523, 5524, '2015 Gillig Trolley 29ft'],     // Southwest Transit
  [5705, 5710, '2017 MCI D4500CT'],             // Southwest Transit
  [5831, 5841, '2018 MCI D4500CT'],             // Southwest Transit
  [5842, 5847, '2018 Prevost X3-45'],           // Southwest Transit
  [5902, 5905, '2011 MCI D4500CT'],             // Southwest Transit
  [5915, 5916, '2019 MCI D45 CRT LE'],          // Southwest Transit
  [6000, 6000, '2012 MCI D4500CT'],             // Met Council
  [6046, 6049, '2006 New Flyer D40LF'],         // Met Council
  [6090, 6097, '2009 Gillig Low Floor 29ft'],   // Met Council
  [6098, 6099, '2013 MCI D4500CT'],             // Met Council
  [6100, 6110, '2009 MCI D4500CT'],             // Met Council
  [7200, 7229, '2010 Gillig BRT'],              // Metro Transit
  [7290, 7291, '2012 New Flyer XDE40'],         // Metro Transit
  [7300, 7332, '2012 Gillig BRT'],              // Metro Transit
  [7340, 7344, '2015 Gillig Low Floor'],        // Metro Transit
  [7350, 7369, '2026 Gillig Low Floor Plus'],   // Metro Transit
  [8000, 8011, '2015 Gillig BRTPlus'],          // Metro Transit
  [8012, 8012, '2017 Gillig BRTPlus'],          // Metro Transit
  [8013, 8015, '2019 Gillig BRTPlus'],          // Metro Transit
  [8020, 8025, '2021 Gillig BRTPlus'],          // Metro Transit
  [8100, 8105, '2018 New Flyer XD60'],          // Metro Transit
  [8110, 8117, '2021 New Flyer XD60'],          // Metro Transit
  [8120, 8151, '2021 New Flyer XD60'],          // Metro Transit
  [8160, 8239, '2024 New Flyer XD60'],          // Metro Transit
  [8700, 8707, '2019 New Flyer XE60'],          // Metro Transit
  [60000, 60014, '2009 Gillig BRT'],            // Plymouth Metrolink
  [60018, 60019, '2011 Gillig BRT'],            // Plymouth Metrolink
  [60020, 60022, '2010 MCI D4500CT'],           // Maple Grove Transit
  [60023, 60026, '2011 MCI D4500CT'],           // Maple Grove Transit
  [60027, 60030, '2011 Gillig Low Floor 29ft'], // Met Council
  [60031, 60033, '2013 Gillig BRT'],            // Maple Grove Transit
  [60034, 60035, '2013 MCI D4500CT'],           // Met Council
  [60036, 60039, '2013 Gillig BRT'],            // Metro Transit
  [60040, 60043, '2011 Gillig Low Floor 29ft'], // Met Council
  [60044, 60044, '2013 Gillig BRT'],            // Metro Transit
  [60045, 60046, '2013 Gillig BRT'],            // Plymouth Metrolink
  [60051, 60056, '2018 Gillig BRT'],            // Plymouth Metrolink
  [60060, 60065, '2012 MCI D4500CT'],           // Maple Grove Transit
  [60066, 60068, '2013 New Flyer XD60'],        // Maple Grove Transit
  [60069, 60084, '2014 Gillig Low Floor 29ft'], // Met Council
  [60085, 60088, '2015 New Flyer XD60'],        // Maple Grove Transit
  [60089, 60092, '2015 New Flyer XD60'],        // Maple Grove Transit
  [60093, 60099, '2016 MCI D4500CT'],           // Maple Grove Transit
  [60100, 60100, '2016 Gillig BRT'],            // Plymouth Metrolink
  [60101, 60113, '2016 Gillig Low Floor 29ft'], // Met Council
  [60114, 60119, '2016 Gillig Low Floor'],      // Met Council
  [60120, 60124, '2018 MCI D4500CT'],           // Plymouth Metrolink
  [60125, 60129, '2019 Gillig BRT'],            // Maple Grove Transit
  [60130, 60155, '2022 Gillig Low Floor 29ft'], // Met Council
  [60156, 60158, '2023 Gillig Low Floor 29ft'], // Met Council
  [60200, 60204, '2012 MCI D4500CT'],           // Met Council
  [64283, 64286, '2014 Glaval Universal'],      // Plymouth Metrolink
  [64304, 64310, '2015 Glaval Universe'],       // Met Council
  [64311, 64312, '2016 Elkhart Coach EC-II'],   // Plymouth Metrolink
  [64316, 64340, '2018 Glaval Bus Universal'],  // Met Council
  [64341, 64347, '2018 Glaval Universal'],      // Plymouth Metrolink
  [64360, 64366, '2018 Elkhart Coach EC-II'],   // Met Council
  [64389, 64389, '2019 Elkhart Coach EC-II'],   // Met Council
  [64412, 64415, '2024 Glaval Bus Universal'],  // Met Council
  [64441, 64445, '2025 Glaval Bus Universal'],  // Met Council
];

// The feed's vehicle numbers for light rail are train ids, not car numbers: not worth showing.
var RAIL_ROUTES = { '901': true, '902': true };

// The fleet number in a feed label, or '' when it isn't a real bus. Labels are the number
// ("8141", "0223"), the number behind an operator code ("SW-5506", "SL-60156"), or a placeholder
// for an unassigned trip ("block_1352_schedBasedVehicle").
function fleetNumber(label) {
  var m = /^(?:[A-Z]+-)?(\d+)$/.exec(label || '');
  return m ? m[1] : '';
}

function vehicleModel(label) {
  var number = fleetNumber(label);
  if (!number) {
    return '';
  }
  var n = parseInt(number, 10);
  for (var i = 0; i < FLEET.length; i++) {
    if (n >= FLEET[i][0] && n <= FLEET[i][1]) {
      return FLEET[i][2];
    }
  }
  return '';
}

// --- GTFS-realtime ----------------------------------------------------------
// Just enough protobuf to read FeedMessage.entity[].vehicle.{trip.trip_id, trip.route_id,
// vehicle.id, vehicle.label}. Field numbers are from gtfs-realtime.proto.

function readVarint(b, pos) {
  var result = 0, mul = 1, byte;
  do {
    if (pos.i >= b.length) {
      throw new Error('truncated varint');
    }
    byte = b[pos.i++];
    result += (byte & 0x7f) * mul;  // not bit shifts: varints can exceed 32 bits
    mul *= 128;
  } while (byte & 0x80);
  return result;
}

// Calls fn(fieldNumber, bytes) for each length-delimited field of message b; skips the rest.
function eachField(b, fn) {
  var pos = { i: 0 };
  while (pos.i < b.length) {
    var tag = readVarint(b, pos);
    var wire = tag % 8;
    var field = Math.floor(tag / 8);
    if (wire === 0) {
      readVarint(b, pos);
    } else if (wire === 1) {
      pos.i += 8;
    } else if (wire === 5) {
      pos.i += 4;
    } else if (wire === 2) {
      var len = readVarint(b, pos);
      if (pos.i + len > b.length) {
        throw new Error('truncated field');
      }
      fn(field, b.subarray(pos.i, pos.i + len));
      pos.i += len;
    } else {
      throw new Error('unsupported wire type ' + wire);
    }
  }
}

// Fleet numbers are ASCII.
function ascii(b) {
  var s = '';
  for (var i = 0; i < b.length; i++) {
    s += String.fromCharCode(b[i]);
  }
  return s;
}

// VehiclePosition feed bytes (Uint8Array) -> {tripId: vehicle label}. Throws on a malformed feed.
function parseVehiclePositions(bytes) {
  var byTrip = {};
  eachField(bytes, function (f, entity) {
    if (f !== 2) return;                      // FeedMessage.entity
    eachField(entity, function (f, vp) {
      if (f !== 4) return;                    // FeedEntity.vehicle
      var trip = '', id = '', label = '';
      eachField(vp, function (f, sub) {
        if (f === 1) {                        // VehiclePosition.trip
          eachField(sub, function (f, v) { if (f === 1) trip = ascii(v); });  // trip_id
        } else if (f === 8) {                 // VehiclePosition.vehicle
          eachField(sub, function (f, v) {
            if (f === 1) id = ascii(v);       // id
            if (f === 2) label = ascii(v);    // label: the number painted on the bus
          });
        }
      });
      if (trip && (label || id)) {
        byTrip[trip] = label || id;
      }
    });
  });
  return byTrip;
}

// [number, model] for a NexTrip departure, or null when there's nothing to show.
function departureVehicle(d, byTrip) {
  var number = fleetNumber(byTrip && d && byTrip[String(d.trip_id)]);
  if (!number || RAIL_ROUTES[String(d.route_id)]) {
    return null;
  }
  return [number, vehicleModel(number)];
}

module.exports = {
  FLEET: FLEET,
  vehicleModel: vehicleModel,
  parseVehiclePositions: parseVehiclePositions,
  departureVehicle: departureVehicle
};
