import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentsController } from './Controllers/agents.controller';
import { TelemetryEntity } from './Models/Telemetry/Telemetry.entity';
import { ViewEntity } from './Models/View/View.entity';
import { ParseAgentIdPipe } from './pipes/agent-id.pipe';
import { TelemetryRepository } from './Repositories/Telemetry.repository';
import { ViewRepository } from './Repositories/View.repository';
import { TelemetryService } from './Services/Telemetry.service';
import { ViewService } from './Services/View.service';

@Module({
  imports: [TypeOrmModule.forFeature([ViewEntity, TelemetryEntity])],
  controllers: [AgentsController],
  providers: [
    ParseAgentIdPipe,
    ViewService,
    TelemetryService,
    ViewRepository,
    TelemetryRepository,
  ],
})
export class AgentsModule {}
