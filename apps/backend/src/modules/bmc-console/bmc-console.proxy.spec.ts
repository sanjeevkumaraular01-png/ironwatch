import { bmcCookieHeader, bmcRequestHeaders, browserResponseHeaders } from './bmc-console.proxy';

describe('BMC console header rewriting', () => {
  it('never forwards IronWatch cookies to the BMC', () => {
    expect(bmcCookieHeader('access_token=JWT; sessionKey=ilo123; __iw_console=abc; refresh_token=r')).toBe('sessionKey=ilo123');
    expect(bmcCookieHeader('access_token=JWT; __iw_console=abc')).toBeUndefined();
  });

  it('rewrites Host, Origin and Referer to the BMC and drops proxy headers', () => {
    const h = bmcRequestHeaders(
      {
        host: '163.227.190.66:9443',
        origin: 'https://163.227.190.66:9443',
        referer: 'https://163.227.190.66:9443/html/login.html?x=1',
        cookie: 'access_token=JWT; sessionKey=s',
        'x-forwarded-for': '1.2.3.4',
        connection: 'keep-alive',
        'content-type': 'application/json',
      },
      '10.12.14.4',
    );
    expect(h).toMatchObject({
      host: '10.12.14.4',
      origin: 'https://10.12.14.4',
      referer: 'https://10.12.14.4/html/login.html?x=1',
      cookie: 'sessionKey=s',
      'content-type': 'application/json',
    });
    expect(h['x-forwarded-for']).toBeUndefined();
    expect(h.connection).toBeUndefined();
  });

  it('keeps the WebSocket upgrade headers for the remote console', () => {
    const h = bmcRequestHeaders({ host: 'x', connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'k' }, '10.12.14.4', true);
    expect(h).toMatchObject({ connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'k' });
  });

  it('makes BMC redirects relative and strips cookie domains', () => {
    const h = browserResponseHeaders(
      {
        location: 'https://10.12.14.4:443/html/application.html',
        'set-cookie': ['sessionKey=abc; Path=/; Domain=10.12.14.4; Secure', 'access_token=evil; Path=/'],
        'transfer-encoding': 'chunked',
      },
      '10.12.14.4',
    );
    expect(h.location).toBe('/html/application.html');
    expect(h['set-cookie']).toEqual(['sessionKey=abc; Path=/; Secure']);
    expect(h['transfer-encoding']).toBeUndefined();
  });

  it('leaves redirects to other hosts alone', () => {
    expect(browserResponseHeaders({ location: 'https://support.hpe.com/' }, '10.12.14.4').location).toBe('https://support.hpe.com/');
  });
});
