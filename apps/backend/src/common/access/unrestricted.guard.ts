import { CanActivate, Injectable } from '@nestjs/common';
import { AccessService } from './access.service';

/** For organization-wide pages (orders, IP blocks): only people whose access is not limited to some servers. */
@Injectable()
export class UnrestrictedGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(): Promise<boolean> {
    await this.access.assertUnrestricted();
    return true;
  }
}
