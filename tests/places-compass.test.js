'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadNetHarness } = require('./helpers/net');

describe('Net.call places shortcuts (Compass)', () => {
  it('places search returns nearest-first normalized hits', async () => {
    const { win, calls, waitConnections, setResponse } = loadNetHarness({
      secrets: { maps: 'AIza-maps-test' },
    });
    await waitConnections();
    setResponse({
      status: 200,
      data: {
        places: [
          {
            displayName: { text: 'Far Cafe' },
            formattedAddress: '999 Far St',
            location: { latitude: 41.9, longitude: -88.1 },
          },
          {
            displayName: { text: 'Near Cafe' },
            formattedAddress: '1 Near St',
            location: { latitude: 41.791, longitude: -88.011 },
          },
        ],
      },
    });

    const hits = await win.Net.call('places', 'search', {
      query: 'cafe',
      lat: 41.79,
      lon: -88.01,
    });

    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /places:searchText/);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].data.textQuery, 'cafe');
    assert.equal(calls[0].data.locationBias.circle.center.latitude, 41.79);
    assert.equal(hits.length, 2);
    assert.equal(hits[0].name, 'Near Cafe');
    assert.equal(hits[0].address, '1 Near St');
    assert.equal(hits[0].lat, 41.791);
    assert.equal(hits[0].lon, -88.011);
    assert.equal(hits[1].name, 'Far Cafe');
  });

  it('places geocode returns lat/lon/address', async () => {
    const { win, calls, waitConnections, setResponse } = loadNetHarness({
      secrets: { maps: 'AIza-maps-test' },
    });
    await waitConnections();
    setResponse({
      status: 200,
      data: {
        results: [{
          formatted_address: '6400 College Rd, Lisle, IL',
          geometry: { location: { lat: 41.72, lng: -88.08 } },
        }],
      },
    });

    const spot = await win.Net.call('places', 'geocode', {
      address: '6400 College Rd, Lisle IL',
    });

    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /maps\.googleapis\.com\/maps\/api\/geocode\/json/);
    assert.match(calls[0].url, /address=/);
    assert.equal(spot.lat, 41.72);
    assert.equal(spot.lon, -88.08);
    assert.match(spot.address, /Lisle/);
  });

  it('raw places:searchText still works', async () => {
    const { win, calls, waitConnections, setResponse } = loadNetHarness({
      secrets: { maps: 'AIza-maps-test' },
    });
    await waitConnections();
    setResponse({ status: 200, data: { places: [] } });
    await win.Net.call('places', '/places:searchText', {
      method: 'POST',
      body: { textQuery: 'library' },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].data.textQuery, 'library');
  });
});
