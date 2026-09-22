import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { TransformInterceptor } from './transform.interceptor';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildContext(): ExecutionContext {
  const setHeader = jest.fn();
  const getResponse = jest.fn().mockReturnValue({ setHeader });
  const getRequest = jest.fn().mockReturnValue({});
  const switchToHttp = jest.fn().mockReturnValue({ getResponse, getRequest });
  return { switchToHttp } as unknown as ExecutionContext;
}

function buildHandler<T>(value: T): CallHandler<T> {
  return { handle: () => of(value) } as CallHandler<T>;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TransformInterceptor', () => {
  let interceptor: TransformInterceptor<unknown>;

  beforeEach(() => {
    interceptor = new TransformInterceptor();
  });

  it('wraps a plain object in {success:true, data, timestamp}', (done) => {
    const ctx = buildContext();
    const handler = buildHandler({ id: 1, name: 'test' });

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ id: 1, name: 'test' });
      expect(typeof result.timestamp).toBe('string');
      done();
    });
  });

  it('wraps a null value as data:null with success:true', (done) => {
    const ctx = buildContext();
    const handler = buildHandler(null);

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.success).toBe(true);
      expect(result.data).toBeNull();
      done();
    });
  });

  it('wraps a string value in {success:true, data}', (done) => {
    const ctx = buildContext();
    const handler = buildHandler('hello');

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.success).toBe(true);
      expect(result.data).toBe('hello');
      done();
    });
  });

  it('wraps an array in {success:true, data} and sets X-Total-Count header', (done) => {
    const ctx = buildContext();
    const items = [{ id: 1 }, { id: 2 }];
    const handler = buildHandler(items);

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.success).toBe(true);
      expect(result.data).toEqual(items);

      const httpCtx = (ctx.switchToHttp as jest.Mock)();
      const response = (httpCtx.getResponse as jest.Mock)();
      expect(response.setHeader).toHaveBeenCalledWith('X-Total-Count', 2);
      done();
    });
  });

  it('handles paginated response {items, total, page, limit} → correct meta shape', (done) => {
    const ctx = buildContext();
    const paginated = { items: [{ id: 1 }], total: 100, page: 2, limit: 10 };
    const handler = buildHandler(paginated);

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.success).toBe(true);
      // Paginated payloads are passed through whole so clients can read data.items + data.total
      expect(result.data).toEqual(paginated);
      expect(result.meta).toEqual({
        total: 100,
        page: 2,
        limit: 10,
        totalPages: 10,
      });
      done();
    });
  });

  it('calculates totalPages correctly when total is not evenly divisible', (done) => {
    const ctx = buildContext();
    const paginated = { items: [], total: 101, page: 1, limit: 10 };
    const handler = buildHandler(paginated);

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result.meta?.totalPages).toBe(11);
      done();
    });
  });

  it('passes through a response that already has {success, data} without double-wrapping', (done) => {
    const ctx = buildContext();
    const preFormatted = { success: true, data: { id: 99 } };
    const handler = buildHandler(preFormatted);

    interceptor.intercept(ctx, handler).subscribe((result) => {
      expect(result).toEqual(preFormatted);
      done();
    });
  });

  it('propagates errors from the handler without modification', (done) => {
    const ctx = buildContext();
    const error = new Error('handler failed');
    const handler: CallHandler = { handle: () => throwError(() => error) };

    interceptor.intercept(ctx, handler).subscribe({
      next: () => done.fail('should not emit a value'),
      error: (err) => {
        expect(err).toBe(error);
        done();
      },
    });
  });
});
