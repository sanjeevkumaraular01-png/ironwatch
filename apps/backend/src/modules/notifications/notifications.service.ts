import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { firstValueFrom } from 'rxjs';

export interface AlertNotification {
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  assetId?: string;
  assetHostname?: string;
  ruleId?: string;
  ruleName?: string;
  timestamp: Date;
}

export interface SlackMessage {
  text?: string;
  blocks?: unknown[];
  attachments?: unknown[];
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: nodemailer.Transporter | null = null;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.initializeSmtp();
  }

  private initializeSmtp() {
    const smtpHost = this.configService.get<string>('smtp.host');
    if (!smtpHost) {
      this.logger.warn('SMTP not configured — email notifications disabled');
      return;
    }

    this.transporter = nodemailer.createTransport({
      host: smtpHost,
      port: this.configService.get<number>('smtp.port') || 587,
      secure: this.configService.get<boolean>('smtp.secure') || false,
      auth: {
        user: this.configService.get<string>('smtp.user'),
        pass: this.configService.get<string>('smtp.password'),
      },
    });

    this.logger.log('SMTP transport initialized');
  }

  async sendEmail(to: string, subject: string, body: string): Promise<boolean> {
    if (!this.transporter) {
      this.logger.warn(`Email not sent to ${to}: SMTP not configured`);
      return false;
    }

    try {
      const fromAddress = this.configService.get<string>('smtp.from') || 'noreply@nexusbmc.local';

      await this.transporter.sendMail({
        from: fromAddress,
        to,
        subject,
        text: body,
        html: `<pre style="font-family:sans-serif">${body}</pre>`,
      });

      this.logger.log(`Email sent to ${to}: ${subject}`);
      return true;
    } catch (err) {
      this.logger.error(`Failed to send email to ${to}: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
  }

  async sendSlack(webhookUrl: string, message: SlackMessage): Promise<boolean> {
    try {
      await firstValueFrom(
        this.httpService.post(webhookUrl, message, {
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      this.logger.log(`Slack notification sent`);
      return true;
    } catch (err) {
      this.logger.error(`Failed to send Slack notification: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
  }

  async sendWebhook(url: string, payload: Record<string, unknown>): Promise<boolean> {
    try {
      await firstValueFrom(
        this.httpService.post(url, payload, {
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'Webyne-IronWatch/1.0' },
        }),
      );
      this.logger.log(`Webhook notification sent to ${url}`);
      return true;
    } catch (err) {
      this.logger.error(`Failed to send webhook to ${url}: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
  }

  async sendAlert(
    channel: { type: string; config: Record<string, unknown> },
    alert: AlertNotification,
  ): Promise<void> {
    const severityEmoji = {
      INFO: 'ℹ️',
      WARNING: '⚠️',
      CRITICAL: '🚨',
    }[alert.severity] || '📢';

    const message = [
      `${severityEmoji} [${alert.severity}] ${alert.title}`,
      `Asset: ${alert.assetHostname ?? alert.assetId ?? 'N/A'}`,
      `Rule: ${alert.ruleName ?? alert.ruleId ?? 'N/A'}`,
      `Message: ${alert.message}`,
      `Time: ${alert.timestamp.toISOString()}`,
    ].join('\n');

    switch (channel.type) {
      case 'EMAIL':
        await this.sendEmail(
          (channel.config.to ?? channel.config.email) as string,
          `Webyne IronWatch Alert: ${alert.title}`,
          message,
        );
        break;

      case 'SLACK':
        await this.sendSlack(channel.config.webhookUrl as string, {
          blocks: [
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*${severityEmoji} Webyne IronWatch Alert: ${alert.title}*\n${message}`,
              },
            },
          ],
        });
        break;

      case 'WEBHOOK':
        await this.sendWebhook(channel.config.url as string, {
          event: 'alert',
          severity: alert.severity,
          title: alert.title,
          message: alert.message,
          assetId: alert.assetId,
          assetHostname: alert.assetHostname,
          ruleId: alert.ruleId,
          ruleName: alert.ruleName,
          timestamp: alert.timestamp.toISOString(),
        });
        break;

      default:
        this.logger.warn(`Unknown channel type: ${channel.type}`);
    }
  }
}
