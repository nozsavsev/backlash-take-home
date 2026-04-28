import { Injectable, Logger } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { TelemetryEntity } from '../Models/Telemetry/Telemetry.entity';

@Injectable()
export class TelemetryRepository extends Repository<TelemetryEntity> {
  private readonly logger = new Logger(TelemetryRepository.name);

  constructor(dataSource: DataSource) {
    super(TelemetryEntity, dataSource.createEntityManager());
    this.logger.verbose('Repository ready (entity=TelemetryEntity)');
  }
}
