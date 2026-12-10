import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/index.ts';
import { release } from '../src/releaseMetadata.ts';

const url = 'https://releaseflow-demo.example';
const env = { RELEASE_COMMIT: 'abcd12345ef6' };

test('die Startseite zeigt die Release-Version und den Commit auf Deutsch', async () => {
  const response = worker.fetch(new Request(url), env);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.ok(html.includes('lang="de"'));
  assert.ok(html.includes('Version ' + release.version));
  assert.ok(html.includes(env.RELEASE_COMMIT));
});

test('die Versions-API liefert Metadaten ohne Cache und erlaubt Browserzugriffe', async () => {
  const response = worker.fetch(new Request(url + '/api/version'), env);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await response.json(), {
    app: 'releaseflow-demo',
    version: release.version,
    commit: env.RELEASE_COMMIT,
    status: 'ok',
  });
});

test('der Healthcheck liefert OK ohne Cache', async () => {
  const response = worker.fetch(new Request(url + '/health'), {});

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(await response.text(), 'OK');
});

test('die Versions-API meldet ohne Commit-Bindung null', async () => {
  const response = worker.fetch(new Request(url + '/api/version'), {});

  assert.equal((await response.json()).commit, null);
});
