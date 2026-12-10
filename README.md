# ReleaseFlow Demo

Der Cloudflare Worker zeigt bei jedem Aufruf die Version, die die Anfrage beantwortet hat. Die Startseite enthält ihr CSS direkt und kann gemeinsam mit der JSON-API für die Vorführung von Canary Deployments genutzt werden.

| Route | Antwort |
|---|---|
| `GET /` | Deutsche Startseite mit Version und Git-Commit |
| `GET /api/version` | JSON mit Anwendung, Version, Commit und Status |
| `GET /health` | `200 OK` |

## Lokal starten

Voraussetzung ist Node.js 24 oder neuer. Wrangler startet einen lokalen Worker auf Port 8787.

```powershell
npm ci
npm run dev
```

Der Git-Commit kann über die Worker-Variable `RELEASE_COMMIT` mitgegeben werden. Ohne diese Variable liefert die API für `commit` den Wert `null`. Die Version stammt aus `package.json`.

```powershell
$releaseCommit = git rev-parse --short=12 HEAD
npm run dev -- --var "RELEASE_COMMIT:$releaseCommit"
```

## Prüfen

```powershell
npm run typecheck
npm test
npm run build
```

## Erstes Deployment

Für die erste Veröffentlichung wird der saubere Arbeitsbaum des Git-Tags `v1.0.0` verwendet.

```powershell
npx wrangler login
$releaseCommit = git rev-parse --short=12 HEAD
npm run deploy -- --var "RELEASE_COMMIT:$releaseCommit"
```

Das Deployment ist überprüft, wenn `/health` an der ausgegebenen Worker-Adresse mit `200 OK` antwortet und `/api/version` die Version `v1.0.0` samt passendem Git-Commit liefert.
