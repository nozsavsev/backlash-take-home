import type { TelemetryEntryEntity } from '../Models/Telemetry/Telemetry.entity';
import { ViewEntity, ViewConfigEntity } from '../Models/View/View.entity';
import { applyTelemetryBatch } from './Telemetry.service';

function entry(
  type: TelemetryEntryEntity['type'],
  path: string,
  overrides: Partial<Pick<TelemetryEntryEntity, 'hash' | 'servers'>> = {},
): TelemetryEntryEntity {
  return {
    type,
    path,
    hash: overrides.hash ?? 'h',
    servers: overrides.servers ?? [],
  };
}

describe('applyTelemetryBatch', () => {
  const t0 = new Date('2026-04-01T00:00:00.000Z');

  function baseView(viewConfigs: ViewConfigEntity[] = []): ViewEntity {
    const v = new ViewEntity();
    v.agentId = 'agent';
    v.version = 1;
    v.updatedAt = t0;
    v.configs = viewConfigs.map((c) => ({ ...c }));
    return v;
  }

  it('creates row on config_discovered for unknown path', () => {
    const view = baseView([]);
    const now = new Date();
    expect(
      applyTelemetryBatch(
        view,
        [entry('config_discovered', '/a', { hash: 'h1', servers: ['s'] })],
        now,
      ),
    ).toBe(true);
    expect(view.configs.length).toBe(1);
    expect(view.configs[0]?.hash).toBe('h1');
    expect(view.configs[0]?.lastSeenAt).toBe(now);
  });

  it('creates row on config_updated when path absent', () => {
    const view = baseView([]);
    const now = new Date();
    expect(
      applyTelemetryBatch(
        view,
        [entry('config_updated', '/b', { hash: 'h2' })],
        now,
      ),
    ).toBe(true);
    expect(view.configs.length).toBe(1);
    expect(view.configs[0]?.path).toBe('/b');
  });

  it('no-op when hash and servers match on upsert', () => {
    const view = baseView([
      {
        path: '/a',
        hash: 'same',
        servers: ['x'],
        lastSeenAt: t0,
      },
    ]);
    const now = new Date('2026-05-01T00:00:00Z');
    expect(
      applyTelemetryBatch(
        view,
        [entry('config_discovered', '/a', { hash: 'same', servers: ['x'] })],
        now,
      ),
    ).toBe(false);
  });

  it('updates when hash differs', () => {
    const view = baseView([
      { path: '/a', hash: 'old', servers: [], lastSeenAt: t0 },
    ]);
    const now = new Date();
    expect(
      applyTelemetryBatch(
        view,
        [entry('config_updated', '/a', { hash: 'new' })],
        now,
      ),
    ).toBe(true);
    expect(view.configs[0]?.hash).toBe('new');
    expect(view.configs[0]?.lastSeenAt).toBe(now);
  });

  it('updates when servers differ', () => {
    const view = baseView([
      { path: '/a', hash: 'h', servers: ['a'], lastSeenAt: t0 },
    ]);
    expect(
      applyTelemetryBatch(
        view,
        [entry('config_discovered', '/a', { hash: 'h', servers: ['b'] })],
        new Date(),
      ),
    ).toBe(true);
    expect(view.configs[0]?.servers).toEqual(['b']);
  });

  it('delete removes existing path', () => {
    const view = baseView([
      { path: '/a', hash: 'h', servers: [], lastSeenAt: t0 },
    ]);
    expect(
      applyTelemetryBatch(
        view,
        [{ type: 'config_deleted', path: '/a', hash: '', servers: [] }],
        new Date(),
      ),
    ).toBe(true);
    expect(view.configs.length).toBe(0);
  });

  it('delete missing path is no-op', () => {
    const view = baseView([]);
    expect(
      applyTelemetryBatch(
        view,
        [{ type: 'config_deleted', path: '/gone', hash: '', servers: [] }],
        new Date(),
      ),
    ).toBe(false);
  });

  it('delete then discover same path in one batch preserves final state', () => {
    const view = baseView([
      { path: '/a', hash: 'one', servers: [], lastSeenAt: t0 },
    ]);
    const now = new Date();
    const batched: TelemetryEntryEntity[] = [
      { type: 'config_deleted', path: '/a', hash: '', servers: [] },
      entry('config_discovered', '/a', { hash: 'two', servers: ['mcp'] }),
    ];
    applyTelemetryBatch(view, batched, now);
    expect(view.configs.length).toBe(1);
    expect(view.configs[0]?.hash).toBe('two');
    expect(view.configs[0]?.servers).toEqual(['mcp']);
  });
});
