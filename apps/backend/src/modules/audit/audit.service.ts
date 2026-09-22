import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';

export interface AuditLogInput {
  userId?: string;
  orgId?: string;
  action: string;
  resource: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  oldValue?: Record<string, unknown>;
  newValue?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  status?: string;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private prisma: PrismaService) {}

  async log(input: AuditLogInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          userId: input.userId,
          orgId: input.orgId,
          action: input.action,
          resource: input.resource,
          resourceId: input.resourceId,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          oldValue: input.oldValue as object | undefined,
          newValue: input.newValue as object | undefined,
          metadata: (input.metadata || {}) as object,
          status: input.status || 'success',
        },
      });
    } catch (error) {
      // Audit logging should never crash the application
      this.logger.error('Failed to write audit log:', error);
    }
  }

  async findAll(
    orgId: string,
    pagination: PaginationDto,
    filters?: {
      userId?: string;
      action?: string;
      resource?: string;
      startDate?: Date;
      endDate?: Date;
    },
  ) {
    const where = {
      orgId,
      ...(filters?.userId && { userId: filters.userId }),
      ...(filters?.action && { action: { contains: filters.action, mode: 'insensitive' as const } }),
      ...(filters?.resource && { resource: filters.resource }),
      ...(filters?.startDate || filters?.endDate
        ? {
            createdAt: {
              ...(filters?.startDate && { gte: filters.startDate }),
              ...(filters?.endDate && { lte: filters.endDate }),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: {
          user: {
            select: { id: true, email: true, username: true, firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async findByResource(resource: string, resourceId: string) {
    return this.prisma.auditLog.findMany({
      where: { resource, resourceId },
      include: {
        user: {
          select: { id: true, email: true, username: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
