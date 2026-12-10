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

Das Basisrelease ist unter [ReleaseFlow Demo](https://releaseflow-demo.i-rudenko108.workers.dev/) erreichbar. Der Tag `v1.0.0` zeigt auf Commit `1c1f45d22b99`. Das erste Cloudflare-Deployment verwendet die Worker-Version `e4974ed5-4228-4f00-88a0-ae8ab2ff2858`.

## GitHub Actions

**Demo-Worker prüfen** startet auf Pushes und Pull Requests für `main`. Der Lauf prüft TypeScript, führt die Tests aus und erstellt einen lokalen Wrangler-Build.

**Demo-Worker veröffentlichen** wird in GitHub manuell vom Branch `main` mit einem Git-Tag gestartet. Der Lauf prüft und baut den Commit dieses Tags. `upload-only` legt eine neue Worker-Version für eine spätere Aktivierung an. `deploy-big-bang` aktiviert den Release für den gesamten Traffic und prüft die öffentlich erreichbare Version.

Der Release-Workflow verwendet das GitHub-Secret `CLOUDFLARE_API_TOKEN` und die Actions-Variable `CLOUDFLARE_ACCOUNT_ID` aus `releaseflow-demo`. Das Laufprotokoll verbindet Git-Tag, Commit und Cloudflare-Version-ID.
