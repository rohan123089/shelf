'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

describe('release signing tooling', () => {
  it('make-release-keystore.sh is executable and parses', () => {
    const f = path.join(root, 'scripts/make-release-keystore.sh');
    assert.ok(fs.statSync(f).mode & 0o111);
    execFileSync('bash', ['-n', f]);
  });

  it('the script never writes into a git checkout and never overwrites a key', () => {
    const s = read('scripts/make-release-keystore.sh');
    assert.match(s, /rev-parse --show-toplevel/);
    assert.match(s, /Refusing to overwrite/);
    assert.match(s, /umask 077/);
  });

  it('CI refuses the public debug key as the release key and warns on debug builds', () => {
    const y = read('.github/workflows/build.yml');
    assert.match(y, /KEYSTORE is the public debug key/);
    assert.match(y, /::warning title=Debug-signed release/);
  });

  it('key files stay ignored by git', () => {
    const g = read('.gitignore');
    assert.match(g, /^\*\.jks$/m);
    assert.match(g, /^\*\.keystore$/m);
  });
});
