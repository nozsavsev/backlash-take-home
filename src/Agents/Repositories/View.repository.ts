import { Injectable, Logger } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { ViewEntity } from '../Models/View/View.entity';

@Injectable()
export class ViewRepository extends Repository<ViewEntity> {
  private readonly logger = new Logger(ViewRepository.name);

  constructor(dataSource: DataSource) {
    super(ViewEntity, dataSource.createEntityManager());
    this.logger.verbose('Repository ready (entity=ViewEntity)');
  }
}
