// PebbleKit JS: runs inside the Pebble phone app.
// Answers the watch's requests (nearby stops, favorites, stops on a route, departures) and the
// settings page. The data handling lives in transit.js; this file is the phone-side glue:
// messaging, location, storage and network.

var T = require('./transit');
var F = require('./fleet');

var NEXTRIP_URL = 'https://svc.metrotransit.org/nextrip/';
var VEHICLES_URL = 'https://svc.metrotransit.org/mtgtfs/vehiclepositions.pb';
var VEHICLES_MAX_AGE_MS = 20000;  // the feed updates every 5 s; departures refresh every 30 s
var VEHICLES_TIMEOUT_MS = 8000;   // past this, departures go out without vehicles
var RADIUS_CHOICES_MI = [1, 2, 5, 10];  // offered on the settings page
var DEFAULT_RADIUS_MI = 10;
var FAVORITES_KEY = 'favorites';
var SETTINGS_KEY = 'settings';
var APP_VERSION = '0.1.5';

// Must match src/c/main.c
var REQ_NEARBY = 1;
var REQ_DEPARTURES = 2;
var REQ_FAV_STOPS = 3;
var REQ_FAV_ROUTES = 4;
var REQ_ROUTE_STOPS = 5;
var TYPE_ITEMS = 1;
var TYPE_ERROR = 2;
var TYPE_READY = 3;

// --- Settings and favorites ---------------------------------------------------

// powerUser: show each bus's fleet number and model on the watch.
function loadSettings() {
  var settings = { radius: DEFAULT_RADIUS_MI, powerUser: false };
  try {
    var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (saved && RADIUS_CHOICES_MI.indexOf(saved.radius) >= 0) {
      settings.radius = saved.radius;
    }
    if (saved && typeof saved.powerUser === 'boolean') {
      settings.powerUser = saved.powerUser;
    }
  } catch (e) { /* defaults */ }
  return settings;
}

