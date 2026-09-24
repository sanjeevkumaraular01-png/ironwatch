import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class AppService {
  constructor(private readonly configService: ConfigService) {}

  getHealth() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: this.configService.get<string>('NODE_ENV'),
    };
  }

  getVersion() {
    return {
      name: 'Webyne IronWatch API',
      version: this.configService.get<string>('app.version', '1.0.0'),
      apiVersion: 'v1',
    };
  }
}
