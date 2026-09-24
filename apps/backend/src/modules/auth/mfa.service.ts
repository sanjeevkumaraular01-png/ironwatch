import { Injectable, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import * as crypto from 'crypto';

export interface MfaSetupResult {
  secret: string;
  qrCodeUrl: string;
  backupCodes: string[];
}

@Injectable()
export class MfaService {
  constructor(private configService: ConfigService) {
    authenticator.options = {
      window: 1,
      step: 30,
    };
  }

  generateSecret(): string {
    return authenticator.generateSecret(32);
  }

  async generateSetupData(email: string, secret: string): Promise<MfaSetupResult> {
    const appName = this.configService.get<string>('app.name', 'Webyne IronWatch');
    const otpAuthUrl = authenticator.keyuri(email, appName, secret);
    const qrCodeUrl = await QRCode.toDataURL(otpAuthUrl);
    const backupCodes = this.generateBackupCodes();

    return {
      secret,
      qrCodeUrl,
      backupCodes,
    };
  }

  verifyToken(token: string, secret: string): boolean {
    try {
      return authenticator.verify({ token: token.replace(/\s/g, ''), secret });
    } catch {
      return false;
    }
  }

  generateBackupCodes(count = 10): string[] {
    return Array.from({ length: count }, () =>
      crypto.randomBytes(4).toString('hex').toUpperCase(),
    );
  }

  hashBackupCode(code: string): string {
    return crypto.createHash('sha256').update(code.toUpperCase().replace(/-/g, '')).digest('hex');
  }

  validateBackupCode(inputCode: string, hashedCodes: string[]): number {
    const normalizedInput = inputCode.toUpperCase().replace(/-/g, '').trim();
    const inputHash = crypto.createHash('sha256').update(normalizedInput).digest('hex');
    const index = hashedCodes.indexOf(inputHash);
    if (index === -1) {
      throw new BadRequestException('Invalid backup code');
    }
    return index;
  }
}
