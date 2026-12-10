import { release } from './releaseMetadata.ts';

type ReleaseBindings = {
  RELEASE_COMMIT?: string;
};

const noCache = { 'Cache-Control': 'no-store' };

export default {
  fetch(request: Request, env: ReleaseBindings): Response {
    if (request.method !== 'GET') {
      return new Response('Methode nicht erlaubt.', {
        status: 405,
        headers: { ...noCache, Allow: 'GET' },
      });
    }

    const rawCommit = env.RELEASE_COMMIT;
    const commit = rawCommit && /^[0-9a-f]{7,40}$/.test(rawCommit) ? rawCommit : null;

    switch (new URL(request.url).pathname) {
      case '/':
        return new Response(renderHome(commit), {
          headers: { ...noCache, 'Content-Type': 'text/html; charset=utf-8' },
        });
      case '/api/version':
        return Response.json(
          { app: release.app, version: release.version, commit, status: 'ok' },
          { headers: { ...noCache, 'Access-Control-Allow-Origin': '*' } },
        );
      case '/health':
        return new Response('OK', { headers: noCache });
      default:
        return new Response('Seite nicht gefunden.', { status: 404, headers: noCache });
    }
  },
};

function renderHome(commit: string | null): string {
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ReleaseFlow Demo</title>
  <style>
    :root {
      --accent: #6b21a8;
      font: 16px/1.5 system-ui, sans-serif;
      color: #172338;
      background: #edf3fa;
    }

    body {
      margin: 0;
      padding: clamp(1rem, 8vw, 5rem) 1rem;
    }

    main {
      max-width: 32rem;
      margin: 0 auto;
      padding: clamp(1.5rem, 5vw, 3rem);
      border: 1px solid #d5e0ed;
      border-radius: 1.25rem;
      background: #fff;
    }

    h1 {
      margin: 0;
      color: var(--accent);
      font-size: clamp(1.75rem, 6vw, 3rem);
      line-height: 1.2;
    }

    dt { font-weight: 600; }
    dd { margin: 0; overflow-wrap: anywhere; }
    a { color: var(--accent); }
    nav { display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; }
  </style>
</head>
<body>
  <main>
    <p>ReleaseFlow Demo</p>
    <h1>Version ${release.version}</h1>
    <p>${release.description}</p>
    <dl>
      <dt>Git-Commit</dt>
      <dd><code>${commit ?? '—'}</code></dd>
    </dl>
    <nav aria-label="Demo-Endpunkte">
      <a href="/api/version">Versionsdaten</a>
      <a href="/health">Healthcheck</a>
    </nav>
  </main>
</body>
</html>`;
}
