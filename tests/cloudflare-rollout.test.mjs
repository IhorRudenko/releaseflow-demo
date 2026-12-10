import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rollout } from '../.github/scripts/cloudflare-rollout.mjs';

const stableId = 'c255ba35-7c58-4e16-b9fc-4dcfdfc28b40';
const candidateId = '670c3a0c-ff77-4cc7-8cb6-482312b2a1c9';
const stableVersion = { app: 'releaseflow-demo', status: 'ok', version: 'v1.1.0', commit: 'aabbcc112233' };
const candidateVersion = { app: 'releaseflow-demo', status: 'ok', version: 'v1.2.0', commit: 'bbccdd112233' };
const demo = 'https://releaseflow-demo.demo-account.workers.dev';
const preview = 'https://' + candidateId.slice(0, 8) + '-releaseflow-demo.demo-account.workers.dev';

async function fixture(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'releaseflow-rollout-'));
  const summary = join(tmp, 'summary.txt');
  t.after(async () => {
    for (const filename of ['summary.txt', 'releaseflow-rollout.json', 'releaseflow-rollout.json.next']) {
      await unlink(join(tmp, filename)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    await rmdir(tmp);
  });
  const config = {
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'test-secret',
    CANDIDATE_VERSION: candidateId, DEMO_URL: demo, PREVIEW_URL: preview,
    GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: tmp, GITHUB_STEP_SUMMARY: summary,
    RELEASE_TAG: candidateVersion.version, RELEASE_COMMIT: candidateVersion.commit,
  };
  const changes = [];
  const probes = [];
  let time = 0;
  let current = {
    id: '90d5d5ea-9ae5-4606-b936-9fc7412abe13', versions: [{ version_id: stableId, percentage: 100 }],
  };
  let samples = 0;
  let healthFails = false;

  async function fetchFixture(input, init) {
    const url = new URL(input);
    if (url.hostname === 'api.cloudflare.com') {
      assert.equal(init.headers.Authorization, 'Bearer test-secret');
      assert.equal(url.pathname, '/client/v4/accounts/' + config.CLOUDFLARE_ACCOUNT_ID + '/workers/scripts/releaseflow-demo/deployments');
      if (init.method === 'GET') return Response.json({ success: true, result: { deployments: [current] } });
      const body = JSON.parse(init.body);
      current = { ...body, id: '90d5d5ea-9ae5-4606-b936-' + String(changes.length + 1).padStart(12, '0') };
      changes.push(current);
      return Response.json({ success: true, result: current });
    }
    assert.ok(url.origin === demo || url.origin === preview);
    assert.equal(init.headers.Authorization, undefined);
    assert.ok(init.headers['Cloudflare-Workers-Version-Key']);
    probes.push(url.origin);
    if (url.pathname === '/health') return new Response(healthFails ? 'offline' : 'OK', { status: healthFails ? 503 : 200 });
    assert.equal(url.pathname, '/api/version');
    const useCandidate = url.origin === preview || current.versions[0].version_id === candidateId ||
      (current.versions.length === 2 && samples++ % 10 === 0);
    return Response.json(useCandidate ? candidateVersion : stableVersion);
  }

  return {
    changes, probes,
    run: step => rollout(step, config, fetchFixture, async ms => { time += ms; }, () => time),
    current: () => current,
    elapsed: () => time,
    summary: () => readFile(summary, 'utf8'),
    failHealth: failed => { healthFails = failed; },
    removePreview: () => { delete config.PREVIEW_URL; },
    replaceDeployment: () => { current = { ...current, id: '1586f83e-4e10-4d8c-912d-a72d9fbd5256', annotations: {} }; },
  };
}

test('Canary verifies both variants for at least 30 seconds before promotion', async t => {
  const f = await fixture(t);
  await f.run('split');
  assert.deepEqual(f.current().versions.map(version => version.percentage), [90, 10]);
  await assert.rejects(() => f.run('promote'), /Prüfung wurde nicht bestätigt/);
  await f.run('observe');
  assert.ok(f.elapsed() >= 30_000);
  assert.match(await f.summary(), /Gesunde Stichproben: [1-9]\d* stabil, [1-9]\d* neu/);
  await f.run('promote');
  assert.deepEqual(f.current().versions, [{ version_id: candidateId, percentage: 100 }]);
});

test('Canary restores only the active deployment created by its workflow run', async t => {
  const f = await fixture(t);
  await f.run('split');
  f.failHealth(true);
  await assert.rejects(() => f.run('observe'), /Healthcheck/);
  f.failHealth(false);
  await f.run('rollback');
  assert.deepEqual(f.current().versions, [{ version_id: stableId, percentage: 100 }]);
  assert.match(await f.summary(), /Rückstellung bestätigt/);

  const other = await fixture(t);
  await other.run('split');
  other.replaceDeployment();
  await other.run('rollback');
  assert.equal(other.changes.length, 1);
  assert.match(await other.summary(), /Rückstellung übersprungen/);
});

test('Blue-Green checks the isolated URL before changing public traffic', async t => {
  const f = await fixture(t);
  await f.run('preview');
  assert.ok(f.probes.includes(preview));
  assert.equal(f.changes.length, 0);
  await f.run('promote');
  assert.deepEqual(f.current().versions, [{ version_id: candidateId, percentage: 100 }]);
});

test('Blue-Green stops without switching traffic when the preview URL is unavailable', async t => {
  const f = await fixture(t);
  f.removePreview();
  await assert.rejects(() => f.run('preview'), /Vorschau-Adresse/);
  await f.run('rollback');
  assert.equal(f.changes.length, 0);
});
