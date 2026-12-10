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

Die aktive Version steht unter [ReleaseFlow Demo](https://releaseflow-demo.i-rudenko108.workers.dev/api/version) bereit. Der Tag `v1.0.0` des Basisrelease zeigt auf Commit `1c1f45d22b99`. Das erste Cloudflare-Deployment verwendete die Worker-Version `e4974ed5-4228-4f00-88a0-ae8ab2ff2858`.

## GitHub Actions

**Demo-Worker prüfen** startet auf Pushes und Pull Requests für `main`. Der Lauf prüft TypeScript, führt die Tests aus und erstellt einen lokalen Wrangler-Build.

**Demo-Worker veröffentlichen** lässt sich in GitHub oder aus ReleaseFlow vom Branch `main` mit einem Git-Tag starten. Der Lauf prüft und baut den Commit dieses Tags.

| Aktion | Ablauf |
|---|---|
| `upload-only` | Neue Version für eine spätere Aktivierung hochladen. |
| `deploy-big-bang` | Neue Version direkt für den gesamten Traffic aktivieren und öffentlich prüfen. |
| `deploy-canary` | 90 % des Traffics bei der stabilen Version lassen, die neue Version mindestens 30 Sekunden bei 10 % prüfen und bei Erfolg auf 100 % umschalten. |
| `deploy-blue-green` | Neue Version über ihre Cloudflare-Vorschau prüfen. Nach erfolgreicher Prüfung den gesamten öffentlichen Traffic auf die neue Version umschalten. |

Beim Canary müssen gesunde Antworten von beiden Versionen vorliegen. Schlägt eine Prüfung fehl, versucht der Lauf, sein eigenes aktives Deployment auf die vorherige stabile Version zurückzustellen. Blue-Green nutzt die Versionsvorschau desselben Workers. Rolling setzt einzeln austauschbare Instanzen voraus. Bei diesem Demo-Worker verwaltet Cloudflare die Instanzen automatisch.

Der Release-Workflow verwendet das GitHub-Secret `CLOUDFLARE_API_TOKEN` und die Actions-Variable `CLOUDFLARE_ACCOUNT_ID` aus `releaseflow-demo`. Das Laufprotokoll verbindet Git-Tag, Commit und Cloudflare-Version-ID.

## Canary und Rollback

Der Test vom 10.12.2026 lief auf dem öffentlichen Demo-Worker. Cloudflare meldete für jedes Deployment die konfigurierten Anteile. Die Spalten mit Antworten zählen die Versionen aus den erfolgreichen Aufrufen von `/api/version`. Die gemessenen Anteile schwanken je nach Stichprobe.

| Git-Tag | Git-Commit | Cloudflare-Version-ID |
| --- | --- | --- |
| `v1.1.0` | `52c30d1e376a` | `6200c1a3-30f3-4f1b-83ff-ac6b73adf660` |
| `v1.2.0` | `e3256634b9f0` | `0c71f257-888c-4ba4-9855-41db190dc458` |

| Schritt | Traffic v1.1.0 / v1.2.0 | Antworten v1.1.0 | Antworten v1.2.0 | Cloudflare-Deployment-ID |
| --- | --- | ---: | ---: | --- |
| 90/10 | 90 % / 10 % | 57 | 3 | `d6948754-52ca-45d7-b7ff-4b5cc9e46eaf` |
| 50/50 | 50 % / 50 % | 37 | 23 | `82b1d93c-bf4b-48c4-8334-8010b951bf72` |
| 0/100 | 0 % / 100 % | 0 | 30 | `1e48307e-edb5-4362-896a-ae17ce510096` |
| Rollback | 100 % / 0 % | 1 | 0 | `7c980fbe-c4b5-4d5c-acd7-32a9e3aed752` |

Nach dem Rollback lieferte `/api/version` die stabile Version `v1.1.0` mit dem zugehörigen Git-Commit. `/health` antwortete mit `OK`. Nach lokalen Netzwerk-Zeitüberschreitungen bei den ersten Messversuchen wurde die vollständige Messung mit `curl` durchgeführt.

Die folgenden Wrangler-Befehle setzen die vier aufgezeichneten Zustände. Der Status und die öffentliche API können nach jeder Umstellung geprüft werden.

```powershell
$stable = '6200c1a3-30f3-4f1b-83ff-ac6b73adf660'
$candidate = '0c71f257-888c-4ba4-9855-41db190dc458'
npx wrangler versions deploy "$stable@90" "$candidate@10" --yes --message "ReleaseFlow Canary 90/10"
npx wrangler versions deploy "$stable@50" "$candidate@50" --yes --message "ReleaseFlow Canary 50/50"
npx wrangler versions deploy "$candidate@100" --yes --message "ReleaseFlow Canary 0/100"
npx wrangler rollback "$stable" --yes --message "ReleaseFlow Rollback v1.1.0"
npx wrangler deployments status --json
curl.exe --fail --silent https://releaseflow-demo.i-rudenko108.workers.dev/api/version
```
