# Telemetry ingestion & view API

Small NestJS service: agents **POST** telemetry batches (`/agents/:agentId/sync`), the service **persists** them and **updates a materialized view** asynchronously, then agents **GET** the current view (`/agents/:agentId/view`). Typed with TypeScript; persistence via TypeORM (PostgreSQL or in-memory Postgres via **pg-mem**).

`GET /agents/:agentId/view` emits **weak ETags** (`W/"v<version>"`), **Last-Modified**, and honours **If-None-Match** / **If-Modified-Since** (**304 Not Modified** when unchanged).

**Suggested reading:** [DECISIONS.md](./DECISIONS.md) for assumptions, dependency rationale, tradeoffs, and what would change at scale.

## Requirements

- Node 20+ (uses global `fetch` in the flow script)
- Yarn or npm

## Configuration

| Variable            | Purpose                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`              | HTTP port (default **3005**)                                                                                                            |
| `DATABASE`          | Connection URL, or `inMemory` for ephemeral **pg-mem** (default in `.env.example`)                                                       |
| `VIEW_KEEP_HISTORY` | How many prior view snapshots to retain per agent after each update (default **1**). See [DECISIONS.md](./DECISIONS.md).              |
| `NODE_ENV`          | **`production`** disables TypeORM schema sync (`synchronize`); use migrations in real deployments — see DECISIONS.                   |

## Run

```bash
yarn install
# optional: copy .env.example to .env
yarn start:dev
```

Server listens on `http://localhost:3005` unless `PORT` is set.

## Test

```bash
yarn test          # unit tests (Jest, no server)
```

With the **server running** (see Run):

```bash
yarn test:flow     # scripted HTTP flow against the live API
```

## Flow test (automated)

The flow script defaults to `http://127.0.0.1:3005` (IPv4) so it matches the server on typical Windows setups; `localhost` can resolve to IPv6 and produce `ECONNREFUSED` even when the app is listening. Override if needed:

```bash
FLOW_TEST_BASE=http://localhost:3005 yarn test:flow
```

The script walks **create → update → delete** for one agent, proves **isolation** with a second `agentId`, verifies **conditional GET** (captures **ETag**, requests again with **If-None-Match**, expects **304**), sends a **large telemetry batch** to a third agent, then issues **ten `POST /sync` requests in parallel** (`Promise.all`) for distinct paths on a fourth agent and asserts the view ends up with all ten configs.

**Important:** the flow test expects a clean database state (fresh `DATABASE=inMemory` or empty tables).

## Architecture (short)

1. **Ingest:** `POST /agents/:agentId/sync` validates the payload (`class-validator`), maps it to a telemetry row, **saves** it, returns **202**, and emits an in-process event.
2. **Process:** An async handler loads that row under a **transaction**, **locks** the latest view row for the agent, applies the batch (discover / update / delete rules in [Telemetry.service.ts](./src/Agents/Services/Telemetry.service.ts)), appends a new view **version** when changed, trims old versions per `VIEW_KEEP_HISTORY`, then **deletes** the telemetry row.
3. **Read:** `GET /agents/:agentId/view` returns the latest snapshot (or creates an empty **version 0** row) with caching headers.

**Concurrency:** pessimistic locks + transactions serialize **writes** per `agentId`. The `@nestjs/event-emitter` dispatcher does **not** guarantee FIFO ordering of batches under concurrent HTTP; only exclusion is promised (see DECISIONS). Event delivery is **in-process** (not durable across crashes); replay on bootstrap covers orphan rows after crash — see DECISIONS for a production-shaped alternative.

## Demonstration (curl, step by step)

The sequence matches `scripts/flow-test.mjs`: **flow-agent-a** for create/update/delete, **flow-agent-b** for isolation and **conditional GET**, plus bulk/rapid batches. Use the same `PORT` as your server (default **3005**). Replace `TS` with a fresh ISO timestamp per request (e.g. `date -u +"%Y-%m-%dT%H:%M:%SZ"`).

