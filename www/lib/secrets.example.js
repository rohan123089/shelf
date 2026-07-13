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
  // maps: 'AIza...',    // restricted to this app's certificate
  // github: 'github_pat_...',  // Contents: Read — for Get update on a private repo
  // googleAndroidClientId: '….apps.googleusercontent.com',  // Sign in with Google / Gmail
  // Or set GitHub Actions secret GOOGLE_ANDROID_CLIENT_ID so Releases bake it in —
  // then people who install Shelf only tap Sign in with Google (no client id).
};
