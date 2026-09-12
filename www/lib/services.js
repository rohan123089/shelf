/* ============================================================
   services.js — every API the app knows how to call.
   Classic script. Exposes window.SERVICES.

   ADD AN API: add one entry here. The Keys screen picks it up
   on its own, and any app can immediately call:

       await Net.call('openai', '/chat/completions', { body: {...} });

   Nothing else registers anything. This is the only file.
   ============================================================ */

/* Optional. secrets.js is gitignored and may not exist.
   See the warning at the bottom of this file before using it. */
const _S = window.SECRETS || {};

window.SERVICES = {

  anthropic: {
    label: 'Claude',
    base: 'https://api.anthropic.com/v1',
    auth: { in: 'header', name: 'x-api-key' },
    headers: { 'anthropic-version': '2023-06-01' },
    advanced: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    // A quick request used by the "Test" button on the Keys screen.
    test: { path: '/models', method: 'GET' },
    help: 'Console API key — not the same as signing into claude.ai with Google.',
    hint: 'sk-ant-...',
  },

  openai: {
    label: 'OpenAI',
    base: 'https://api.openai.com/v1',
    auth: { in: 'header', name: 'Authorization', prefix: 'Bearer ' },
    advanced: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    test: { path: '/models', method: 'GET' },
    help: 'API key from platform.openai.com — not a ChatGPT login.',
    hint: 'sk-...',
  },

  gemini: {
    label: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    auth: { in: 'query', name: 'key' },
    advanced: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    test: { path: '/models', method: 'GET' },
    help: 'Your own AI Studio key. Sign in with Google for Gmail does not unlock Gemini.',
    hint: 'AIza...',
  },

  /*
     Trader Joe's storefront GraphQL — no developer key. Used by meal tools for
     live shelf prices. Unofficial; may change. Prefer receipt scan when it fails.
  */
  traderjoes: {
    label: "Trader Joe's",
    base: 'https://www.traderjoes.com',
    auth: { in: 'none' },
    headers: {
      Accept: '*/*',
      Origin: 'https://www.traderjoes.com',
      Referer: 'https://www.traderjoes.com/home',
    },
    test: {
      path: '/api/graphql',
      method: 'POST',
      body: {
        operationName: 'SearchProducts',
        variables: {
          storeCode: '546',
          published: '1',
          search: 'eggs',
          currentPage: 1,
          pageSize: 1,
        },
        query:
          'query SearchProducts($search:String,$pageSize:Int,$currentPage:Int,$storeCode:String,$published:String){' +
          'products(search:$search pageSize:$pageSize currentPage:$currentPage ' +
          'filter:{store_code:{eq:$storeCode} published:{eq:$published}}){ items{ sku item_title retail_price } }}',
      },
    },
    help: 'No key. Live product search on traderjoes.com — may break if their site changes.',
  },

  /* YouTube oEmbed — title/author for shared cooking links. No key. */
  youtube: {
    label: 'YouTube',
    base: 'https://www.youtube.com',
    auth: { in: 'none' },
    test: {
      path: '/oembed',
      method: 'GET',
      params: {
        url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        format: 'json',
      },
    },
    help: 'No key. oEmbed returns title and author for a video URL. There is no official transcript endpoint.',
  },

  /*
     National Weather Service — free, no key. Needs a User-Agent (Net sends a
     Shelf default on every request). Typical flow: /points/{lat},{lon} then
     follow properties.forecast / forecastHourly.
  */
  weather: {
    label: 'NWS Weather',
    base: 'https://api.weather.gov',
    auth: { in: 'none' },
    headers: { Accept: 'application/geo+json' },
    test: {
      path: '/points/41.7900,-88.0100',
      method: 'GET',
    },
    help: 'No key. Round lat/lon to four decimals. Net.call("weather", "/points/…") then follow the forecast URL path on the same service.',
  },

  /*
     Instagram oEmbed via Meta Graph. Needs a user access token (Connect → Advanced).
     Tools often probe /oembed — Net rewrites that to /instagram_oembed.
  */
  instagram: {
    label: 'Instagram',
    base: 'https://graph.facebook.com/v21.0',
    auth: { in: 'query', name: 'access_token' },
    advanced: true,
    keyUrl: 'https://developers.facebook.com/tools/explorer/',
    test: {
      path: '/instagram_oembed',
      method: 'GET',
      params: { url: 'https://www.instagram.com/p/CXXXXXXXXXX/' },
    },
    help: 'Meta Graph token for Instagram oEmbed (caption/title). Paste under Connect → Advanced. Share caption text still works without this.',
    hint: 'Meta access token',
  },

  pubmed: {
    label: 'PubMed',
    base: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
    auth: { in: 'query', name: 'api_key', optional: true },  // works without a key, just slower
    test: { path: '/einfo.fcgi', method: 'GET', params: { retmode: 'json' } },
    help: 'ncbi.nlm.nih.gov/account → API Key Management',
    hint: 'Optional — raises your rate limit',
  },

  crossref: {
    label: 'Crossref',
    base: 'https://api.crossref.org',
    auth: { in: 'none' },
    test: { path: '/works', method: 'GET', params: { rows: 1 } },
    help: 'No key needed',
  },

  /* ---------------------------------------------------------
     Free. No key at all. These work the moment the app installs.
     --------------------------------------------------------- */

  openalex: {
    label: 'OpenAlex',
    base: 'https://api.openalex.org',
    auth: { in: 'none' },
    test: { path: '/works', method: 'GET', params: { per_page: 1 } },
    help: 'No key. Metadata for nearly every paper there is.',
  },

  unpaywall: {
    label: 'Unpaywall',
    base: 'https://api.unpaywall.org/v2',
    auth: { in: 'query', name: 'email' },   // your email IS the key here
    test: { path: '/10.1038/nature12373', method: 'GET' },
    help: 'No key — put your email address in instead.',
    hint: 'you@midwestern.edu',
  },

  europepmc: {
    label: 'Europe PMC',
    base: 'https://www.ebi.ac.uk/europepmc/webservices/rest',
    auth: { in: 'none' },
    test: { path: '/search', method: 'GET', params: { query: 'ayahuasca', format: 'json' } },
    help: 'No key. Full text where it exists.',
  },

  semanticscholar: {
    label: 'Semantic Scholar',
    base: 'https://api.semanticscholar.org/graph/v1',
    auth: { in: 'header', name: 'x-api-key', optional: true },
    test: { path: '/paper/search', method: 'GET', params: { query: 'ayahuasca', limit: 1 } },
    help: 'Works without a key. A key raises the rate limit.',
  },

  trials: {
    label: 'ClinicalTrials.gov',
    base: 'https://clinicaltrials.gov/api/v2',
    auth: { in: 'none' },
    test: { path: '/studies', method: 'GET', params: { pageSize: 1 } },
    help: 'No key.',
  },

  rxnorm: {
    label: 'RxNorm',
    base: 'https://rxnav.nlm.nih.gov/REST',
    auth: { in: 'none' },
    test: { path: '/rxcui.json', method: 'GET', params: { name: 'ibuprofen' } },
    help: 'No key. Drug names, ingredients, interactions.',
  },

  openfda: {
    label: 'openFDA',
    base: 'https://api.fda.gov',
    auth: { in: 'query', name: 'api_key', optional: true },
    test: { path: '/drug/label.json', method: 'GET', params: { limit: 1 } },
    help: 'Works without a key. A key raises the rate limit.',
  },

  npi: {
    label: 'NPI Registry',
    base: 'https://npiregistry.cms.hhs.gov/api',
    auth: { in: 'none' },
    params: { version: '2.1' },
    // state alone is rejected — pair with city, or look up a known NPI number.
    test: { path: '/', method: 'GET', params: { number: '1679578062' } },
    help: 'No key. Look up any US provider.',
  },

  /* ---------------------------------------------------------
     Google, the paid kind.

     Before using any of these: Phone.directions() and
     Phone.showOnMap() open the map app directly — free, no key,
     no billing. Reach for these only when you need the DATA
     (coordinates, travel times) rather than a map on screen.

     These are the one place builtinKey is genuinely safe — but
     ONLY once the key is locked to this app. In Google Cloud
     Console: Credentials -> your key -> Application restrictions
     -> Android apps -> add package name com.rohan.shelf plus your
     signing certificate's SHA-1. A key restricted that way is
     worthless to anyone who pulls it out of the app file.

     Do that BEFORE you send the app to anyone. Unrestricted, it
     bills you for every request a stranger makes with it.
     --------------------------------------------------------- */

  geocoding: {
    label: 'Google Geocoding',
    base: 'https://maps.googleapis.com/maps/api/geocode',
    auth: { in: 'query', name: 'key' },
    builtinKey: _S.maps,
    test: { path: '/json', method: 'GET', params: { address: 'Downers Grove IL' } },
    help: 'Address to coordinates. Restrict the key to this app first.',
    hint: 'AIza...',
  },

  places: {
    label: 'Google Places',
    base: 'https://places.googleapis.com/v1',
    auth: { in: 'header', name: 'X-Goog-Api-Key' },
    builtinKey: _S.maps,
    headers: {
      'X-Goog-FieldMask':
        'places.displayName,places.formattedAddress,places.location,places.id',
    },
    test: {
      path: '/places:searchText',
      method: 'POST',
      body: { textQuery: 'library Downers Grove' },
    },
    help:
      'Search and geocode for tools: Net.call("places","search",{query,lat,lon}) → ' +
      '[{name,address,lat,lon}] nearest-first; Net.call("places","geocode",{address}) → ' +
      '{lat,lon,address}. Raw Places paths still work. Restrict the key to this app first.',
    hint: 'AIza...',
  },

  distance: {
    label: 'Google Distance Matrix',
    base: 'https://maps.googleapis.com/maps/api/distancematrix',
    auth: { in: 'query', name: 'key' },
    builtinKey: _S.maps,
    test: { path: '/json', method: 'GET',
            params: { origins: 'Downers Grove IL', destinations: 'Chicago IL' } },
    help: 'Travel time between places. Restrict the key to this app first.',
    hint: 'AIza...',
  },

  /* Releases, My files pull, tools. Prefer Connect → Sign in with GitHub. */
  github: {
    label: 'GitHub',
    base: 'https://api.github.com',
    auth: { in: 'oauth', provider: 'github', optional: true },
    builtinKey: _S.github,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Shelf',
    },
    test: { path: '/rate_limit', method: 'GET' },
    help: 'Public works with no sign-in. Private: Connect → Sign in with GitHub (or a baked update token).',
    hint: 'Connect → GitHub',
  },

  /* Token refresh host — Guard allow-list only. Not shown on Keys. */
  google_oauth: {
    label: 'Google OAuth',
    base: 'https://oauth2.googleapis.com',
    auth: { in: 'none' },
    shellOnly: true,
    help: 'Used by Accounts to refresh Google tokens.',
  },

  /* Microsoft token host — Guard allow-list only. */
  microsoft_oauth: {
    label: 'Microsoft OAuth',
    base: 'https://login.microsoftonline.com',
    auth: { in: 'none' },
    shellOnly: true,
    help: 'Used by Accounts to refresh Microsoft tokens.',
  },

  /* GitHub OAuth token host — Guard allow-list only. */
  github_oauth: {
    label: 'GitHub OAuth',
    base: 'https://github.com',
    auth: { in: 'none' },
    shellOnly: true,
    help: 'Used by Accounts for Sign in with GitHub.',
  },

  /* Gmail — Connect → Google. No pasteable API key. */
  gmail: {
    label: 'Gmail',
    base: 'https://gmail.googleapis.com/gmail/v1',
    auth: { in: 'oauth', provider: 'google' },
    test: { path: '/users/me/profile', method: 'GET' },
    help: 'Connect → Sign in with Google. Calendar/contacts stay under phone permissions.',
    hint: 'Connect → Google',
  },

  /* Google Tasks — same Google sign-in as Gmail. */
  tasks: {
    label: 'Google Tasks',
    base: 'https://tasks.googleapis.com/tasks/v1',
    auth: { in: 'oauth', provider: 'google' },
    test: { path: '/users/@me/lists', method: 'GET', params: { maxResults: 1 } },
    help: 'Connect → Sign in with Google (enable Tasks API on the OAuth project). Re-sign-in once if Google was connected before Tasks was added.',
    hint: 'Connect → Google',
  },

  /* Outlook / school mail — Connect → Microsoft. */
  outlook: {
    label: 'Outlook',
    base: 'https://graph.microsoft.com/v1.0',
    auth: { in: 'oauth', provider: 'microsoft' },
    test: { path: '/me', method: 'GET' },
    help: 'Connect → Sign in with Microsoft (personal or school).',
    hint: 'Connect → Microsoft',
  },

  /*
     Shelf Cloud Functions — shared FCM wake + HTTPS.
     Base URL: bake SHELF_FN_BASE in Releases, or paste under Connect → Advanced
     after adding a Connections override. Key is never in HTML tools.
  */
  shelf_fn: {
    label: 'Shelf functions',
    base: _S.shelfFnBase || 'https://us-central1-shelf-app.cloudfunctions.net',
    auth: { in: 'header', name: 'X-Shelf-Fn-Key' },
    advanced: true,
    test: {
      path: '/topic',
      method: 'POST',
      body: { channel: '_shelf_test', token: 'test', op: 'subscribe' },
    },
    help: 'Shared Firebase functions for inbound wake. Paste the invoke key from functions/README. Connect → Inbound to subscribe channels. Base URL can be baked as SHELF_FN_BASE.',
    hint: 'X-Shelf-Fn-Key value',
  },

};

/* ============================================================
   ⚠ READ THIS BEFORE SETTING builtinKey ON ANYTHING

   A key you build into the app is a key you have published.

   The app is a file. Anyone you send it to can unzip it and read
   every string inside, including this one, in about a minute. There
   is no way around this — not obfuscation, not encoding, not hiding
   it in native code. It is a client app; it has to carry the key to
   use the key.

   So:

   SAFE to build in
     · keys that are free and rate-limited (PubMed, Crossref)
     · keys locked to this app's signing certificate or to specific
       domains, so a stolen copy is worthless (Google Maps, Firebase)
     · keys for things that cost you nothing if abused

   NEVER build in
     · anything billed per request — OpenAI, Claude, Gemini
     · anything that can read or write data that isn't yours
     · anything you would not be comfortable posting publicly

   For the per-request ones, each person adds their own key on the
   Keys screen. It goes into their phone's encrypted store and never
   leaves their device. That is the whole design.

   If you ever genuinely need a shared paid key across many people,
   the key has to live on a small server that the app calls, and the
   server makes the request. That's a different project. Don't fake
   it by hiding the key here.
   ============================================================ */
