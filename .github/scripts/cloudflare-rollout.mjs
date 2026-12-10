import { randomUUID } from 'node:crypto';
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const worker = 'releaseflow-demo';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const commitHash = /^[0-9a-f]{7,40}$/;
const holdMs = 30_000;

const means = (deployment, versionId, percentage) => deployment.versions.some(
  version => version.version_id === versionId && version.percentage === percentage,
);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function rollout(step, env, request = fetch, wait = sleep, now = Date.now) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  const candidate = env.CANDIDATE_VERSION;
  const run = env.GITHUB_RUN_ID + '/' + env.GITHUB_RUN_ATTEMPT;
  assert(/^[a-f0-9]{32}$/.test(account ?? '') && token, 'Cloudflare-Zugang fehlt.');
  assert(uuid.test(candidate ?? '') && /^\d+\/\d+$/.test(run), 'Versions-ID oder GitHub-Lauf fehlt.');
  const statePath = join(env.RUNNER_TEMP, 'releaseflow-rollout.json');
  const demo = new URL(env.DEMO_URL);
  assert(demo.protocol === 'https:' && demo.hostname.startsWith(worker + '.') &&
    demo.hostname.endsWith('.workers.dev') && demo.origin === env.DEMO_URL, 'Ungültige Demo-Adresse.');
  const cloudflare = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + worker + '/deployments';
  const identity = { version: env.RELEASE_TAG, commit: env.RELEASE_COMMIT };
  assert(/^v\d+\.\d+\.\d+$/.test(identity.version ?? '') && commitHash.test(identity.commit ?? ''),
    'Git-Tag oder Commit der Version fehlt.');

  const marker = operation => 'ReleaseFlow ' + run + ' ' + operation;
  async function record(state) {
    const pending = statePath + '.next';
    await writeFile(pending, JSON.stringify(state));
    await rename(pending, statePath);
  }
  const summary = message => appendFile(env.GITHUB_STEP_SUMMARY, '\n' + message + '\n');

  async function readState() {
    try {
      const state = JSON.parse(await readFile(statePath, 'utf8'));
      assert(state.run === run && state.candidate === candidate && uuid.test(state.stableDeployment) && uuid.test(state.stable),
        'Gespeicherte Daten gehören nicht zu diesem Release.');
      return state;
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async function cloudRequest(body) {
    const response = await request(cloudflare, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json().catch(() => null);
    assert(response.ok && data?.success === true, 'Cloudflare hat die Bereitstellungsanfrage abgelehnt (HTTP ' + response.status + ').');
    return data.result;
  }

  async function active() {
    const deployment = (await cloudRequest())?.deployments?.[0];
    assert(deployment && uuid.test(deployment.id ?? '') && Array.isArray(deployment.versions),
      'Cloudflare meldet kein aktives Deployment.');
    return deployment;
  }

  async function deploy(operation, versions) {
    const result = await cloudRequest({ strategy: 'percentage', versions, annotations: { 'workers/message': marker(operation) } });
    assert(uuid.test(result?.id ?? ''), 'Cloudflare hat die neue Deployment-ID nicht bestätigt.');
    return result.id;
  }

  function owns(deployment, operation) {
    return deployment.annotations?.['workers/message'] === marker(operation);
  }

  async function waitForDeployment(expected, previous) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const live = await active();
      if (live.id === expected) return live;
      assert(live.id === previous, 'Ein anderes Cloudflare-Deployment ist inzwischen aktiv.');
      await wait(1500);
    }
    throw new Error('Das neue Cloudflare-Deployment ist noch nicht bestätigt.');
  }

  async function probe(url) {
    const options = {
      headers: { 'Cloudflare-Workers-Version-Key': randomUUID(), 'Cache-Control': 'no-cache', 'User-Agent': 'ReleaseFlow release check' },
      redirect: 'error',
    };
    const [health, version] = await Promise.all(['/health', '/api/version'].map(path =>
      request(url.origin + path, { ...options, signal: AbortSignal.timeout(5000) })));
    assert(health.ok && await health.text() === 'OK' && version.ok, 'Die Versions-API oder der Healthcheck meldet einen Fehler.');
    const data = await version.json();
    assert(data?.app === worker && data.status === 'ok' && /^v\d+\.\d+\.\d+$/.test(data.version) &&
      commitHash.test(data.commit ?? ''), 'Die Demo meldet keine gültige Version.');
    return { version: data.version, commit: data.commit };
  }

  const isSame = (observed, expected) => observed.version === expected.version && observed.commit === expected.commit;

  async function confirm(url, expected, message) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const observed = await probe(url).catch(() => null);
      if (observed && isSame(observed, expected)) return;
      if (attempt < 9) await wait(2500);
    }
    throw new Error(message);
  }

  async function captureBaseline() {
    const previous = await active();
    assert(previous.versions.length === 1 && previous.versions[0].percentage === 100 &&
      uuid.test(previous.versions[0].version_id), 'Starte diesen Release mit genau einer stabilen Version bei 100 %.');
    const stableIdentity = await probe(demo);
    const state = { run, candidate, stable: previous.versions[0].version_id, stableDeployment: previous.id, stableIdentity };
    await record(state);
    return state;
  }

  const singleVersion = version => [{ version_id: version, percentage: 100 }];

  if (step === 'split') {
    const state = await captureBaseline();
    assert(!isSame(state.stableIdentity, identity), 'Die gewählte Version ist bereits aktiv. Wähle eine andere Version für den Canary-Test.');
    assert((await active()).id === state.stableDeployment, 'Das stabile Cloudflare-Deployment hat sich vor dem Start geändert.');
    const splitId = await deploy('canary', [{ version_id: state.stable, percentage: 90 }, { version_id: candidate, percentage: 10 }]);
    const live = await waitForDeployment(splitId, state.stableDeployment);
    assert(live.versions.length === 2 && means(live, state.stable, 90) && means(live, candidate, 10),
      'Cloudflare hat die Verteilung 90 % / 10 % nicht bestätigt.');
    await record({ ...state, splitId });
    await summary('Cloudflare bestätigt 90 % Traffic für die stabile Version und 10 % für die neue Version.');
    return;
  }

  if (step === 'preview') {
    const state = await captureBaseline();
    const host = candidate.slice(0, 8) + '-' + demo.host;
    assert(env.PREVIEW_URL === 'https://' + host || env.PREVIEW_URL === 'https://' + host + '/',
      'Für diese Version fehlt eine Cloudflare-Vorschau-Adresse. Der öffentliche Traffic bleibt bei der bisherigen Version.');
    await confirm(new URL(env.PREVIEW_URL), identity, 'Die Vorschau liefert die erwartete Version nicht. Die bisherige Version bleibt aktiv.');
    await record({ ...state, checked: 'preview' });
    await summary('Cloudflare-Vorschau von ' + identity.version + ' geprüft. Der öffentliche Traffic bleibt bis zur Umschaltung bei der stabilen Version.');
    return;
  }

  const state = await readState();
  if (step === 'rollback' && !state) return;
  assert(state, 'Die Daten vom Start dieser Bereitstellung fehlen.');

  if (step === 'observe') {
    const notBefore = now() + holdMs;
    const counts = { stable: 0, candidate: 0 };
    while (true) {
      assert((await active()).id === state.splitId, 'Die Canary-Verteilung wurde zwischenzeitlich geändert.');
      const batch = await Promise.all(Array.from({ length: 10 }, () => probe(demo)));
      for (const observed of batch) {
        if (isSame(observed, identity)) counts.candidate++;
        else if (isSame(observed, state.stableIdentity)) counts.stable++;
        else throw new Error('Eine Canary-Probe hat eine unerwartete Version geliefert.');
      }
      const remaining = notBefore - now();
      if (remaining <= 0) break;
      await wait(Math.min(5000, remaining));
    }
    assert(counts.candidate > 0 && counts.stable > 0, 'Nach 30 Sekunden lag keine gesunde Stichprobe für beide Versionen vor.');
    await record({ ...state, checked: 'canary' });
    await summary('Canary-Prüfung abgeschlossen. Gesunde Stichproben: ' + counts.stable + ' stabil, ' + counts.candidate + ' neu.');
    return;
  }

  if (step === 'promote') {
    assert(state.checked, 'Die Canary- oder Vorschau-Prüfung wurde nicht bestätigt.');
    const previous = state.checked === 'canary' ? state.splitId : state.stableDeployment;
    assert((await active()).id === previous, 'Das Cloudflare-Deployment hat sich vor der Umschaltung geändert.');
    const promotionId = await deploy('promote', singleVersion(candidate));
    const live = await waitForDeployment(promotionId, previous);
    assert(live.versions.length === 1 && means(live, candidate, 100), 'Cloudflare hat 100 % Traffic für die neue Version nicht bestätigt.');
    await record({ ...state, promotionId });
    await summary('Cloudflare bestätigt 100 % Traffic für ' + identity.version + '.');
    return;
  }

  if (step === 'rollback') {
    const live = await active();
    const ownSplit = (live.id === state.splitId || owns(live, 'canary')) && live.versions.length === 2 &&
      means(live, state.stable, 90) && means(live, candidate, 10);
    const ownPromotion = (live.id === state.promotionId || owns(live, 'promote')) && live.versions.length === 1 &&
      means(live, candidate, 100);
    if (!ownSplit && !ownPromotion) {
      await summary('Rückstellung übersprungen. Dieser Lauf besitzt das aktive Cloudflare-Deployment nicht.');
      return;
    }
    const rollbackId = await deploy('rollback', singleVersion(state.stable));
    const restored = await waitForDeployment(rollbackId, live.id);
    assert(restored.versions.length === 1 && means(restored, state.stable, 100), 'Cloudflare hat die Rückstellung nicht bestätigt.');
    await confirm(demo, state.stableIdentity, 'Die öffentliche Demo hat die Rückstellung noch nicht bestätigt.');
    await summary('Rückstellung bestätigt. Die Demo liefert ' + state.stableIdentity.version + ' wieder für 100 % des Traffics aus.');
    return;
  }

  throw new Error('Unbekannter Bereitstellungsschritt.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await rollout(process.argv[2], process.env);
  } catch (error) {
    const message = String(error?.message ?? error).replace(/[\r\n]/g, ' ');
    console.error('::error::' + message);
    process.exitCode = 1;
  }
}