function saveSettings(input) {
  var settings = loadSettings();
  var radius = Number(input && input.radius);
  if (RADIUS_CHOICES_MI.indexOf(radius) >= 0) {
    settings.radius = radius;
  }
  if (input && typeof input.powerUser === 'boolean') {
    settings.powerUser = input.powerUser;
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

function radiusMiles() {
  return loadSettings().radius;
}

function loadFavorites() {
  try {
    var f = JSON.parse(localStorage.getItem(FAVORITES_KEY));
    if (f && f.stops && f.routes) {
      return f;
    }
  } catch (e) { /* fall through */ }
  return { stops: [], routes: [] };
}

function saveFavorites(f) {
  var clean = T.cleanFavorites(f);
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(clean));
  return clean;
}

// Calls back with {lat, lon} or null; never fails hard so favorites still work without GPS.
function getLocation(callback, required) {
  navigator.geolocation.getCurrentPosition(function (pos) {
    console.log('Location: ' + pos.coords.latitude + ', ' + pos.coords.longitude +
                ' (accuracy ' + pos.coords.accuracy + ' m)');
    callback({ lat: pos.coords.latitude, lon: pos.coords.longitude });
  }, function (err) {
    console.log('Location error ' + err.code + ': ' + err.message);
    callback(null, err);
  }, { enableHighAccuracy: !!required, timeout: required ? 15000 : 8000, maximumAge: 60000 });
}

// --- Watch messaging --------------------------------------------------------

function send(msg) {
  Pebble.sendAppMessage(msg, null, function (e) {
    console.log('sendAppMessage failed: ' + JSON.stringify(e));
  });
}

// The original Pebble gets shorter lists (see APLITE_LIMITS in transit.js).
function watchLimits() {
  var info = Pebble.getActiveWatchInfo ? Pebble.getActiveWatchInfo() : null;
  return info && info.platform === 'aplite' ? T.APLITE_LIMITS : null;
}

function sendItems(seq, records) {
  send({ Type: TYPE_ITEMS, Seq: seq, Payload: T.buildPayload(records, watchLimits()) });
}

function sendError(seq, text) {
  send({ Type: TYPE_ERROR, Seq: seq, Payload: text });
}

// --- Watch requests ---------------------------------------------------------

function handleNearby(seq) {
  getLocation(function (here, err) {
    if (!here) {
      sendError(seq, 'Location unavailable (' + (err ? err.code : '?') + ')');
      return;
    }
    var near = T.nearbyStops(here.lat, here.lon, radiusMiles());
    if (near.length === 0) {
      sendError(seq, 'No stops within ' + radiusMiles() + ' mi');
      return;
    }
    sendItems(seq, near.map(function (n) { return T.stopRecord(n.stop, here); }));
  }, true);
}

function handleFavStops(seq) {
  var stopById = T.load().stopById;
  var favs = loadFavorites().stops.filter(function (id) { return stopById[id]; });
  if (favs.length === 0) {
    sendError(seq, 'No favorite stops yet. Add some in this app\'s settings on your phone.');
    return;
  }
  getLocation(function (here) {
    sendItems(seq, favs.map(function (id) { return T.stopRecord(stopById[id], here); }));
  }, false);
}

function handleFavRoutes(seq) {
  var routeById = T.load().routeById;
  var favs = loadFavorites().routes.filter(function (id) { return routeById[id]; });
  if (favs.length === 0) {
    sendError(seq, 'No favorite routes yet. Add some in this app\'s settings on your phone.');
    return;
  }
  getLocation(function (here) {
    sendItems(seq, favs.map(function (id) {
      var r = routeById[id];
      var sub = r.desc;
      if (here) {
        var near = T.nearbyStops(here.lat, here.lon, radiusMiles(), id, 1)[0];
        sub = near ? 'Nearest stop ' + T.formatMiles(near.miles) + ' ' + near.dir : 'No stops nearby';
      }
      return [r.id, r.label, sub, '', T.routeBadge(r), T.routeColor(r)];
    }));
  }, false);
}

function handleRouteStops(seq, routeId) {
  var route = T.load().routeById[routeId];
  if (!route) {
    sendError(seq, 'Unknown route ' + routeId);
    return;
  }
  getLocation(function (here, err) {
    if (!here) {
      sendError(seq, 'Location unavailable (' + (err ? err.code : '?') + ')');
      return;
    }
    var near = T.nearbyStops(here.lat, here.lon, radiusMiles(), routeId);
    if (near.length === 0) {
      sendError(seq, 'No ' + route.label + ' stops within ' + radiusMiles() + ' mi');
      return;
    }
    sendItems(seq, near.map(function (n) {
      return [n.stop.id, n.stop.name, T.directionText(n.stop, routeId), T.formatMiles(n.miles) + ' ' + n.dir];
    }));
  }, true);
}

// --- Vehicles (power user) -----------------------------------------------------

var vehicleCache = { at: 0, byTrip: null };
var vehicleWaiters = null;  // callbacks waiting on a fetch in progress

// Calls back with {tripId: fleet number}, or null if the feed can't be had right now. Shared by
// every departures screen for VEHICLES_MAX_AGE_MS: the feed is ~85 KB.
function getVehicles(callback) {
  if (vehicleCache.byTrip && Date.now() - vehicleCache.at < VEHICLES_MAX_AGE_MS) {
    callback(vehicleCache.byTrip);
    return;
  }
  if (vehicleWaiters) {
    vehicleWaiters.push(callback);
    return;
  }
  vehicleWaiters = [callback];
  var done = function (byTrip) {
    if (byTrip) {
      vehicleCache = { at: Date.now(), byTrip: byTrip };
    }
    var waiters = vehicleWaiters;
    vehicleWaiters = null;
    waiters.forEach(function (cb) { cb(byTrip); });
  };
  var xhr = new XMLHttpRequest();
  xhr.open('GET', VEHICLES_URL, true);
  xhr.responseType = 'arraybuffer';
  xhr.timeout = VEHICLES_TIMEOUT_MS;
  xhr.onload = function () {
    if (xhr.status !== 200 || !xhr.response || !xhr.response.byteLength) {
      console.log('Vehicle feed: status ' + xhr.status + ', no binary response');
      done(null);
      return;
    }
    try {
      done(F.parseVehiclePositions(new Uint8Array(xhr.response)));
    } catch (e) {
      console.log('Vehicle feed: ' + e.message);
      done(null);
    }
  };
  xhr.onerror = xhr.ontimeout = function () {
    done(null);
  };
  xhr.send();
}

// --- Departures ---------------------------------------------------------------

function handleDepartures(seq, stopId, routeId) {
  // In power user mode, fetch the vehicle feed alongside NexTrip and send once both are in.
  // Departures still go out if the feed fails, just without vehicles.
  var pending = loadSettings().powerUser ? 2 : 1;
  var byTrip = null;
  var departures = null;
  var failed = false;
  var fail = function (text) {
    failed = true;
    sendError(seq, text);
  };
  var finish = function () {
    if (--pending > 0 || failed) {
      return;
    }
    var records = T.departureRecords(departures, routeId, byTrip);
    if (records.length === 0) {
      var route = routeId && T.load().routeById[routeId];
      sendError(seq, 'No upcoming ' + (route ? route.label + ' ' : '') + 'departures');
      return;
    }
    sendItems(seq, records);
  };
  if (pending === 2) {
    getVehicles(function (v) {
      byTrip = v;
      finish();
    });
  }

  var xhr = new XMLHttpRequest();
  xhr.open('GET', NEXTRIP_URL + stopId, true);
  xhr.timeout = 15000;
  xhr.onload = function () {
    if (xhr.status !== 200) {
      fail('NexTrip error ' + xhr.status);
      return;
    }
    var data;
    try {
      data = JSON.parse(xhr.responseText);
    } catch (e) {
      fail('Bad response from NexTrip');
      return;
    }
    departures = data.departures;
    finish();
  };
  xhr.onerror = xhr.ontimeout = function () {
    fail('No connection');
  };
  xhr.send();
}

Pebble.addEventListener('ready', function () {
  console.log('MN Metro Bus JS ready');
  // Lets the watch retry a request it sent before this script was running.
  send({ Type: TYPE_READY });
});

Pebble.addEventListener('appmessage', function (e) {
  var p = e.payload;
  var seq = p.Seq || 0;
  switch (p.Request) {
    case REQ_NEARBY: handleNearby(seq); break;
    case REQ_FAV_STOPS: handleFavStops(seq); break;
    case REQ_FAV_ROUTES: handleFavRoutes(seq); break;
    case REQ_ROUTE_STOPS: handleRouteStops(seq, String(p.Route || '')); break;
    case REQ_DEPARTURES: handleDepartures(seq, p.StopId, p.Route ? String(p.Route) : ''); break;
  }
});

// --- Settings page (config/index.html) --------------------------------------

Pebble.addEventListener('configmessage', function (e) {
  var msg = e.data || {};
  var d = T.load();
  switch (msg.cmd) {
    case 'get':
      var favs = loadFavorites();
      e.respond({
        favorites: favs,
        settings: loadSettings(),
        radiusChoices: RADIUS_CHOICES_MI,
        version: APP_VERSION,
        feed: d.feed,
        routes: d.routes,
        favoriteStops: favs.stops.filter(function (id) { return d.stopById[id]; })
          .map(function (id) { return T.stopInfo(d.stopById[id]); })
      });
      break;
    case 'search':
      e.respond({ results: T.searchStops(msg.query) });
      break;
    case 'nearby':
      getLocation(function (here, err) {
        if (!here) {
          e.respond({ error: 'Location unavailable (' + (err ? err.code : '?') + ')' });
          return;
        }
        e.respond({
          results: T.nearbyStops(here.lat, here.lon, radiusMiles(), null, 15).map(function (n) {
            return T.stopInfo(n.stop, here);
          })
        });
      }, true);
      break;
    case 'save':
      e.respond({ favorites: saveFavorites(msg.favorites || {}) });
      break;
    case 'saveSettings':
      e.respond({ settings: saveSettings(msg.settings) });
      break;
    default:
      e.respond({ error: 'unknown command' });
  }
});
