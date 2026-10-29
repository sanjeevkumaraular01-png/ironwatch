import { registerAs } from '@nestjs/config';

export default registerAs('jwt', () => ({
  secret: process.env.JWT_SECRET || 'nexusbmc-jwt-secret-change-in-production',
  expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  refreshSecret: process.env.JWT_REFRESH_SECRET || 'nexusbmc-refresh-secret-change-in-production',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  // The IronWatch Android app stays signed in longer (the phone itself is locked)
  refreshExpiresInApp: process.env.JWT_REFRESH_EXPIRES_IN_APP || '30d',
}));
