/**
 * Shelf background runner — runs outside the WebView.
 * Configured in capacitor.config.json. Min interval ~15 minutes on Android.
 *
 * Event `tick`: run due jobs' notify steps (and advance schedule).
 * Event `syncJobs`: main app pushes the job list into CapacitorKV.
 */
addEventListener('syncJobs', (resolve, reject, args) => {
  try {
    const jobs = (args && args.jobs) || [];
    CapacitorKV.set('jobs', JSON.stringify(jobs));
    resolve();
  } catch (e) {
    reject(e);
  }
});

/** Main app pulls the runner's copy (may have pendingFull / advanced nextRun). */
addEventListener('pullJobs', (resolve, reject) => {
  try {
    const raw = CapacitorKV.get('jobs') || '[]';
    let jobs = [];
    try { jobs = JSON.parse(raw); } catch (_) { jobs = []; }
    resolve({ jobs });
  } catch (e) {
    reject(e);
  }
});

addEventListener('tick', (resolve, reject, args) => {
  try {
    const raw = CapacitorKV.get('jobs') || '[]';
    let jobs = [];
    try { jobs = JSON.parse(raw); } catch (_) { jobs = []; }
    const now = Date.now();
    let changed = false;

    for (const job of jobs) {
      if (!job || !job.nextRun || job.nextRun > now) continue;
      const steps = job.steps || [];
      for (const step of steps) {
        if (!step || step.do !== 'notify') continue;
        try {
          CapacitorNotifications.schedule({
            notifications: [{
              id: Math.floor(Math.random() * 2000000000),
              title: step.title || job.title || 'Shelf',
              body: step.body || '',
              scheduleAt: new Date(),
            }],
          });
        } catch (_) {}
      }

      job.lastRun = now;
      if (job.everyMinutes) {
        job.nextRun = now + Math.max(15, Number(job.everyMinutes) || 15) * 60 * 1000;
      } else if (job.repeat === 'day') {
        job.nextRun = now + 24 * 60 * 60 * 1000;
      } else if (job.repeat === 'hour') {
        job.nextRun = now + 60 * 60 * 1000;
      } else if (job.repeat === 'week') {
        job.nextRun = now + 7 * 24 * 60 * 60 * 1000;
      } else if (job.repeat === 'interval' && job.everyMinutes) {
        job.nextRun = now + Math.max(15, Number(job.everyMinutes)) * 60 * 1000;
      } else {
        job.nextRun = null;
      }
      job.pendingFull = true; // store/net/etc. catch up when Shelf opens
      changed = true;
    }

    jobs = jobs.filter(j => j.nextRun != null || j.repeat || j.everyMinutes);
    if (changed) CapacitorKV.set('jobs', JSON.stringify(jobs));
    CapacitorKV.set('jobsLastTick', String(now));
    resolve();
  } catch (e) {
    reject(e);
  }
});
