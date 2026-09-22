import { registerAs } from '@nestjs/config';

export default registerAs('saml', () => ({
  enabled: process.env.SAML_ENABLED === 'true',
  callbackUrl: process.env.SAML_CALLBACK_URL || 'http://localhost:4000/api/v1/auth/saml/callback',
  entryPoint: process.env.SAML_ENTRY_POINT || '',
  issuer: process.env.SAML_ISSUER || 'nexusbmc',
  cert: process.env.SAML_CERT || '',
}));
