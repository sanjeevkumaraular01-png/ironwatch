import axios from 'axios';
import { RedfishService } from './redfish.service';

/** IW-AUD-005: every client RedfishService hands out stays on the BMC it was opened for. */
describe('RedfishService client pinning', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  const service = (asset: Record<string, unknown>) => {
    const assets = { findOne: jest.fn().mockResolvedValue({ id: 'a1', hostname: 'srv1', ipAddress: null, agentId: null, ...asset }) };
    const credentials = {
      findByAsset: jest.fn().mockResolvedValue([{ id: 'c1', type: 'REDFISH', username: 'root', port: 443 }]),
      decryptPassword: jest.fn().mockResolvedValue('pw'),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new RedfishService(assets as any, credentials as any, { httpsAgentFor: jest.fn(), httpAgentFor: jest.fn() } as any);
  };

  it('sends an absolute link from the BMC to the BMC, not to the metadata or Docker host it names', async () => {
    process.env.PRIVATE_BMC_REQUIRES_AGENT = 'false';
    const client = await service({ ipmiAddress: '203.0.113.10' }).openClient('a1', 'org-1');
    const seen: string[] = [];
    client.defaults.adapter = async (config) => {
      seen.push(axios.getUri(config));
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };
    await client.get('https://169.254.169.254/latest/meta-data/iam');
    await client.get('http://redis:6379/');
    await client.get('/redfish/v1/Systems/1');
    expect(seen).toEqual(['https://203.0.113.10:443/redfish/v1/latest/meta-data/iam', 'https://203.0.113.10:443/redfish/v1/', 'https://203.0.113.10:443/redfish/v1/Systems/1']);
    expect(client.defaults.allowAbsoluteUrls).toBe(false);
    expect(typeof client.defaults.beforeRedirect).toBe('function');
  });

  it('refuses a direct private BMC when private networks need a DC agent', async () => {
    process.env.PRIVATE_BMC_REQUIRES_AGENT = 'true';
    await expect(service({ ipmiAddress: '172.22.0.5' }).openClient('a1', 'org-1')).rejects.toThrow(/private address/);
  });
});
