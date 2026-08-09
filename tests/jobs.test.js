'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadJobs() {
  const win = baseWindow();
  const calls = { notify: [], net: [], speak: [] };
  win.Phone = {
    notify: async (title, body) => { calls.notify.push({ title, body }); },
    remind: async () => {},
    alarm: async () => {},
    speak: async (text) => { calls.speak.push(text); },
  };
  win.Net = {
    call: async (service, path, opts) => {
      calls.net.push({ service, path, opts });
      return { ok: true, service, path };
    },
  };
  loadLibs(win, ['www/lib/jobs.js']);
  return { win, calls };
}

describe('Jobs', () => {
  it('arms a one-shot job and lists it', async () => {
    const { win } = loadJobs();
    const job = await win.Jobs.arm({
      id: 't1',
      when: Date.now() + 60000,
      steps: [{ do: 'notify', title: 'Hi', body: 'There' }],
    });
    assert.equal(job.id, 't1');
    assert.ok(job.nextRun > Date.now());
    const list = await win.Jobs.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 't1');
  });

  it('accepts at + notify shorthand for cook timers', async () => {
    const { win } = loadJobs();
    const at = Date.now() + 120000;
    const job = await win.Jobs.arm({
      id: 'cook',
      at,
      notify: { title: 'Timer up', body: 'Pasta' },
    });
    assert.equal(job.steps.length, 1);
    assert.equal(job.steps[0].do, 'notify');
    assert.equal(job.steps[0].title, 'Timer up');
    assert.ok(Math.abs(job.nextRun - at) < 5);
  });

  it('rejects unknown steps', async () => {
    const { win } = loadJobs();
    await assert.rejects(
      () => win.Jobs.arm({ id: 'bad', when: Date.now(), steps: [{ do: 'hack' }] }),
      /unknown step/
    );
  });

  it('floors everyMinutes to 15', async () => {
    const { win } = loadJobs();
    const job = await win.Jobs.arm({
      id: 'tick',
      when: { everyMinutes: 2 },
      steps: [{ do: 'notify', title: 'T', body: 'x' }],
    });
    assert.equal(job.everyMinutes, 15);
  });

  it('fromHtml reads application/shelf-job blocks', async () => {
    const { win } = loadJobs();
    const html = `
      <h1>Tool</h1>
      <script type="application/shelf-job">
      { "id": "from-file", "when": "08:00", "repeat": "day",
        "steps": [{ "do": "notify", "title": "Morning", "body": "Up" }] }
      </script>
    `;
    const armed = await win.Jobs.fromHtml(html, { from: 'file:demo.html' });
    assert.equal(armed.length, 1);
    assert.equal(armed[0].id, 'from-file');
    assert.equal(armed[0].repeat, 'day');
    assert.equal(armed[0].from, 'file:demo.html');
  });

  it('run executes notify and store.set steps', async () => {
    const { win, calls } = loadJobs();
    await win.Jobs.arm({
      id: 'now',
      when: Date.now() - 1000,
      steps: [
        { do: 'notify', title: 'N', body: 'B' },
        { do: 'store.set', ns: 'demo', key: 'k', value: 42 },
      ],
    });
    const r = await win.Jobs.run('now', { reason: 'test' });
    assert.equal(r.ok, true);
    assert.equal(r.removed, true); // one-shot
    assert.equal(calls.notify.length, 1);
    assert.equal(await win.Store.ns('demo').get('k'), 42);
    assert.equal((await win.Jobs.list()).length, 0);
  });

  it('runDue runs past-due jobs', async () => {
    const { win, calls } = loadJobs();
    await win.Jobs.arm({
      id: 'due',
      when: Date.now() - 5000,
      steps: [{ do: 'notify', title: 'Due', body: 'yes' }],
    });
    await win.Jobs.arm({
      id: 'later',
      when: Date.now() + 3600000,
      steps: [{ do: 'notify', title: 'Later', body: 'no' }],
    });
    const results = await win.Jobs.runDue();
    assert.equal(results.length, 1);
    assert.equal(results[0].id, 'due');
    assert.equal(calls.notify.length, 1);
  });

  it('cancel removes a job', async () => {
    const { win } = loadJobs();
    await win.Jobs.arm({
      id: 'x',
      when: Date.now() + 99999,
      steps: [{ do: 'notify', title: 'x', body: 'y' }],
    });
    await win.Jobs.cancel('x');
    assert.equal((await win.Jobs.list()).length, 0);
  });

  it('net step goes through Net.call and can save', async () => {
    const { win, calls } = loadJobs();
    await win.Jobs.arm({
      id: 'api',
      when: Date.now() - 1,
      steps: [{
        do: 'net',
        service: 'pubmed',
        path: '/esearch.fcgi',
        params: { db: 'pubmed' },
        save: { ns: 'demo', key: 'hit' },
      }],
    });
    await win.Jobs.run('api');
    assert.equal(calls.net.length, 1);
    assert.equal(calls.net[0].service, 'pubmed');
    assert.equal((await win.Store.ns('demo').get('hit')).ok, true);
  });
});