### Step 1 — Discover a config (create)

**Request**

```bash
curl -sS -X POST "http://localhost:3005/agents/flow-agent-a/sync" \
  -H "content-type: application/json" \
  -d "{\"timestamp\":\"TS\",\"telemetry\":[{\"type\":\"config_discovered\",\"path\":\"/tmp/flow-demo/app.json\",\"hash\":\"hash-create-a\",\"servers\":[\"content-v1\"]}]}"
```

Expect **202 Accepted** (empty body).

**View**

```bash
curl -sS -D - "http://localhost:3005/agents/flow-agent-a/view" -o /dev/null
curl -sS "http://localhost:3005/agents/flow-agent-a/view"
```

You should see `version` increment (e.g. **1** on first real change), `configs` with one object: path `/tmp/flow-demo/app.json`, `hash` **hash-create-a**, and `servers` **["content-v1"]**.

### Step 2 — Same path, new hash (update)

**Request**

```bash
curl -sS -X POST "http://localhost:3005/agents/flow-agent-a/sync" \
  -H "content-type: application/json" \
  -d "{\"timestamp\":\"TS\",\"telemetry\":[{\"type\":\"config_discovered\",\"path\":\"/tmp/flow-demo/app.json\",\"hash\":\"hash-updated-a\",\"servers\":[\"content-v2\",\"extra-meta\"]}]}"
```

**View**

```bash
curl -sS "http://localhost:3005/agents/flow-agent-a/view"
```

`version` increases; the same path now has **hash-updated-a** and **content-v2** / **extra-meta** in `servers`. `updatedAt` moves forward.

### Step 3 — Delete the path

**Request**

```bash
curl -sS -X POST "http://localhost:3005/agents/flow-agent-a/sync" \
  -H "content-type: application/json" \
  -d "{\"timestamp\":\"TS\",\"telemetry\":[{\"type\":\"config_deleted\",\"path\":\"/tmp/flow-demo/app.json\"}]}"
```

**View**

```bash
curl -sS "http://localhost:3005/agents/flow-agent-a/view"
```

`configs` becomes **[]**; `version` still advances when the delete applies.

### Step 4 — Second agent (isolation)

**Request (agent B)**

```bash
curl -sS -X POST "http://localhost:3005/agents/flow-agent-b/sync" \
  -H "content-type: application/json" \
  -d "{\"timestamp\":\"TS\",\"telemetry\":[{\"type\":\"config_discovered\",\"path\":\"/tmp/flow-demo/b-only.json\",\"hash\":\"hash-b\",\"servers\":[\"b-content\"]}]}"
```

**Views**

```bash
curl -sS "http://localhost:3005/agents/flow-agent-b/view"
curl -sS "http://localhost:3005/agents/flow-agent-a/view"
```

**flow-agent-b** shows **b-only.json**; **flow-agent-a** stays **empty**—views are keyed by `agentId`.

### Step 5 — Conditional GET (ETag)

After agent B has a stable view, run `curl -v` once and note the **`ETag:`** header (e.g. `W/"v1"`). Repeat the request sending that header back:

```bash
curl -sS -o NUL -w "HTTP %{http_code}\n" -H "If-None-Match: W/\"v1\"" "http://localhost:3005/agents/flow-agent-b/view"
```

(On Linux/macOS use `-o /dev/null` instead of `-o NUL`.) Substitute **`W/\"v1\"`** for the **`ETag`** you actually received.)

Expect **`HTTP 304`** and an empty response body.

### Step 6 — Bulk batch (third agent)

Same idea as `flow-agent-bulk` in the flow script: `POST .../agents/flow-agent-bulk/sync` with a `telemetry` array of many `config_discovered` events (different paths), then `GET .../view` and confirm `configs` length matches.

## License

UNLICENSED (private take-home).
