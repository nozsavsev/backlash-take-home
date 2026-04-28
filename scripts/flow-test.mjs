/**
 * End-to-end flow against a running API (default http://127.0.0.1:3005).
 * Exercises create → update → delete, isolation, bulk batch, parallel POST/sync,
 * conditional GET (ETag + 304).
 *
 * Usage: start the server, then: yarn test:flow
 * Optional: FLOW_TEST_BASE=http://localhost:3005 yarn test:flow
 *
 * Default host is 127.0.0.1 (not localhost) so Node fetch hits IPv4; on Windows,
 * localhost → ::1 with a server on IPv4-only often yields ECONNREFUSED.
 */

const BASE = process.env.FLOW_TEST_BASE ?? 'http://127.0.0.1:3005';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postSync(agentId, payload) {
  const url = `${BASE}/agents/${encodeURIComponent(agentId)}/sync`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status !== 202) {
    const t = await res.text();
    throw new Error(`POST sync expected 202, got ${res.status}: ${t}`);
  }
}

async function getView(agentId) {
  const url = `${BASE}/agents/${encodeURIComponent(agentId)}/view`;
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
  });
  const text = await res.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return {
    status: res.status,
    body,
    etag: res.headers.get('etag'),
    lastModified: res.headers.get('last-modified'),
  };
}

function snapshotKey(viewBody) {
  if (!viewBody || typeof viewBody !== 'object') return '';
  return JSON.stringify({
    v: viewBody.version,
    cfg: viewBody.configs,
  });
}

async function waitForViewChange(agentId, previousKey, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { body } = await getView(agentId);
    const k = snapshotKey(body);
    if (k !== previousKey) return body;
    await sleep(75);
  }
  throw new Error(
    `Timeout waiting for view update (${agentId}); last: ${previousKey}`,
  );
}

function assert(cond, msg) {
  if (!cond) {
    console.error('Assertion failed:', msg);
    process.exit(1);
  }
}

function ts() {
  return new Date().toISOString();
}

