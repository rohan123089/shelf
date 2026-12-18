/* ============================================================
   Copy this file to secrets.js and put admin-provided keys in it.
   secrets.js is gitignored, so it never lands in the repo.

   BUT: it still gets compiled into the app file. Anyone you send
   the app to can read it. Only put keys here that are free,
   rate-limited, or locked to this app's signing certificate.

   Never put a key here that bills you per request.
   Read the warning at the bottom of services.js.
   ============================================================ */
window.SECRETS = {
  // maps: 'AIza...',    // restricted to this app's certificate (CI: SHELF_MAPS_KEY)
  // github: 'github_pat_...',  // Contents: Read — fallback if not signed in to GitHub
  // googleAndroidClientId: '….apps.googleusercontent.com',  // Sign in with Google
  // microsoftAndroidClientId: '……',  // Sign in with Microsoft (Entra public client)
  // githubOAuthClientId: '……',       // Sign in with GitHub (OAuth App)
  // githubOAuthClientSecret: '……',   // GitHub OAuth App secret (needed for token exchange)
  // fcm: true,          // set by CI when SHELF_GOOGLE_SERVICES_JSON is present.
  //                     // Inbox refuses to register for push without it — asking
  //                     // for a push token in a build with no Firebase config
  //                     // crashes the app on launch.
  // Or set GitHub Actions secrets so Releases bake them in:
  //   GOOGLE_ANDROID_CLIENT_ID, MICROSOFT_ANDROID_CLIENT_ID,
  //   GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET, SHELF_UPDATE_TOKEN
};
