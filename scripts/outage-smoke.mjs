import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const base = process.env.ARCAVIN_SMOKE_URL ?? 'http://127.0.0.1:8080';
try {
  execFileSync('docker', ['compose', 'stop', 'database'], { stdio: 'inherit' });
  assert.equal((await fetch(`${base}/health/live`, { signal: AbortSignal.timeout(5000) })).status, 200);
  const started = performance.now();
  const readiness = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(5000) });
  assert.equal(readiness.status, 503);
  assert.equal((await readiness.json()).error.code, 'dependency_unavailable');
  assert.ok(performance.now() - started < 4000, 'Readiness probe must be bounded');
  const info = await (await fetch(`${base}/api/v1/system`, { signal: AbortSignal.timeout(5000) })).json();
  assert.equal(info.storage, 'unavailable');
} finally {
  execFileSync('docker', ['compose', 'start', 'database'], { stdio: 'inherit' });
}
for (let attempt = 0; attempt < 30; attempt++) {
  const readiness = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(5000) });
  if (readiness.ok) {
    console.log('Database outage/recovery passed: liveness stayed healthy, readiness degraded promptly, and recovery required no API restart.');
    process.exit(0);
  }
  await delay(1000);
}
throw new Error('Managed database did not recover within the test window.');
