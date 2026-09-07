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

  it('registerBackgroundTask is additive and floors interval', async () => {
    const { win } = loadJobs();
    // Seed a My files tool the wake can resolve.
    await win.Store.ns('_apps').set('files', [{
      id: 'app1', name: 'demo.html', html: '<p>hi</p>',
    }]);
    // Keep an armed job — bg registry must not wipe it.
    await win.Jobs.arm({
      id: 'keep-me',
      when: Date.now() + 999999,
      steps: [{ do: 'notify', title: 'Keep', body: 'yes' }],
    });
    const task = await win.Jobs.registerBackgroundTask({
      id: 'bg1',
      intervalMinutes: 2,
      tool: 'demo.html',
    });
    assert.equal(task.id, 'bg1');
    assert.equal(task.intervalMinutes, 15);
    assert.equal(task.toolName, 'demo.html');
    assert.ok(task.nextRun > Date.now());
    assert.equal((await win.Jobs.list()).length, 1);
    assert.equal((await win.Jobs.list())[0].id, 'keep-me');
    assert.equal((await win.Jobs.listBackgroundTasks()).length, 1);
  });

  it('cancelBackgroundTask leaves Jobs.arm list alone', async () => {
    const { win } = loadJobs();
    await win.Store.ns('_apps').set('files', [{
      id: 'app1', name: 'demo.html', html: '<p>hi</p>',
    }]);
    await win.Jobs.arm({
      id: 'keep-me',
      when: Date.now() + 999999,
      steps: [{ do: 'notify', title: 'Keep', body: 'yes' }],
    });
    await win.Jobs.registerBackgroundTask({
      id: 'bg1', intervalMinutes: 30, tool: 'app1',
    });
    await win.Jobs.cancelBackgroundTask('bg1');
    assert.equal((await win.Jobs.listBackgroundTasks()).length, 0);
    assert.equal((await win.Jobs.list()).length, 1);
  });

  it('backgroundCheckComplete finishes an active wake', async () => {
    const { win } = loadJobs();
    const frames = [];
    win.document = {
      body: {
        appendChild(el) { frames.push(el); },
      },
      createElement(tag) {
        const el = {
          tagName: tag,
          style: {},
          setAttribute() {},
          parentNode: {
            removeChild(child) {
              const i = frames.indexOf(child);
              if (i >= 0) frames.splice(i, 1);
            },
          },
        };
        Object.defineProperty(el, 'srcdoc', {
          set(html) {
            el._html = html;
            assert.ok(html.includes('__shelfBackgroundMode = true'));
            queueMicrotask(() => win.Jobs.backgroundCheckComplete());
          },
          get() { return el._html; },
        });
        return el;
      },
    };
    win.ToolAPI = {
      shimScript(name, opts) {
        return '<script>window.__shelfBackgroundMode = ' +
          (opts && opts.background ? 'true' : 'false') + ';<\/script>';
      },
      cspMeta: () => '',
      lockParent() {},
      unlockParent() {},
    };
    win.location = { pathname: '/index.html', href: 'https://shelf.local/index.html' };
    await win.Store.ns('_apps').set('files', [{
      id: 'app1',
      name: 'demo.html',
      html: '<script>/* tool */<\/script>',
    }]);
    await win.Jobs.registerBackgroundTask({
      id: 'bg-now',
      intervalMinutes: 15,
      tool: 'demo.html',
    });
    const list = await win.Jobs.listBackgroundTasks();
    list[0].nextRun = Date.now() - 1000;
    await win.Store.ns('_jobs').set('bgTasks', list);

    const results = await win.Jobs.runDueBackgroundTasks();
    assert.equal(results.length, 1);
    assert.equal(results[0].id, 'bg-now');
    assert.equal(results[0].ok, true);
    assert.equal(results[0].reason, 'complete');
    assert.equal(frames.length, 0);
  });

  it('wakeConsumers one-shot resolves file: toolId and injects __shelfWake', async () => {
    const { win } = loadJobs();
    const frames = [];
    let shimOpts = null;
    win.document = {
      body: {
        appendChild(el) { frames.push(el); },
      },
      createElement(tag) {
        const el = {
          tagName: tag,
          style: {},
          setAttribute() {},
          parentNode: {
            removeChild(child) {
              const i = frames.indexOf(child);
              if (i >= 0) frames.splice(i, 1);
            },
          },
        };
        Object.defineProperty(el, 'srcdoc', {
          set(html) {
            el._html = html;
            queueMicrotask(() => win.Jobs.backgroundCheckComplete());
          },
          get() { return el._html; },
        });
        return el;
      },
    };
    win.ToolAPI = {
      shimScript(name, opts) {
        shimOpts = opts;
        return '<script><\/script>';
      },
      cspMeta: () => '',
      lockParent() {},
      unlockParent() {},
    };
    win.location = { pathname: '/index.html', href: 'https://shelf.local/index.html' };
    await win.Store.ns('_apps').set('files', [{
      id: 'app1',
      name: 'focus.html',
      html: '<p>focus</p>',
    }]);
    win.Store.findWakeTargets = async () => [{
      toolId: 'file:focus.html',
      toolName: 'focus.html',
    }];

    const queued = await win.Jobs.wakeConsumers({
      type: 'bus',
      topic: 'session/pomodoro',
      from: 'file:pomodoro.html',
    });
    assert.equal(queued.length, 1);
    assert.equal(String(queued[0]), 'file:focus.html');

    // pumpWakes is async — wait for runDue
    await new Promise(r => setTimeout(r, 30));
    assert.ok(shimOpts);
    assert.equal(shimOpts.background, true);
    assert.equal(String(shimOpts.wake.topic), 'session/pomodoro');
    assert.equal(String(shimOpts.wake.type), 'bus');
    const left = await win.Jobs.listBackgroundTasks();
    assert.equal(left.filter(t => String(t.id) === 'wake:file:focus.html').length, 0);
  });

  it('headless wake times out if complete never called', async () => {
    const { win } = loadJobs();
    win.document = {
      body: { appendChild() {} },
      createElement() {
        const el = {
          style: {},
          setAttribute() {},
          parentNode: { removeChild() {} },
        };
        Object.defineProperty(el, 'srcdoc', {
          set() { /* never calls backgroundCheckComplete */ },
        });
        return el;
      },
    };
    win.ToolAPI = {
      shimScript: () => '<script><\/script>',
      cspMeta: () => '',
      lockParent() {},
      unlockParent() {},
    };
    win.location = { pathname: '/index.html', href: 'https://shelf.local/index.html' };
    // Shorten timeout via monkeypatch: re-register with pending and patch
    // by making runDueBackgroundTasks use a due task; override setTimeout.
    const realSetTimeout = win.setTimeout;
    win.setTimeout = (fn, ms) => realSetTimeout(fn, ms === 45000 ? 20 : ms);
    await win.Store.ns('_apps').set('files', [{
      id: 'app1', name: 'demo.html', html: '<p>x</p>',
    }]);
    await win.Jobs.registerBackgroundTask({
      id: 'bg-to', intervalMinutes: 15, tool: 'demo.html',
    });
    const list = await win.Jobs.listBackgroundTasks();
    list[0].nextRun = Date.now() - 1;
    await win.Store.ns('_jobs').set('bgTasks', list);
    const results = await win.Jobs.runDueBackgroundTasks();
    assert.equal(results[0].ok, false);
    assert.equal(results[0].reason, 'timeout');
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
