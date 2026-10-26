import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import jwt from 'jsonwebtoken';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';

interface TokenClaims {
  sub: string;
  orgId?: string;
  isSuperAdmin?: boolean;
}

/**
 * Org-scoped real-time channel. Clients connect to the default namespace with
 * `auth: { token }` and `query: { orgId }` (see apps/frontend/src/hooks/use-socket.ts).
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(EventsGateway.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    const token = (client.handshake.auth?.token as string | undefined) || this.bearerFromHeader(client);
    if (!token) {
      client.disconnect(true);
      return;
    }

    let claims: TokenClaims;
    try {
      claims = jwt.verify(token, this.configService.get<string>('jwt.secret') ?? '', {
        issuer: 'nexusbmc',
        audience: 'nexusbmc-users',
      }) as TokenClaims;
    } catch {
      this.logger.debug(`Rejected socket ${client.id}: invalid token`);
      client.disconnect(true);
      return;
    }

    const requested = (client.handshake.query?.orgId as string | undefined) || claims.orgId;
    const orgId = requested && requested !== 'null' && requested !== 'undefined' ? requested : claims.orgId;
    if (!orgId) {
      client.disconnect(true);
      return;
    }

    const member = claims.isSuperAdmin
      ? null
      : await this.prisma.organizationMember
          .findFirst({ where: { userId: claims.sub, organizationId: orgId, isActive: true }, select: { role: true } })
          .catch(() => null);
    // Only members of the organization (or super admins) get its events
    if (!claims.isSuperAdmin && !member) {
      this.logger.warn(`Rejected socket ${client.id}: user ${claims.sub} is not a member of org ${orgId}`);
      client.disconnect(true);
      return;
    }

    client.data.userId = claims.sub;
    client.data.orgId = orgId;
    // Results of this person's own actions (e.g. a power command that finished later)
    void client.join(`user:${claims.sub}`);
    // Customers do not get organization-wide events: they would reveal other customers' servers
    if (member?.role !== 'CUSTOMER') void client.join(`org:${orgId}`);
    this.logger.debug(`Socket ${client.id} joined org:${orgId}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Socket ${client.id} disconnected`);
  }

  emitToOrg(orgId: string, event: string, payload: unknown) {
    this.server?.to(`org:${orgId}`).emit(event, payload);
  }

  emitToUser(userId: string, event: string, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  private bearerFromHeader(client: Socket): string | undefined {
    const header = client.handshake.headers.authorization;
    return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  }
}
