import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuthProvider } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findAll(pagination: PaginationDto) {
    const search = pagination.search;
    const where = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' as const } },
            { username: { contains: search, mode: 'insensitive' as const } },
            { firstName: { contains: search, mode: 'insensitive' as const } },
            { lastName: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          username: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          isActive: true,
          isSuperAdmin: true,
          mfaEnabled: true,
          lastLoginAt: true,
          authProvider: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { [pagination.sortBy || 'createdAt']: pagination.sortOrder || 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        isActive: true,
        isSuperAdmin: true,
        mfaEnabled: true,
        lastLoginAt: true,
        authProvider: true,
        createdAt: true,
        updatedAt: true,
        memberships: {
          include: { organization: { select: { id: true, name: true, slug: true } } },
        },
      },
    });

    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async create(dto: CreateUserDto) {
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: dto.email.toLowerCase() },
          { username: dto.username },
        ],
      },
    });

    if (existing) {
      throw new BadRequestException('User with this email or username already exists');
    }

    const passwordHash = await argon2.hash(dto.password);

    return this.prisma.user.create({
      data: {
        email: dto.email.toLowerCase(),
        username: dto.username,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        isActive: dto.isActive ?? true,
        isSuperAdmin: dto.isSuperAdmin ?? false,
        emailVerified: true,
      },
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        isActive: true,
        isSuperAdmin: true,
        createdAt: true,
      },
    });
  }

  async update(id: string, dto: UpdateUserDto, requesterId?: string) {
    const target = await this.findOne(id);

    if (dto.isActive === false) {
      if (requesterId && id === requesterId) {
        throw new BadRequestException('You cannot deactivate your own account');
      }
      if (target.isSuperAdmin) {
        const activeSuperAdmins = await this.prisma.user.count({ where: { isSuperAdmin: true, isActive: true } });
        if (activeSuperAdmins <= 1) {
          throw new BadRequestException('Cannot deactivate the last active super admin');
        }
      }
    }

    const data: Record<string, unknown> = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.isSuperAdmin !== undefined) data.isSuperAdmin = dto.isSuperAdmin;
    if (dto.avatarUrl !== undefined) data.avatarUrl = dto.avatarUrl;

    if (dto.password) {
      data.passwordHash = await argon2.hash(dto.password);
    }

    return this.prisma.user.update({
      where: { id },
      data,
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        isActive: true,
        isSuperAdmin: true,
        updatedAt: true,
      },
    });
  }

  async remove(id: string, requesterId: string) {
    if (id === requesterId) {
      throw new BadRequestException('Cannot delete your own account');
    }
    await this.findOne(id);
    await this.prisma.user.delete({ where: { id } });
    return { message: 'User deleted successfully' };
  }

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  }

  async upsertSsoUser(data: {
    email: string;
    username: string;
    displayName: string;
    provider: AuthProvider;
    externalId: string;
  }) {
    const [firstName, ...rest] = data.displayName.split(' ');
    const lastName = rest.join(' ') || undefined;

    return this.prisma.user.upsert({
      where: { email: data.email.toLowerCase() },
      update: {
        lastLoginAt: new Date(),
        authProvider: data.provider,
        externalId: data.externalId,
      },
      create: {
        email: data.email.toLowerCase(),
        username: data.username,
        firstName,
        lastName,
        authProvider: data.provider,
        externalId: data.externalId,
        isActive: true,
        emailVerified: true,
      },
    });
  }
}
