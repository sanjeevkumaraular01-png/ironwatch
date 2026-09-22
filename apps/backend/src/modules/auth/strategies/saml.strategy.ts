import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-saml';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../../users/users.service';
import { AuthProvider } from '@prisma/client';

@Injectable()
export class SamlStrategy extends PassportStrategy(Strategy, 'saml') {
  constructor(
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    const cert = configService.get<string>('saml.cert') || 'placeholder-disabled';
    super({
      callbackUrl: configService.get<string>('saml.callbackUrl') || 'http://localhost:4000/api/v1/auth/saml/callback',
      entryPoint: configService.get<string>('saml.entryPoint') || 'http://localhost/saml/sso',
      issuer: configService.get<string>('saml.issuer') || 'nexusbmc',
      cert,
      wantAssertionsSigned: false,
      acceptedClockSkewMs: 5000,
    });
  }

  async validate(profile: Profile): Promise<unknown> {
    const p = profile as Record<string, unknown>;
    const str = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

    const email =
      str(p.email) ||
      str(p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress']) ||
      str(p.nameID);

    const displayName =
      str(p.displayName) ||
      str(p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name']) ||
      email;

    const firstName =
      str(p.firstName) || str(p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname']);

    const lastName =
      str(p.lastName) || str(p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname']);

    if (!email) throw new Error('SAML response missing email attribute');

    const username = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_');

    return this.usersService.upsertSsoUser({
      email,
      username,
      displayName: displayName || `${firstName} ${lastName}`.trim() || username,
      provider: AuthProvider.SAML,
      externalId: str(p.nameID) || email,
    });
  }
}
