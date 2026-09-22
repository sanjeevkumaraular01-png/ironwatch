import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  meta?: {
    total?: number;
    page?: number;
    limit?: number;
    totalPages?: number;
  };
  timestamp: string;
}

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, ApiResponse<T>> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<ApiResponse<T>> {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();

    return next.handle().pipe(
      map((data) => {
        // If the handler already returned a structured response, wrap it
        if (data && typeof data === 'object' && 'success' in data && 'data' in data) {
          return data as ApiResponse<T>;
        }

        // Handle paginated responses - keep full { items, total, page, limit } in data
        if (data && typeof data === 'object' && 'items' in data && 'total' in data) {
          const { total, page, limit } = data as {
            items: T;
            total: number;
            page: number;
            limit: number;
          };
          return {
            success: true,
            data,
            meta: {
              total,
              page,
              limit,
              totalPages: Math.ceil(total / (limit || 1)),
            },
            timestamp: new Date().toISOString(),
          };
        }

        // Set total count header if available
        if (Array.isArray(data)) {
          response.setHeader('X-Total-Count', data.length);
        }

        return {
          success: true,
          data,
          timestamp: new Date().toISOString(),
        };
      }),
    );
  }
}
