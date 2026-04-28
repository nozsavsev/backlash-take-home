import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { IngestTelemetryDto } from '../Models/Telemetry/ingest-telemetry.dto';
import {
  TelemetryEntity,
  type TelemetryEntryEntity,
} from '../Models/Telemetry/Telemetry.entity';
import { ViewEntity } from '../Models/View/View.entity';
import { TelemetryRepository } from '../Repositories/Telemetry.repository';
import { ViewService } from './View.service';

export type TelemetryEventPayload = { id: number };

/** Exported for unit tests — applies one persisted batch onto the mutable view snapshot. */
export function sameStringArrays(
  a: string[] | undefined,
  b: string[] | undefined,
): boolean {
  const aa = a ?? [];
  const bb = b ?? [];
  if (aa.length !== bb.length) return false;
  return aa.every((v, i) => v === bb[i]);
}

export function applyTelemetryBatch(
  view: ViewEntity,
  entries: TelemetryEntryEntity[],
  now: Date,
): boolean {
  let changesDetected = false;

  for (const tConfig of entries) {
    const wConfig = view.configs.find((c) => c.path === tConfig.path);

    // create when path absent and event is upsert-ish
    if (!wConfig && tConfig.type !== 'config_deleted') {
      changesDetected = true;
      view.configs.push({
        path: tConfig.path,
        hash: tConfig.hash,
        servers: [...(tConfig.servers ?? [])],
        lastSeenAt: now,
      });
      continue;
    }

    switch (tConfig.type) {
      case 'config_deleted': {
        if (!wConfig) break;
        changesDetected = true;
        view.configs = view.configs.filter((c) => c.path !== tConfig.path);
        break;
      }
      case 'config_discovered':
      case 'config_updated': {
        if (!wConfig) break;
        if (
          wConfig.hash === tConfig.hash &&
          sameStringArrays(wConfig.servers, tConfig.servers)
        ) {
          break;
        }
        changesDetected = true;
        wConfig.hash = tConfig.hash;
        wConfig.servers = [...(tConfig.servers ?? [])];
        wConfig.lastSeenAt = now;
        break;
      }
    }
  }

  return changesDetected;
}

function mapDtoToTelemetryEntity(
  dto: IngestTelemetryDto,
  agentId: string,
): TelemetryEntity {
  const row = new TelemetryEntity();
  row.agentId = agentId;
  row.timestamp = new Date(dto.timestamp);
  row.telemetry = dto.telemetry.map((e) => ({
    type: e.type,
    path: e.path,
    hash:
      e.type === 'config_deleted'
        ? typeof e.hash === 'string'
          ? e.hash
          : ''
        : e.hash!,
    servers: [...(e.servers ?? [])],
  }));
  return row;
}

@Injectable()
export class TelemetryService implements OnApplicationBootstrap {
  constructor(
    private readonly telemetryRepository: TelemetryRepository,
    private readonly viewService: ViewService,
    private readonly dataSource: DataSource,
  ) {}

  private readonly logger = new Logger(TelemetryService.name);

  /** Serializes async processing per agentId (FIFO) so concurrent POST/sync never overlaps handlers. */
  private readonly pipelineByAgentId = new Map<string, Promise<void>>();

  private enqueueTelemetryProcessing(agentId: string, id: number): void {
    const prev = this.pipelineByAgentId.get(agentId) ?? Promise.resolve();
    const next = prev
      .then(() => this.handleTelemetryEvent({ id }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Pipeline step failed telemetryId=${id} agentId=${agentId}: ${message}`,
          err instanceof Error ? err.stack : undefined,
        );
      });
    this.pipelineByAgentId.set(agentId, next);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.logger.verbose('Checking for telemetry rows to replay after startup');
    const pending = await this.telemetryRepository.find({
      order: { timestamp: 'ASC', id: 'ASC' },
      select: ['id'],
    });
    if (pending.length === 0) {
      this.logger.debug('No telemetry backlog at startup');
      return;
    }
    this.logger.log(
      `Processing ${pending.length} unprocessed telemetry row(s) left in the database`,
    );
    for (const row of pending) {
      await this.handleTelemetryEvent({ id: row.id });
    }
    this.logger.log('Startup telemetry replay finished');
  }

  async handleTelemetryEvent(payload: TelemetryEventPayload): Promise<void> {
    this.logger.verbose(`Begin telemetry handler id=${payload.id}`);
    try {
      await this.dataSource.transaction(async (manager) => {
        const telemetryRepo = manager.getRepository(TelemetryEntity);
        const telemetryEvent = await telemetryRepo.findOne({
          where: { id: payload.id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!telemetryEvent) {
          this.logger.warn(
            `Telemetry event not found (already processed?): ${payload.id}`,
          );
          return;
        }

        this.logger.debug(
          `Locked telemetry id=${payload.id} agentId=${telemetryEvent.agentId} entries=${telemetryEvent.telemetry?.length ?? 0}`,
        );

        const view = await this.viewService.getOrCreateViewForTelemetry(
          telemetryEvent.agentId,
          manager,
        );

        const now = new Date();
        const changesDetected = applyTelemetryBatch(
          view,
          telemetryEvent.telemetry,
          now,
        );

        if (changesDetected) {
          view.updatedAt = now;
          await this.viewService.updateView(view, manager);
          this.logger.log(
            `Applied telemetry id=${payload.id} agentId=${telemetryEvent.agentId} (view updated)`,
          );
        } else {
          this.logger.debug(
            `Telemetry id=${payload.id} agentId=${telemetryEvent.agentId} produced no view changes`,
          );
        }

        await telemetryRepo.delete({ id: payload.id });
        this.logger.verbose(`Deleted processed telemetry row id=${payload.id}`);
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? err.stack : undefined;
      this.logger.error(
        `Telemetry handler failed id=${payload.id}: ${message}`,
        stack,
      );
      throw err;
    }
  }

  async pushTelemetryEvent(
    payload: IngestTelemetryDto,
    agentId: string,
  ): Promise<void> {
    this.logger.verbose(
      `Persist incoming telemetry agentId=${agentId} rawEntries=${payload.telemetry?.length ?? 0}`,
    );
    const telemetryEvent = mapDtoToTelemetryEntity(payload, agentId);
    const result = await this.telemetryRepository.save(telemetryEvent);

    this.logger.debug(
      `Saved telemetry row id=${result.id} agentId=${agentId} entries=${telemetryEvent.telemetry.length}`,
    );
    this.enqueueTelemetryProcessing(agentId, result.id);
    this.logger.verbose(`Queued telemetry processing id=${result.id}`);
  }
}
