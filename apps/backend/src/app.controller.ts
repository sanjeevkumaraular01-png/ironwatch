import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';
import { HealthService } from './health.service';
import { Public } from './common/decorators/public.decorator';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly healthService: HealthService,
  ) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Health check endpoint' })
  health() {
    return this.appService.getHealth();
  }

  /** Readiness: database, Redis, job workers, WebSocket and BMC polling. 503 when not ready. */
  @Public()
  @SkipThrottle()
  @Get('health/ready')
  @ApiOperation({ summary: 'Readiness check (database, Redis, queues, WebSocket, BMC polling)' })
  async ready(@Res() res: Response) {
    const result = await this.healthService.readiness();
    res.status(result.status === 'ok' ? 200 : 503).json(result);
  }

  @Public()
  @Get('version')
  @ApiOperation({ summary: 'Get API version' })
  version() {
    return this.appService.getVersion();
  }
}
