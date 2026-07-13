/* ============================================================
   accounts.js — OAuth accounts (Google first).
   Classic script. Exposes window.Accounts. Load after keys.js.

   Cloud-only data (Gmail, later Drive) needs a sign-in. Phone-synced
   data (calendar, contacts, SMS) does NOT go through here.

   Tokens live in the same encrypted vault as Keys. Tools never see
   them — Net.call attaches a Bearer token when a service uses
   auth: { in: 'oauth', provider: 'google' }.

   Activity logs that an account was connected / a token was used —
   never the token value.
   ============================================================ */
(function () {
  'use strict';

  const PROVIDERS = {
    google: {
      id: 'google',
      label: 'Google',
      blurb: 'Gmail (and later other Google APIs). Your account, on this phone.',
      scope: [
        'email',
        'profile',
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.send',
      ].join(' '),
      authorizationBaseUrl: 'https://accounts.google.com/o/oauth2/auth',
      accessTokenEndpoint: 'https://oauth2.googleapis.com/token',
      resourceUrl: 'https://www.googleapis.com/userinfo/v2/me',
      redirectUrl: 'com.rohan.shelf:/',
    },
  };

  const vaultKey = id => 'account:' + id;
  const clientKey = id => 'oauth_client:' + id;

  const cap = () => window.Capacitor;
  const plugin = n => (cap() && cap().Plugins && cap().Plugins[n]) || null;

  function oauthPlugin() {
    return plugin('GenericOAuth2') || plugin('OAuth2Client');
  }

  async function readBundle(providerId) {
    const raw = await Keys.get(vaultKey(providerId));
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }

  async function writeBundle(providerId, bundle) {
    await Keys.set(vaultKey(providerId), JSON.stringify(bundle));
  }

  async function clearBundle(providerId) {
    await Keys.clear(vaultKey(providerId));
  }

  /** Android (or web) OAuth client id — SECRETS, or pasted under Accounts. */
  async function clientId(providerId) {
    const own = await Keys.get(clientKey(providerId));
    if (own) return own;
    const S = window.SECRETS || {};
    if (providerId === 'google') {
      return S.googleAndroidClientId || S.googleOAuthClientId || S.googleWebClientId || null;
    }
    return null;
  }

  async function setClientId(providerId, value) {
    const v = String(value || '').trim();
    if (!v) throw new Error('That client id is empty.');
    await Keys.set(clientKey(providerId), v);
    return true;
  }

  async function clearClientId(providerId) {
    await Keys.clear(clientKey(providerId));
  }

  function expired(bundle) {
    if (!bundle || !bundle.access_token) return true;
    if (!bundle.expires_at) return false;
    return Date.now() > (bundle.expires_at - 60_000);
  }

  const Accounts = {
    providers: () => Object.values(PROVIDERS).map(p => ({ id: p.id, label: p.label, blurb: p.blurb })),

    clientId,
    setClientId,
    clearClientId,

    async has(providerId) {
      const b = await readBundle(providerId);
      return !!(b && b.access_token);
    },

    async profile(providerId) {
      const b = await readBundle(providerId);
      if (!b) return null;
      return { email: b.email || null, name: b.name || null, connectedAt: b.connected_at || null };
    },

    /**
     * Start Google (or other) sign-in. Needs a client id in SECRETS or pasted here.
     */
    async connect(providerId) {
      const meta = PROVIDERS[providerId];
      if (!meta) throw new Error('Unknown account provider: ' + providerId);

      const appId = await clientId(providerId);
      if (!appId) {
        throw new Error(
          'This copy of Shelf is not set up for Google yet. ' +
          'The person who builds Shelf does that once under Accounts → ' +
          '“For the person who builds Shelf”. After that, Sign in with Google works like other apps.'
        );
      }

      const OAuth = oauthPlugin();
      if (!OAuth || !OAuth.authenticate) {
        throw new Error('OAuth plugin missing. Update Shelf, then try again.');
      }

      const result = await OAuth.authenticate({
        authorizationBaseUrl: meta.authorizationBaseUrl,
        accessTokenEndpoint: meta.accessTokenEndpoint,
        scope: meta.scope,
        resourceUrl: meta.resourceUrl,
        pkceEnabled: true,
        logsEnabled: false,
        additionalParameters: {
          access_type: 'offline',
          prompt: 'consent',
        },
        android: {
          appId,
          responseType: 'code',
          redirectUrl: meta.redirectUrl,
        },
        web: {
          appId,
          responseType: 'token',
          redirectUrl: location.origin + '/',
          windowOptions: 'height=600,width=480',
        },
      });

      const access = result.access_token || result.accessToken;
      const refresh = result.refresh_token || result.refreshToken;
      const expiresIn = result.expires_in || result.expiresIn;
      const email = (result.email) || (result.resource && result.resource.email) || null;
      const name = (result.name) || (result.resource && result.resource.name) || null;

      if (!access) throw new Error('Sign-in did not return an access token.');

      const bundle = {
        access_token: access,
        refresh_token: refresh || null,
        expires_at: expiresIn ? Date.now() + (Number(expiresIn) * 1000) : null,
        email,
        name,
        connected_at: Date.now(),
      };
      await writeBundle(providerId, bundle);
      Audit.write({
        kind: 'account', action: 'connected', target: providerId, dir: 'local',
        note: email || undefined,
      });
      return Accounts.profile(providerId);
    },

    async disconnect(providerId) {
      const OAuth = oauthPlugin();
      try {
        if (OAuth && OAuth.logout) {
          const appId = await clientId(providerId);
          if (appId) {
            await OAuth.logout({
              logoutUrl: 'https://accounts.google.com/logout',
              android: { appId, responseType: 'code', redirectUrl: PROVIDERS[providerId].redirectUrl },
            });
          }
        }
      } catch (_) {}
      await clearBundle(providerId);
      Audit.write({ kind: 'account', action: 'disconnected', target: providerId, dir: 'local' });
    },

    /**
     * Access token for Net.call. Refreshes when expired. Tools must not call this —
     * Net does.
     */
    async accessToken(providerId) {
      let bundle = await readBundle(providerId);
      if (!bundle || !bundle.access_token) {
        const err = new Error(
          (PROVIDERS[providerId] || {}).label || providerId +
          ' is not connected. Connect it under Accounts.'
        );
        err.missingAccount = providerId;
        throw err;
      }

      if (expired(bundle)) {
        const appId = await clientId(providerId);
        if (!appId) throw new Error('Missing OAuth client id. Fix it under Accounts.');
        if (!bundle.refresh_token) {
          await clearBundle(providerId);
          throw new Error('Google session expired. Connect again under Accounts.');
        }

        let tok;
        const OAuth = oauthPlugin();
        if (OAuth && OAuth.refreshToken) {
          try {
            tok = await OAuth.refreshToken({
              appId,
              accessTokenEndpoint: PROVIDERS[providerId].accessTokenEndpoint,
              refreshToken: bundle.refresh_token,
              scope: PROVIDERS[providerId].scope,
            });
          } catch (_) {
            tok = null;
          }
        }

        if (!tok || !(tok.access_token || tok.accessToken)) {
          const body =
            'client_id=' + encodeURIComponent(appId) +
            '&grant_type=refresh_token' +
            '&refresh_token=' + encodeURIComponent(bundle.refresh_token);

          const H = cap() && cap().Plugins && cap().Plugins.CapacitorHttp;
          if (H) {
            const res = await H.request({
              url: 'https://oauth2.googleapis.com/token',
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              data: body,
            });
            if (res.status >= 400) {
              await clearBundle(providerId);
              throw new Error('Google session expired. Connect again under Accounts.');
            }
            tok = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          } else {
            const f = (window.Guard && Guard.rawFetch) || fetch;
            const httpRes = await f('https://oauth2.googleapis.com/token', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body,
            });
            tok = await httpRes.json();
            if (!httpRes.ok) {
              await clearBundle(providerId);
              throw new Error('Google session expired. Connect again under Accounts.');
            }
          }
        }

        const access = tok.access_token || tok.accessToken;
        const refresh = tok.refresh_token || tok.refreshToken || bundle.refresh_token;
        const expiresIn = tok.expires_in || tok.expiresIn;

        bundle = {
          ...bundle,
          access_token: access,
          expires_at: expiresIn ? Date.now() + (Number(expiresIn) * 1000) : null,
          refresh_token: refresh,
        };
        await writeBundle(providerId, bundle);
        Audit.write({ kind: 'account', action: 'refreshed', target: providerId, dir: 'local' });
      }

      Audit.write({ kind: 'account', action: 'used', target: providerId, dir: 'local' });
      return bundle.access_token;
    },

    async require(providerId) {
      return Accounts.accessToken(providerId);
    },

    async list() {
      const out = [];
      for (const p of Object.values(PROVIDERS)) {
        const connected = await Accounts.has(p.id);
        const profile = connected ? await Accounts.profile(p.id) : null;
        const cid = await clientId(p.id);
        out.push({
          id: p.id,
          label: p.label,
          blurb: p.blurb,
          connected,
          profile,
          hasClientId: !!cid,
        });
      }
      return out;
    },
  };

  window.Accounts = Accounts;
})();
