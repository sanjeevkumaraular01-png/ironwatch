import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { LdapService } from './ldap.service';
import { TokenService } from './token.service';

import { JwtStrategy } from './strategies/jwt.strategy';
import { LocalStrategy } from './strategies/local.strategy';
import { SamlStrategy } from './strategies/saml.strategy';

import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AssetActionGuard } from '../../common/access/asset-action.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.secret'),
        signOptions: {
          expiresIn: config.get<string>('jwt.expiresIn', '15m'),
          issuer: 'nexusbmc',
          audience: 'nexusbmc-users',
        },
      }),
    }),
    UsersModule,
    AuditModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    MfaService,
    LdapService,
    TokenService,
    JwtStrategy,
    LocalStrategy,
    SamlStrategy,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    // After the login and role checks: per-server permissions (customers, staff policies)
    {
      provide: APP_GUARD,
      useClass: AssetActionGuard,
    },
  ],
  exports: [AuthService, TokenService, JwtModule],
})
export class AuthModule {}
