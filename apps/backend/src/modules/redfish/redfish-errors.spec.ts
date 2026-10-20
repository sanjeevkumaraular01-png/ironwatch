import { AxiosError } from 'axios';
import { BadGatewayException } from '@nestjs/common';
import { bmcHttpError, describeAxiosError, networkHint, pickResetType } from './redfish.service';

describe('BMC connection errors', () => {
  it('explains a refused connection and keeps the original error', () => {
    const err = new AxiosError('connect ECONNREFUSED 163.227.190.1:443', 'ECONNREFUSED');
    const { message } = describeAxiosError(err, 'failed');
    expect(message).toContain('Nothing at 163.227.190.1 port 443 accepts Redfish connections');
    expect(message).toContain('IPMI/BMC Address is probably wrong');
    expect(message).toContain('(connect ECONNREFUSED 163.227.190.1:443)');
    expect(bmcHttpError('Could not read the BMC', message)).toBeInstanceOf(BadGatewayException);
  });

  it('explains timeouts and unreachable networks', () => {
    expect(networkHint('ETIMEDOUT', 'connect ETIMEDOUT 10.12.14.4:443')).toContain('No answer from 10.12.14.4 port 443');
    expect(networkHint(undefined, 'connect EHOSTUNREACH 10.0.0.9:443')).toContain('Reached via');
    expect(networkHint('ENOTFOUND', 'getaddrinfo ENOTFOUND idrac-7')).toContain('could not be resolved');
  });

  it('leaves other errors alone', () => {
    expect(networkHint(undefined, 'Request failed with status code 500')).toBeNull();
  });
});

describe('Redfish power and error details', () => {
  it('shows the ExtendedInfo reason behind iDRAC7 "general error" replies', () => {
    const err = new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 400,
      data: { error: { message: 'A general error has occurred. See ExtendedInfo for more information', '@Message.ExtendedInfo': [{ Message: 'Server is already powered ON.' }] } },
    } as never);
    expect(describeAxiosError(err, 'failed').message).toBe('Server is already powered ON.');
  });

  it('picks a reset type the BMC offers', () => {
    expect(pickResetType('ForceRestart', ['On', 'ForceOff', 'GracefulRestart', 'PushPowerButton', 'Nmi'])).toBe('GracefulRestart');
    expect(pickResetType('GracefulShutdown', ['On', 'ForceOff', 'PushPowerButton'])).toBe('PushPowerButton');
    expect(pickResetType('On', ['On', 'ForceOff'])).toBe('On');
    expect(pickResetType('ForceRestart', undefined)).toBe('ForceRestart');
  });
});
