import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Response } from 'express';
import { AgentsController } from './agents.controller';
import { etagForViewVersion } from '../http/conditional-get.util';
import { TelemetryService } from '../Services/Telemetry.service';
import { ViewService } from '../Services/View.service';

type MockRes = {
  status: jest.Mock & ((n: number) => MockRes);
  setHeader: jest.Mock;
  statusCode?: number;
};

function mockResponse(): MockRes {
  const r = {} as MockRes;
  r.status = jest.fn().mockImplementation((code: number) => {
    r.statusCode = code;
    return r;
  }) as jest.Mock & ((n: number) => MockRes);
  r.setHeader = jest.fn();
  return r;
}

describe('AgentsController', () => {
  let telemetry: { pushTelemetryEvent: jest.Mock };

  async function compileController(): Promise<AgentsController> {
    telemetry = { pushTelemetryEvent: jest.fn().mockResolvedValue(undefined) };

    const mod = await Test.createTestingModule({
      controllers: [AgentsController],
      providers: [
        { provide: TelemetryService, useValue: telemetry },
        {
          provide: ViewService,
          useValue: {
            getOrCreateViewForAgentRead: jest.fn().mockResolvedValue({
              agentId: 'a',
              version: 3,
              updatedAt: new Date('2020-06-01T12:00:00.000Z'),
              configs: [],
            }),
          },
        },
      ],
    }).compile();

    return mod.get(AgentsController);
  }

  it('GET view returns 304 when If-None-Match equals etag', async () => {
    const c = await compileController();
    const res = mockResponse();
    const etag = etagForViewVersion(3);
    await c.getView('a', etag, undefined, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(HttpStatus.NOT_MODIFIED);
  });

  it('GET view returns payload when etag is stale', async () => {
    const c = await compileController();
    const res = mockResponse();
    const body = await c.getView(
      'a',
      'W/"v0"',
      undefined,
      res as unknown as Response,
    );
    expect(res.status).not.toHaveBeenCalledWith(HttpStatus.NOT_MODIFIED);
    expect(body).toMatchObject({ agentId: 'a', version: 3, configs: [] });
  });

  it('sync delegates to pushTelemetryEvent', async () => {
    const c = await compileController();
    await c.sync(
      { timestamp: '2026-04-29T12:00:00.000Z', telemetry: [] },
      'agent',
    );
    expect(telemetry.pushTelemetryEvent).toHaveBeenCalledWith(
      expect.any(Object),
      'agent',
    );
  });
});
