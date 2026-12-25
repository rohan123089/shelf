/* ============================================================
   accounts.js — OAuth accounts (Google, Microsoft, GitHub).
   Classic script. Exposes window.Accounts. Load after keys.js.

   Cloud-only data (Gmail, Outlook, GitHub) needs a sign-in.
   Phone-synced data (calendar, contacts, SMS) does NOT go through here.

   Tokens live in the same encrypted vault as Keys. Tools never see
   them — Net.call attaches a Bearer token when a service uses
   auth: { in: 'oauth', provider: '…' }.

   Activity logs that an account was connected / a token was used —
   never the token value.
   ============================================================ */
(function () {
  'use strict';

  const PROVIDERS = {
    google: {
      id: 'google',
      label: 'Google',
      blurb: 'Gmail and Google Tasks. Calendar and contacts stay under phone permissions.',
      signInLabel: 'Sign in with Google',
      scope: [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.send',
        'https://www.googleapis.com/auth/tasks',
      ].join(' '),
      authorizationBaseUrl: 'https://accounts.google.com/o/oauth2/auth',
      accessTokenEndpoint: 'https://oauth2.googleapis.com/token',
      resourceUrl: 'https://www.googleapis.com/userinfo/v2/me',
      logoutUrl: 'https://accounts.google.com/logout',
      redirectUrl: 'com.rohan.shelf:/',
      additionalParameters: { access_type: 'offline', prompt: 'consent' },
      secrets: ['googleAndroidClientId', 'googleOAuthClientId', 'googleWebClientId'],
      builderHint: 'GOOGLE_ANDROID_CLIENT_ID',
    },

    microsoft: {
      id: 'microsoft',
      label: 'Microsoft',
      blurb: 'Outlook and school mail (Microsoft 365). Personal and work/school accounts.',
      signInLabel: 'Sign in with Microsoft',
      scope: [
        'openid',
        'profile',
        'email',
        'offline_access',
        'User.Read',
        'Mail.Read',
        'Mail.Send',
      ].join(' '),
      authorizationBaseUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      accessTokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      resourceUrl: 'https://graph.microsoft.com/v1.0/me',
      logoutUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/logout',
      redirectUrl: 'com.rohan.shelf:/',
      additionalParameters: {},
      secrets: ['microsoftAndroidClientId', 'microsoftOAuthClientId'],
      builderHint: 'MICROSOFT_ANDROID_CLIENT_ID',
    },

    github: {
      id: 'github',
      label: 'GitHub',
      blurb: 'Private repos, Get update, and pulling HTML tools. Public repos work without this.',
      signInLabel: 'Sign in with GitHub',
      scope: 'read:user repo',
      authorizationBaseUrl: 'https://github.com/login/oauth/authorize',
      accessTokenEndpoint: 'https://github.com/login/oauth/access_token',
      resourceUrl: 'https://api.github.com/user',
      logoutUrl: null,
      redirectUrl: 'com.rohan.shelf:/',
      additionalParameters: {},
      secrets: ['githubOAuthClientId'],
      secretKey: 'githubOAuthClientSecret',
      builderHint: 'GITHUB_OAUTH_CLIENT_ID',
    },
  };

  const vaultKey = id => 'account:' + id;
  const clientKey = id => 'oauth_client:' + id;
  const clientSecretKey = id => 'oauth_secret:' + id;

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const cap = () => CAP0 || window.Capacitor;

  // The real Capacitor object, held privately. While a tool is open the page-level
  // window.Capacitor is a facade with no nativePromise, and Capacitor's plugin proxies
  // look that up at call time ("w.Capacitor.nativePromise is not a function"). Call the
  // captured real bridge directly so shell code keeps working and tools stay sealed.
  const viaReal = (name, p) => (!p || !CAP0 || typeof CAP0.nativePromise !== 'function') ? p : new Proxy(p, {
    get: (t, k) => (typeof t[k] === 'function' && !/^(addListener|removeListener|removeAllListeners)$/.test(String(k)))
      ? (o) => CAP0.nativePromise(name, String(k), o)
      : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  });
  const nativeHttp = (p) => viaReal('CapacitorHttp', p);
  const plugin = n => viaReal(n, (cap() && cap().Plugins && cap().Plugins[n]) || null);
  // Capture before ToolAPI hides the global adapter from same-origin tools.
  const keyVault = window.__ShelfKeyVault || window.Keys;
  const privateFetch =
    window.__ShelfRawFetch ||
    (window.Guard && Guard.rawFetch) ||
    (window.fetch && window.fetch.bind(window));

  function oauthPlugin() {
    return plugin('GenericOAuth2') || plugin('OAuth2Client');
  }

  async function readBundle(providerId) {
    const raw = await keyVault.get(vaultKey(providerId));
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }

  async function writeBundle(providerId, bundle) {
    await keyVault.set(vaultKey(providerId), JSON.stringify(bundle));
  }

  async function clearBundle(providerId) {
    await keyVault.clear(vaultKey(providerId));
  }

  /** Android (or web) OAuth client id — SECRETS, or pasted under Connect / Accounts. */
  async function clientId(providerId) {
    const own = await keyVault.get(clientKey(providerId));
    if (own) return own;
    const meta = PROVIDERS[providerId];
    const S = window.SECRETS || {};
    if (meta && meta.secrets) {
      for (const k of meta.secrets) {
        if (S[k]) return S[k];
      }
    }
    return null;
  }

  async function clientSecret(providerId) {
    const own = await keyVault.get(clientSecretKey(providerId));
    if (own) return own;
    const meta = PROVIDERS[providerId];
    const S = window.SECRETS || {};
    if (meta && meta.secretKey && S[meta.secretKey]) return S[meta.secretKey];
    return null;
  }

  async function setClientId(providerId, value) {
    const v = String(value || '').trim();
    if (!v) throw new Error('That client id is empty.');
    await keyVault.set(clientKey(providerId), v);
    return true;
  }

  async function setClientSecret(providerId, value) {
    const v = String(value || '').trim();
    if (!v) throw new Error('That client secret is empty.');
    await keyVault.set(clientSecretKey(providerId), v);
    return true;
  }

  async function clearClientId(providerId) {
    await keyVault.clear(clientKey(providerId));
  }

  function expired(bundle) {
    if (!bundle || !bundle.access_token) return true;
    if (!bundle.expires_at) return false;
    return Date.now() > (bundle.expires_at - 60_000);
  }

  function profileFromResult(meta, result) {
    const res = result.resource || result;
    let email = result.email || (res && (res.email || res.mail || res.userPrincipalName)) || null;
    let name = result.name || (res && (res.name || res.displayName || res.login)) || null;
    if (meta.id === 'github' && res && res.login && !name) name = res.login;
    return { email, name };
  }

  function notConnectedError(providerId) {
    const label = (PROVIDERS[providerId] || {}).label || providerId;
    const err = new Error(label + ' is not connected. Sign in under Connect.');
    err.missingAccount = providerId;
    return err;
  }

  function sessionExpiredError(providerId) {
    const label = (PROVIDERS[providerId] || {}).label || providerId;
    return new Error(label + ' session expired. Sign in again under Connect.');
  }

  async function refreshViaHttp(meta, appId, refreshToken, appSecret) {
    let body =
      'client_id=' + encodeURIComponent(appId) +
      '&grant_type=refresh_token' +
      '&refresh_token=' + encodeURIComponent(refreshToken);
    if (appSecret) body += '&client_secret=' + encodeURIComponent(appSecret);
    if (meta.scope) body += '&scope=' + encodeURIComponent(meta.scope);

    const H = nativeHttp(cap() && cap().Plugins && cap().Plugins.CapacitorHttp);
    if (H) {
      const res = await H.request({
        url: meta.accessTokenEndpoint,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        data: body,
      });
      if (res.status >= 400) return null;
      return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    }
    const f = privateFetch;
    const httpRes = await f(meta.accessTokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
    });
    if (!httpRes.ok) return null;
    return httpRes.json();
  }

  const Accounts = {
    providers: () => Object.values(PROVIDERS).map(p => ({
      id: p.id,
      label: p.label,
      blurb: p.blurb,
      signInLabel: p.signInLabel,
      builderHint: p.builderHint,
      needsSecret: !!p.secretKey,
    })),

    meta: id => PROVIDERS[id] || null,

    clientId,
    clientSecret,
    setClientId,
    setClientSecret,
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
     * Connect if needed. Tools can call this for a one-tap "Sign in" button.
     * Returns the profile either way.
     */
    async ensure(providerId) {
      if (await Accounts.has(providerId)) {
        return Accounts.profile(providerId);
      }
      return Accounts.connect(providerId);
    },

    /**
     * Start provider sign-in. Needs a client id in SECRETS or pasted on Connect.
     */
    async connect(providerId) {
      const meta = PROVIDERS[providerId];
      if (!meta) throw new Error('Unknown account provider: ' + providerId);

      const appId = await clientId(providerId);
      if (!appId) {
        throw new Error(
          'This copy of Shelf is not set up for ' + meta.label + ' yet. ' +
          'The person who builds Shelf does that once under Connect → builder section. ' +
          'After that, ' + meta.signInLabel + ' works like other apps.'
        );
      }

      const OAuth = oauthPlugin();
      if (!OAuth || !OAuth.authenticate) {
        throw new Error('OAuth plugin missing. Update Shelf, then try again.');
      }

      const appSecret = await clientSecret(providerId);
      const android = {
        appId,
        responseType: 'code',
        redirectUrl: meta.redirectUrl,
      };
      if (appSecret) android.appSecret = appSecret;

      const authOpts = {
        authorizationBaseUrl: meta.authorizationBaseUrl,
        accessTokenEndpoint: meta.accessTokenEndpoint,
        scope: meta.scope,
        pkceEnabled: true,
        logsEnabled: false,
        additionalParameters: meta.additionalParameters || {},
        android,
        web: {
          appId,
          responseType: 'token',
          redirectUrl: location.origin + '/',
          windowOptions: 'height=600,width=480',
        },
      };
      if (meta.resourceUrl) authOpts.resourceUrl = meta.resourceUrl;
      if (appSecret) authOpts.appSecret = appSecret;

      const result = await OAuth.authenticate(authOpts);

      const access = result.access_token || result.accessToken;
      const refresh = result.refresh_token || result.refreshToken;
      const idToken = result.id_token || result.idToken || null;
      const expiresIn = result.expires_in || result.expiresIn;
      const who = profileFromResult(meta, result);

      if (!access) throw new Error('Sign-in did not return an access token.');

      const bundle = {
        access_token: access,
        refresh_token: refresh || null,
        id_token: idToken,
        expires_at: expiresIn ? Date.now() + (Number(expiresIn) * 1000) : null,
        email: who.email,
        name: who.name,
        connected_at: Date.now(),
      };
      await writeBundle(providerId, bundle);
      Audit.write({
        kind: 'account', action: 'connected', target: providerId, dir: 'local',
        note: who.email || who.name || undefined,
      });
      return Accounts.profile(providerId);
    },

    async disconnect(providerId) {
      const meta = PROVIDERS[providerId];
      const OAuth = oauthPlugin();
      try {
        if (OAuth && OAuth.logout && meta && meta.logoutUrl) {
          const appId = await clientId(providerId);
          if (appId) {
            await OAuth.logout({
              logoutUrl: meta.logoutUrl,
              android: { appId, responseType: 'code', redirectUrl: meta.redirectUrl },
            });
          }
        }
      } catch (_) {}
      await clearBundle(providerId);
      Audit.write({ kind: 'account', action: 'disconnected', target: providerId, dir: 'local' });
    },

    /**
     * Hand a Google (or other) credential to a live hosted site so it can finish
     * Firebase Auth without a popup inside the iframe.
     * Only for the bridge — loaded HTML tools never see this.
     * Returns { provider, accessToken, idToken } — never log those values.
     */
    async authCredential(providerId) {
      const id = providerId || 'google';
      if (id !== 'google') {
        throw new Error('Hosted sign-in only supports Google for now.');
      }
      const accessToken = await Accounts.accessToken(id);
      const bundle = await readBundle(id);
      const idToken = (bundle && bundle.id_token) || null;
      Audit.write({
        kind: 'account', action: 'credential', target: id, dir: 'out',
        note: 'Handed to live site for Firebase Auth',
      });
      return { provider: id, accessToken, idToken };
    },

    /**
     * Access token for Net.call. Refreshes when expired. Tools must not call this —
     * Net does.
     */
    async accessToken(providerId) {
      const meta = PROVIDERS[providerId];
      let bundle = await readBundle(providerId);
      if (!bundle || !bundle.access_token) throw notConnectedError(providerId);

      if (expired(bundle)) {
        const appId = await clientId(providerId);
        if (!appId) throw new Error('Missing OAuth client id. Fix it under Connect.');
        if (!bundle.refresh_token) {
          await clearBundle(providerId);
          throw sessionExpiredError(providerId);
        }

        let tok = null;
        const OAuth = oauthPlugin();
        const appSecret = await clientSecret(providerId);
        if (OAuth && OAuth.refreshToken) {
          try {
            const refreshOpts = {
              appId,
              accessTokenEndpoint: meta.accessTokenEndpoint,
              refreshToken: bundle.refresh_token,
              scope: meta.scope,
            };
            if (appSecret) refreshOpts.appSecret = appSecret;
            tok = await OAuth.refreshToken(refreshOpts);
          } catch (_) {
            tok = null;
          }
        }

        if (!tok || !(tok.access_token || tok.accessToken)) {
          tok = await refreshViaHttp(meta, appId, bundle.refresh_token, appSecret);
        }

        if (!tok || !(tok.access_token || tok.accessToken)) {
          await clearBundle(providerId);
          throw sessionExpiredError(providerId);
        }

        const access = tok.access_token || tok.accessToken;
        const refresh = tok.refresh_token || tok.refreshToken || bundle.refresh_token;
        const expiresIn = tok.expires_in || tok.expiresIn;

        bundle = {
          ...bundle,
          access_token: access,
          expires_at: expiresIn ? Date.now() + (Number(expiresIn) * 1000) : null,
          refresh_token: refresh,
          id_token: tok.id_token || tok.idToken || bundle.id_token || null,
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
          signInLabel: p.signInLabel,
          builderHint: p.builderHint,
          needsSecret: !!p.secretKey,
          connected,
          profile,
          hasClientId: !!cid,
        });
      }
      return out;
    },

    /**
     * What a loaded tool may see — never tokens.
     * connect / ensure are allowed so a tool can open the sign-in flow itself.
     */
    forTool() {
      return {
        has: (...a) => Accounts.has(...a),
        profile: (...a) => Accounts.profile(...a),
        connect: (...a) => Accounts.connect(...a),
        ensure: (...a) => Accounts.ensure(...a),
        providers: () => Accounts.providers(),
      };
    },
  };

  window.Accounts = Accounts;
})();