async function main() {
  console.log('Flow test against', BASE);

  // --- Agent A: create → update → delete
  const agentA = 'flow-agent-a';
  let { body: v0 } = await getView(agentA);
  const key0 = snapshotKey(v0);

  await postSync(agentA, {
    timestamp: ts(),
    telemetry: [
      {
        type: 'config_discovered',
        path: '/tmp/flow-demo/app.json',
        hash: 'hash-create-a',
        servers: ['content-v1'],
      },
    ],
  });

  let viewA = await waitForViewChange(agentA, key0);
  assert(viewA.configs.length === 1, 'A: one config after discover');
  assert(viewA.configs[0].hash === 'hash-create-a', 'A: initial hash');

  const key1 = snapshotKey(viewA);
  await postSync(agentA, {
    timestamp: ts(),
    telemetry: [
      {
        type: 'config_discovered',
        path: '/tmp/flow-demo/app.json',
        hash: 'hash-updated-a',
        servers: ['content-v2', 'extra-meta'],
      },
    ],
  });
  viewA = await waitForViewChange(agentA, key1);
  assert(viewA.configs[0].hash === 'hash-updated-a', 'A: hash after update');
  assert(
    viewA.configs[0].servers.join(',') === 'content-v2,extra-meta',
    'A: servers after update',
  );

  const key2 = snapshotKey(viewA);
  await postSync(agentA, {
    timestamp: ts(),
    telemetry: [
      {
        type: 'config_deleted',
        path: '/tmp/flow-demo/app.json',
      },
    ],
  });
  viewA = await waitForViewChange(agentA, key2);
  assert(viewA.configs.length === 0, 'A: empty after delete');

  // --- Agent B: isolation (should not see A's paths)
  const agentB = 'flow-agent-b';
  const { body: vb0 } = await getView(agentB);
  const keyB0 = snapshotKey(vb0);

  await postSync(agentB, {
    timestamp: ts(),
    telemetry: [
      {
        type: 'config_discovered',
        path: '/tmp/flow-demo/b-only.json',
        hash: 'hash-b',
        servers: ['b-content'],
      },
    ],
  });
  const viewB = await waitForViewChange(agentB, keyB0);
  assert(viewB.configs.length === 1, 'B: one config');
  assert(viewB.configs[0].path === '/tmp/flow-demo/b-only.json', 'B path');

  const checkA = await getView(agentA);
  assert(
    checkA.body.configs.length === 0,
    'A still empty while B has data',
  );

  // --- Conditional GET on /view (ETag → 304 when unchanged)
  const urlB = `${BASE}/agents/${encodeURIComponent(agentB)}/view`;
  const fresh = await fetch(urlB);
  assert(fresh.ok, 'GET view agent B OK');
  const etag = fresh.headers.get('etag');
  assert(etag?.startsWith('W/'), 'expected weak ETag on view');
  const cond = await fetch(urlB, {
    headers: { 'if-none-match': etag },
  });
  assert(
    cond.status === 304,
    `conditional GET expected 304, got ${cond.status}`,
  );
  assert(
    (await cond.text()).length === 0,
    '304 response should have empty body',
  );

  // --- Bulk metadata on a third agent
  const agentBulk = 'flow-agent-bulk';
  const { body: bulk0 } = await getView(agentBulk);
  const keyBulk0 = snapshotKey(bulk0);
  const many = Array.from({ length: 28 }, (_, i) => ({
    type: 'config_discovered',
    path: `/tmp/flow-demo/bulk/config-${i}.json`,
    hash: `hash-bulk-${i}`,
    servers: [`shard-${i % 5}`, `tag-${i}`],
  }));

  await postSync(agentBulk, {
    timestamp: ts(),
    telemetry: many,
  });
  const viewBulk = await waitForViewChange(agentBulk, keyBulk0);
  assert(viewBulk.configs.length === 28, 'bulk: all paths present');

  // --- Parallel POSTs: distinct paths concurrently
  const agentRapid = 'flow-agent-rapid';
  const { body: rapidBefore } = await getView(agentRapid);
  const keyRapidBefore = snapshotKey(rapidBefore);

  const rapidCount = 10;
  /** Concurrent POST/syncs; server serializes processing per agentId (promise chain + DB locks). */
  await Promise.all(
    Array.from({ length: rapidCount }, (_, i) =>
      postSync(agentRapid, {
        timestamp: ts(),
        telemetry: [
          {
            type: 'config_discovered',
            path: `/tmp/flow-demo/rapid/item-${i}.json`,
            hash: `rapid-hash-${i}`,
            servers: [`rapid-meta-${i}`, 'concurrent-batch'],
          },
        ],
      }),
    ),
  );
  await sleep(750);

  const rapidDeadline = Date.now() + 90000;
  let viewRapid = rapidBefore;
  while (Date.now() < rapidDeadline) {
    const { body } = await getView(agentRapid);
    viewRapid = body;
    const k = snapshotKey(body);
    if (
      body?.configs?.length === rapidCount &&
      k !== keyRapidBefore
    ) {
      const paths = new Set(body.configs.map((c) => c.path));
      let allPresent = true;
      for (let i = 0; i < rapidCount; i++) {
        if (!paths.has(`/tmp/flow-demo/rapid/item-${i}.json`)) {
          allPresent = false;
          break;
        }
      }
      if (allPresent) break;
    }
    await sleep(80);
  }

  assert(
    viewRapid?.configs?.length === rapidCount,
    `rapid: expected ${rapidCount} configs, got ${viewRapid?.configs?.length ?? 0}`,
  );
  for (let i = 0; i < rapidCount; i++) {
    const path = `/tmp/flow-demo/rapid/item-${i}.json`;
    const cfg = viewRapid.configs.find((c) => c.path === path);
    assert(cfg, `rapid: missing ${path}`);
    assert(
      cfg.hash === `rapid-hash-${i}`,
      `rapid: wrong hash for ${path}`,
    );
    assert(
      cfg.servers?.includes(`rapid-meta-${i}`),
      `rapid: wrong servers for ${path}`,
    );
  }

  console.log('All flow checks passed.');
}

main().catch((e) => {
  const code = e?.cause?.code ?? e?.code;
  if (code === 'ECONNREFUSED') {
    console.error(
      'Connection refused — nothing accepted the request at',
      BASE + '.',
      '\n  • Confirm the server log shows the same port (default PORT=3005, see main.ts).',
      '\n  • If the server is on another port: FLOW_TEST_BASE=http://127.0.0.1:<port> yarn test:flow',
      '\n  • On Windows, if you set FLOW_TEST_BASE with localhost and it still fails, try 127.0.0.1.',
    );
  }
  console.error(e);
  process.exit(1);
});
