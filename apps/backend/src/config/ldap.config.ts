import { registerAs } from '@nestjs/config';

export default registerAs('ldap', () => ({
  enabled: process.env.LDAP_ENABLED === 'true',
  url: process.env.LDAP_URL || 'ldap://localhost:389',
  baseDn: process.env.LDAP_BASE_DN || 'dc=example,dc=com',
  bindDn: process.env.LDAP_BIND_DN || 'cn=admin,dc=example,dc=com',
  bindPassword: process.env.LDAP_BIND_PASSWORD || '',
  userSearchBase: process.env.LDAP_USER_SEARCH_BASE || 'ou=users,dc=example,dc=com',
  userSearchFilter: process.env.LDAP_USER_SEARCH_FILTER || '(uid={{username}})',
  groupSearchBase: process.env.LDAP_GROUP_SEARCH_BASE || 'ou=groups,dc=example,dc=com',
  groupSearchFilter: process.env.LDAP_GROUP_SEARCH_FILTER || '(member={{dn}})',
  tls: process.env.LDAP_TLS === 'true',
}));
