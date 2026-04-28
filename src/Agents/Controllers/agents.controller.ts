import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  etagForViewVersion,
  ifModifiedSinceNotModified,
  ifNoneMatchSatisfied,
} from '../http/conditional-get.util';
import { IngestTelemetryDto } from '../Models/Telemetry/ingest-telemetry.dto';
import { ParseAgentIdPipe } from '../pipes/agent-id.pipe';
import { TelemetryService } from '../Services/Telemetry.service';
import { ViewService } from '../Services/View.service';

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly telemetryService: TelemetryService,
    private readonly viewService: ViewService,
  ) {}

  private readonly logger = new Logger(AgentsController.name);

  @Get(':agentId/view')
  async getView(
    @Param('agentId', ParseAgentIdPipe) agentId: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Headers('if-modified-since') ifModifiedSince: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.logger.verbose(`GET /agents/:agentId/view agentId=${agentId}`);
    const view = await this.viewService.getOrCreateViewForAgentRead(agentId);
    const etag = etagForViewVersion(view.version);
    res.setHeader('ETag', etag);
    if (view.updatedAt) {
      res.setHeader('Last-Modified', view.updatedAt.toUTCString());
    }

    const notModified = ifNoneMatch?.trim()
      ? ifNoneMatchSatisfied(ifNoneMatch, etag)
      : ifModifiedSinceNotModified(ifModifiedSince, view.updatedAt);

    if (notModified) {
      res.status(HttpStatus.NOT_MODIFIED);
      return;
    }

    this.logger.debug(
      `Returning view agentId=${agentId} version=${view.version} configs=${view.configs?.length ?? 0}`,
    );

    return {
      agentId: view.agentId,
      version: view.version,
      updatedAt: view.updatedAt?.toISOString() ?? null,
      configs:
        view.configs?.map((c) => ({
          path: c.path,
          hash: c.hash,
          servers: c.servers ?? [],
          lastSeenAt:
            c.lastSeenAt instanceof Date
              ? c.lastSeenAt.toISOString()
              : String(c.lastSeenAt ?? ''),
        })) ?? [],
    };
  }

  @Post(':agentId/sync')
  @HttpCode(202)
  async sync(
    @Body() body: IngestTelemetryDto,
    @Param('agentId', ParseAgentIdPipe) agentId: string,
  ): Promise<void> {
    this.logger.verbose(
      `POST /agents/:agentId/sync agentId=${agentId} entries=${body.telemetry?.length ?? 0}`,
    );
    await this.telemetryService.pushTelemetryEvent(body, agentId);
    this.logger.log(`Telemetry accepted agentId=${agentId}`);
  }
}
