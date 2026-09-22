import { Injectable, LoggerService, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as winston from 'winston';
import 'winston-daily-rotate-file';

@Injectable({ scope: Scope.TRANSIENT })
export class AppLogger implements LoggerService {
  private logger: winston.Logger;
  private context?: string;

  constructor(private readonly configService?: ConfigService) {
    const logLevel = configService?.get<string>('app.logLevel') || 'debug';
    const logFileEnabled = configService?.get<boolean>('app.logFileEnabled') || false;
    const logFilePath = configService?.get<string>('app.logFilePath') || './logs/nexusbmc.log';

    const transports: winston.transport[] = [
      new winston.transports.Console({
        format: winston.format.combine(
          winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
          winston.format.colorize(),
          winston.format.printf(({ timestamp, level, message, context, trace, ...meta }) => {
            const ctx = context || this.context || 'App';
            const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
            return `[${timestamp}] [${level}] [${ctx}] ${message}${metaStr}${trace ? `\n${trace}` : ''}`;
          }),
        ),
      }),
    ];

    if (logFileEnabled) {
      transports.push(
        new winston.transports.DailyRotateFile({
          filename: logFilePath.replace('.log', '-%DATE%.log'),
          datePattern: 'YYYY-MM-DD',
          zippedArchive: true,
          maxSize: '20m',
          maxFiles: '14d',
          format: winston.format.combine(
            winston.format.timestamp(),
            winston.format.json(),
          ),
        }) as unknown as winston.transport,
      );
    }

    this.logger = winston.createLogger({
      level: logLevel,
      transports,
    });
  }

  setContext(context: string) {
    this.context = context;
    return this;
  }

  log(message: string, context?: string) {
    this.logger.info(message, { context: context || this.context });
  }

  error(message: string, trace?: string, context?: string) {
    this.logger.error(message, { context: context || this.context, trace });
  }

  warn(message: string, context?: string) {
    this.logger.warn(message, { context: context || this.context });
  }

  debug(message: string, context?: string) {
    this.logger.debug(message, { context: context || this.context });
  }

  verbose(message: string, context?: string) {
    this.logger.verbose(message, { context: context || this.context });
  }
}
