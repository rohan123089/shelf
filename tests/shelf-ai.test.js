'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadScript } = require('./helpers/load');

function loadManual() {
  const win = baseWindow();
  loadScript(win, 'www/lib/manual.js');
  return win;
}

describe('SHELF_AI prompts', () => {
  it('static pastes include response protocol and full capabilities', () => {
    const { SHELF_AI } = loadManual();
    for (const [name, fn] of [
      ['htmlTool', SHELF_AI.htmlTool],
      ['liveWebsite', SHELF_AI.liveWebsite],
      ['fixHang', SHELF_AI.fixHang],
    ]) {
      const text = fn();
      assert.match(text, /HOW YOU RESPOND/, name + ' protocol');
      assert.match(text, /CAPABILITIES \(from lib\/manual\.js/, name + ' appendix');
      assert.match(text, /if missing here, it does not exist/, name + ' ground truth');
    }
  });

  it('draft requires a problem and an AI key', async () => {
    const win = loadManual();
    win.Keys = { async has() { return false; } };
    win.Net = { async call() { throw new Error('should not call'); } };
    await assert.rejects(
      () => win.SHELF_AI.draft({ kind: 'html', problem: '' }),
      /Describe the problem/,
    );
    await assert.rejects(
      () => win.SHELF_AI.draft({ kind: 'html', problem: 'remind me to water plants' }),
      /Connect → Advanced/,
    );
  });

  it('draft appends full appendix after the LLM reply', async () => {
    const win = loadManual();
    win.Keys = {
      async has(id) { return id === 'openai'; },
    };
    win.Net = {
      async call(service, path, opts) {
        assert.equal(service, 'openai');
        return {
          choices: [{
            message: {
              content: [
                '## PLAN',
                'Restate: water plants.',
                '## BUILDER_PROMPT',
                'Build a watering reminder HTML tool.',
              ].join('\n'),
            },
          }],
        };
      },
    };
    const r = await win.SHELF_AI.draft({ kind: 'html', problem: 'remind me to water plants' });
    assert.equal(r.service, 'openai');
    assert.match(r.text, /## PLAN/);
    assert.match(r.text, /## BUILDER_PROMPT/);
    assert.match(r.text, /Build a watering reminder/);
    assert.match(r.text, /CAPABILITIES \(from lib\/manual\.js/);
    assert.ok(r.text.indexOf('CAPABILITIES') > r.text.indexOf('BUILDER_PROMPT'));
  });

  it('picks the newest model from the provider list', async () => {
    const win = loadManual();
    win.Keys = { async has(id) { return id === 'anthropic'; } };
    let used;
    win.Net = {
      async call(service, path, opts) {
        if (path === '/models') {
          return { data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-opus-9' }] };
        }
        used = opts.body.model;
        return { content: [{ text: '## PLAN\nx\n## BUILDER_PROMPT\ny' }] };
      },
    };
    await win.SHELF_AI.draft({ kind: 'html', problem: 'water plants' });
    assert.equal(used, 'claude-sonnet-5-5');
  });

  it('falls back to the next keyed service when the first fails', async () => {
    const win = loadManual();
    win.Keys = { async has() { return true; } };
    win.Net = {
      async call(service, path) {
        if (path === '/models') throw new Error('no list');
        if (service === 'gemini') throw new Error('That key was rejected (400).');
        if (service === 'openai') return { choices: [{ message: { content: '## PLAN\na\n## BUILDER_PROMPT\nb' } }] };
        throw new Error('unreachable');
      },
    };
    const r = await win.SHELF_AI.draft({ kind: 'html', problem: 'water plants' });
    assert.equal(r.service, 'openai');
  });

  it('geminiAppPrompt + assemble work with no key', () => {
    const { SHELF_AI } = loadManual();
    const ask = SHELF_AI.geminiAppPrompt({ kind: 'html', problem: 'water plants' });
    assert.match(ask, /water plants/);
    const r = SHELF_AI.assemble({ kind: 'html', reply: '## PLAN\nx\n## BUILDER_PROMPT\ny' });
    assert.match(r.text, /CAPABILITIES \(from lib\/manual\.js/);
    assert.throws(() => SHELF_AI.assemble({ reply: ' ' }), /Paste the reply/);
  });
});
