import { apiNoStore } from './no-store';

const run = (path: string) => {
  const headers: Record<string, string> = {};
  const next = jest.fn();
  apiNoStore('/api/v1/')({ path } as never, { setHeader: (k: string, v: string) => (headers[k] = v) } as never, next);
  expect(next).toHaveBeenCalled();
  return headers['Cache-Control'];
};

describe('apiNoStore', () => {
  it('marks API answers no-store', () => {
    expect(run('/api/v1/dashboard/overview')).toBe('no-store');
    expect(run('/api/v1/auth/me')).toBe('no-store');
  });

  it('leaves uploads and other paths alone', () => {
    expect(run('/uploads/iso/a.iso')).toBeUndefined();
    expect(run('/api/v10/x')).toBeUndefined();
  });
});
