import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager, LessThan, QueryFailedError, Repository } from 'typeorm';
import { ViewEntity } from '../Models/View/View.entity';
import { ViewRepository } from '../Repositories/View.repository';

function isPgUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = (
    error as QueryFailedError & { driverError?: { code?: string } }
  ).driverError;
  return driver?.code === '23505';
}

@Injectable()
export class ViewService {
  private readonly logger = new Logger(ViewService.name);

  constructor(
    private readonly viewRepository: ViewRepository,
    private readonly configService: ConfigService,
  ) {}

  private viewsRepo(manager: EntityManager): Repository<ViewEntity> {
    return manager.getRepository(ViewEntity);
  }

  /** Returns latest view snapshot; if none exists, inserts empty version so GET always resolves. */
  async getOrCreateViewForAgentRead(agentId: string): Promise<ViewEntity> {
    this.logger.verbose(`Read path: resolve view for agentId=${agentId}`);
    const existing = await this.viewRepository.findOne({
      where: { agentId },
      order: { version: 'DESC' },
    });
    if (existing) {
      this.logger.debug(
        `Found existing view agentId=${agentId} version=${existing.version}`,
      );
      return existing;
    }

    try {
      this.logger.debug(`Creating empty view snapshot agentId=${agentId}`);
      const created = await this.viewRepository.save({
        agentId,
        version: 0,
        updatedAt: new Date(),
        configs: [],
      });
      this.logger.log(`Created initial view agentId=${agentId}`);
      return created;
    } catch (e: unknown) {
      if (!isPgUniqueViolation(e)) throw e;
      this.logger.warn(
        `Concurrent insert for agentId=${agentId}; recovering latest row`,
      );
      const recovered = await this.viewRepository.findOne({
        where: { agentId },
        order: { version: 'DESC' },
      });
      if (!recovered) {
        this.logger.error(
          `Unique violation but no row found agentId=${agentId}`,
          e instanceof Error ? e.stack : undefined,
        );
        throw e;
      }
      return recovered;
    }
  }

  /** Telemetry pipeline only: must run inside a transaction. Locks the latest view row */
  async getOrCreateViewForTelemetry(
    agentId: string,
    manager: EntityManager,
  ): Promise<ViewEntity> {
    this.logger.verbose(`Telemetry tx: lock or create view agentId=${agentId}`);
    const repo = this.viewsRepo(manager);
    const existing = await repo.findOne({
      where: { agentId },
      order: { version: 'DESC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (existing) {
      this.logger.debug(
        `Telemetry tx: locked view agentId=${agentId} version=${existing.version}`,
      );
      return existing;
    }

    this.logger.debug(`Telemetry tx: inserting empty view agentId=${agentId}`);
    return repo.save({
      agentId,
      version: 0,
      updatedAt: new Date(),
      configs: [],
    });
  }

  async updateView(
    view: ViewEntity,
    manager: EntityManager,
  ): Promise<ViewEntity> {
    this.logger.verbose(
      `Telemetry tx: bump view version agentId=${view.agentId}`,
    );
    const repo = this.viewsRepo(manager);
    view.version = view.version + 1;

    const saved = await repo.save(view);
    this.logger.debug(
      `Saved view agentId=${saved.agentId} version=${saved.version} configs=${saved.configs?.length ?? 0}`,
    );

    const keepHistory = this.configService.get<number>('view.keepHistory') ?? 1;
    const cutoffVersion = saved.version - keepHistory;
    if (cutoffVersion > 0) {
      const result = await repo.delete({
        agentId: saved.agentId,
        version: LessThan(cutoffVersion),
      });
      this.logger.debug(
        `Pruned old view rows agentId=${saved.agentId} deleted=${result.affected ?? 0} cutoffVersion=${cutoffVersion}`,
      );
    }
    return saved;
  }
}
