import { registerDecorator, ValidationOptions } from 'class-validator';
import { isIP } from 'net';

const HOST_LABEL = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

/** True for an IPv4/IPv6 address or a DNS host name (no scheme, port, path or spaces). */
export function isHostOrIp(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 253) return false;
  if (isIP(value)) return true;
  if (/^[\d.]+$/.test(value)) return false; // looks like an IPv4 address but is not a valid one
  return value.split('.').every((label) => HOST_LABEL.test(label));
}

export function IsHostOrIp(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isHostOrIp',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be an IP address or host name (for example 10.12.14.4), without https:// or a port`,
        ...options,
      },
      validator: { validate: (value: unknown) => value === undefined || value === null || value === '' || isHostOrIp(value) },
    });
}

/** class-transformer helper: trim strings, leave everything else alone. */
export const trimString = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
