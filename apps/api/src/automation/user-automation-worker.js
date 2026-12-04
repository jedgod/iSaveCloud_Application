'use strict';

const {createEngine} = require('./user-automation-engine');

const POLL_MS = 1500;
const SCHEDULE_EVERY_MS = 20_000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Worker process for personal automations. Run one or several: claims are row-locked and fenced by leases, so they never overlap.
 *   node src/automation/user-automation-worker.js
 */
async function run(engine = createEngine(), {stop = () => false} = {}) {
  await engine.ready();
  let lastTick = 0;
  console.log(`[user-automation-worker] ${engine.workerId} started`);
  while (!stop()) {
    let worked = false;
    try {
      if (Date.now() - lastTick >= SCHEDULE_EVERY_MS) {
        lastTick = Date.now();
        await engine.sweepApprovals();
        await engine.tickSchedules();
      }
      while (await engine.evaluateNextEvent()) worked = true;
      while (await engine.runNext()) worked = true;
      if (await engine.pollDevices()) worked = true;
    } catch (error) { console.error('[user-automation-worker]', error.message); }
    if (!worked) await sleep(POLL_MS);
  }
}

if (require.main === module) {
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });
  run(createEngine(), {stop: () => stopping}).then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
}

module.exports = {run};
