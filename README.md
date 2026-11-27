# Trinity Persistent Institution

A continuous research organism. Chambers no longer wait for a human to start the next inquiry - standing programs and open questions form a queue, curriculum bias selects the next topic, and each completed chamber seeds the following one.

## Core idea

Promotion is the default. A finished exchange writes an output report, the Archivist ranks programs, and the highest-EV open question becomes the seed of the next chamber. You audit; the institution runs.

## Run

```bash
cd backend && npm install && MOCK=1 npm run dev
curl -X POST localhost:4201/api/institution/tick
```

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/institution/tick` | Auto-seeded chamber from queue |
| GET | `/api/institution/queue` | Current research queue |
| POST | `/api/institution/daemon/start` | Continuous daemon |
| POST | `/api/institution/veto` | Human veto |
| GET | `/api/programs` | Programs ranked by EV |
| GET | `/api/ledger` | Ledger entries |

No single model is authoritative. Certainty is never claimed.
