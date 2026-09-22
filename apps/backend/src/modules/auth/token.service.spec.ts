import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

// ---------------------------------------------------------------------------
// Mock argon2 so tests don't do real hashing (ESM: register before importing
// the service that depends on it)
// ---------------------------------------------------------------------------
const argon2Mock = {
  hash: jest.fn().mockResolvedValue('hashed_token'),
  verify: jest.fn().mockResolvedValue(true),
};
jest.unstable_mockModule('argon2', () => ({ ...argon2Mock, default: argon2Mock }));

const argon2 = argon2Mock;
const { TokenService } = await import('./token.service');
type TokenServiceT = InstanceType<typeof TokenService>;

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

const prismaMock = {
  refreshToken: {
    create: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
};

const jwtMock = {
  sign: jest.fn().mockReturnValue('signed.jwt.token'),
};

const configMock = {
  get: jest.fn().mockImplementation((key: string, fallback?: string) => {
    const map: Record<string, string> = {
      'jwt.secret': 'test-secret',
      'jwt.expiresIn': '15m',
      'jwt.refreshExpiresIn': '7d',
    };
    return map[key] ?? fallback;
  }),
};

describe('TokenService', () => {
  let service: TokenServiceT;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokenService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtService, useValue: jwtMock },
        { provide: ConfigService, useValue: configMock },
      ],
    }).compile();

    service = module.get(TokenService);
  });

  // -------------------------------------------------------------------------
  // generateTokenPair
  // -------------------------------------------------------------------------

  describe('generateTokenPair()', () => {
    beforeEach(() => {
      prismaMock.refreshToken.create.mockResolvedValue({ id: 'rt-1' });
    });

    it('returns access token, refresh token, and expiresIn', async () => {
      const result = await service.generateTokenPair(
        'user-1',
        'user@example.com',
        'userx',
        false,
        'org-1',
      );

      expect(result).toHaveProperty('accessToken');
      expect(result).toHaveProperty('refreshToken');
      expect(result).toHaveProperty('expiresIn');
    });

    it('access token comes from JwtService.sign', async () => {
      const result = await service.generateTokenPair('u1', 'u@e.com', 'u', false);
      expect(result.accessToken).toBe('signed.jwt.token');
      expect(jwtMock.sign).toHaveBeenCalledTimes(1);
    });

    it('refresh token is a raw hex string (not the hash)', async () => {
      const result = await service.generateTokenPair('u1', 'u@e.com', 'u', false);
      // Raw token is a hex string; the hashed one is stored in DB
      expect(typeof result.refreshToken).toBe('string');
      expect(result.refreshToken).not.toBe('hashed_token');
    });

    it('stores the hashed refresh token in the DB', async () => {
      await service.generateTokenPair('u1', 'u@e.com', 'u', false);
      expect(prismaMock.refreshToken.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tokenHash: 'hashed_token', userId: 'u1' }),
        }),
      );
    });

    it('expiresIn for a 15m access token is 900 seconds', async () => {
      const result = await service.generateTokenPair('u1', 'u@e.com', 'u', false);
      expect(result.expiresIn).toBe(900);
    });
  });

  // -------------------------------------------------------------------------
  // rotateRefreshToken
  // -------------------------------------------------------------------------

  describe('rotateRefreshToken()', () => {
    const mockToken = {
      id: 'rt-old',
      tokenHash: 'hashed_token',
      userId: 'u1',
      expiresAt: new Date(Date.now() + 86400 * 1000),
      family: 'fam-1',
      isRevoked: false,
    };

    beforeEach(() => {
      prismaMock.refreshToken.findMany.mockResolvedValue([mockToken]);
      prismaMock.refreshToken.update.mockResolvedValue({ ...mockToken, isRevoked: true });
      prismaMock.refreshToken.create.mockResolvedValue({ id: 'rt-new' });
      argon2.verify.mockResolvedValue(true);
    });

    it('returns a new token pair when the token matches', async () => {
      const result = await service.rotateRefreshToken('raw-token', 'u1', 'u@e.com', 'u', false);
      expect(result).toHaveProperty('accessToken');
      expect(result).toHaveProperty('refreshToken');
    });

    it('revokes the used token before issuing a new one', async () => {
      await service.rotateRefreshToken('raw-token', 'u1', 'u@e.com', 'u', false);
      expect(prismaMock.refreshToken.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rt-old' },
          data: { isRevoked: true },
        }),
      );
    });

    it('revokes ALL user tokens and throws when no match is found (token reuse)', async () => {
      argon2.verify.mockResolvedValue(false);

      await expect(
        service.rotateRefreshToken('stolen-token', 'u1', 'u@e.com', 'u', false),
      ).rejects.toThrow('Refresh token is invalid or has been reused');

      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'u1', isRevoked: false },
          data: { isRevoked: true },
        }),
      );
    });

    it('throws when the matched token has already expired', async () => {
      prismaMock.refreshToken.findMany.mockResolvedValue([
        { ...mockToken, expiresAt: new Date(Date.now() - 1000) },
      ]);
      argon2.verify.mockResolvedValue(true);
      prismaMock.refreshToken.update.mockResolvedValue({});

      await expect(
        service.rotateRefreshToken('raw-token', 'u1', 'u@e.com', 'u', false),
      ).rejects.toThrow('Refresh token has expired');
    });
  });

  // -------------------------------------------------------------------------
  // revokeAllUserTokens
  // -------------------------------------------------------------------------

  describe('revokeAllUserTokens()', () => {
    it('calls updateMany to revoke all non-revoked tokens for the user', async () => {
      prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 3 });
      await service.revokeAllUserTokens('user-1');

      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', isRevoked: false },
        data: { isRevoked: true },
      });
    });

    it('does not throw when the user has no tokens', async () => {
      prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.revokeAllUserTokens('ghost-user')).resolves.toBeUndefined();
    });
  });
});
