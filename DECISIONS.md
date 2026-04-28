# Decisions & thought process

This document summarizes assumptions, design choices, tradeoffs, and what I would extend given more time. It complements the README and the take-home brief (telemetry ingestion, async view builder, view retrieval).

---

## Assumptions

- There is only **one logical agent** per given `agentId` (no collisions on that identifier).
- The `**servers` array** lists **individual MCP server entries** declared **inside** the config file at `**path`** (the file is the MCP config; `servers` enumerates what that file references).
- `**hash**` is a **fingerprint of that config file's contents** (as in the prompt); the view stores it as authoritative state for sync.
- `**configs[].lastSeenAt`** and the view `**updatedAt**` use **server time** (`new Date()`) when a batch materially changes the view, so `**GET /view`** ordering is coherent with HTTP caching even if agents' clocks drift. Batch `**timestamp**` is still stored on the raw telemetry row as the agent-supplied watermark for audit/debug.

---

## Ordering & concurrency

- After each `**POST**` saves a telemetry row, `**202**` returns before the view is updated: a **per-`agentId` promise chain** serializes `**handleTelemetryEvent`** FIFO so overlapping handlers never mutate the same mutable view snapshot out of order—even under `**Promise.all` parallel uploads** from one agent (see flow test).
- **Pessimistic row locks + one transaction per batch** remain the correctness backstop versus the DB; the pipeline is complementary and avoids emulator quirks from overlapping async work.
- **Cross-instance FIFO** would still require a **partitioned durable queue** (Kafka / RabbitMQ) or an explicit ingest **sequence**.

---

## Meaning of the telemetry stream

- On a `**config_deleted`** event, the path is **removed** from the view; **hash** and **servers** are irrelevant for that event (confirmed by the assignment owner).
- `**config_discovered`** and `**config_updated**` are treated the same for the view: both **upsert** when the path already exists; `**config_discovered`** also **creates** when the path is absent.

---

## Non-obvious dependencies


| Dependency                                  | Why it is here                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **class-validator** / **class-transformer** | Declarative DTO validation at the HTTP boundary; works with Nest's `**ValidationPipe`** (`whitelist`, `forbidNonWhitelisted`) so invalid payloads never hit service code. |
| **pg-mem**                                  | When `**DATABASE=inMemory`**, emulates PostgreSQL so JSONB and the same TypeORM code path work **without Docker**.                                                        |
| **TypeORM `synchronize`**                   | Enabled only when `**NODE_ENV !== 'production'**`. In production you would ship **migrations** and set `**synchronize: false`**.                                          |


---

## Clarifications

- **Crash recovery:** Processing is asynchronous relative to `**202`**; if the process crashes **after** telemetry is inserted but **before** the handler drains the pipeline, `**OnApplicationBootstrap`** replays remaining `**telemetry**` rows (best-effort recovery). A durable **outbox / queue** would be the production analogue.
- `**VIEW_KEEP_HISTORY` semantics:** After publishing a new view snapshot at version **V**, rows for that agent with `**version` strictly less than `V - keepHistory`** are deleted. With default `**keepHistory` of 1**, once **V ≥ 2** you typically retain **two** rows (**V−1** and **V**). Larger values retain more historical snapshots for debugging.

---

## Tech stack

- **NestJS** — familiar production shape for HTTP + DI + modules.
- **TypeORM + PostgreSQL** for persistence.

To avoid overcomplicating setup, there are **no checked-in migration files**; local dev defaults to `**DATABASE=inMemory`**.

---

## View update logic (mental model)

- **Create (path absent):** `**config_deleted`** creates nothing; any other event inserts a `**configs**` row with `**hash**`, `**servers**`, `**lastSeenAt**`.
- **Upsert (path exists):** if `**hash`** and `**servers**` are unchanged versus the view, skip (idempotent batch); otherwise update `**hash**`, `**servers**`, `**lastSeenAt**`.
- **Delete (`config_deleted`):** remove that `**path`** if present.

---

## View history (`keepHistory`)

The configuration `**view.keepHistory**` defaults to `**1**`. Keeping prior versions is primarily for debugging and hypothetical roll-forward inspection; `**GET /agents/:agentId/view**` always returns **only** the latest snapshot. I did not add `**GET …/history`** — that would belong in a product follow-up alongside operator tooling.

---

## Conditional GET (`ETag`, `304`)

- Responses include `**ETag**` of the form `**W/"v<version>"**` and `**Last-Modified**` from `**updatedAt**`.
- If the client sends `**If-None-Match**` matching `**ETag**`, respond `**304**` ( `**If-Modified-Since**` is ignored when `**If-None-Match**` is present, per HTTP semantics).
- If `**If-None-Match**` is absent, `**If-Modified-Since**` is evaluated with **second-precision** rounding.

---

## Idempotency gap

Duplicates of the **same ingest payload** (retries without an idempotency key) still insert **new telemetry rows** and can re-trigger effects (e.g. repeating `**config_deleted`** is a harmless no-op, but wastes work). Production would expose `**Idempotency-Key**` per batch or reuse a deterministic hash of `**(agentId, batch)**`.

---

## Tradeoffs & what I would do with more time

I did not want to **overcomplicate** deployment while still grounding the design in real constraints.

### At higher scale (many instances)

- **Distributed lock** + **Kafka / RabbitMQ** with **per-agent partition key** — durable ingestion, ordered processing per `**agentId`**, horizontal scaling of consumers.
- **Sweeper** on stuck `**telemetry`** rows (same idea as startup replay but continuous).

---

## AI coding assistant usage

An AI coding assistant was used to **accelerate scaffolding**, **wire dependencies**, **author the flow test and unit tests**, **polish README / DECISIONS wording**, add logging and perform a code review. Core domain choices and tradeoffs above remain mine.