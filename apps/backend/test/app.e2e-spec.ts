import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Webyne IronWatch API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accessToken: string;
  let refreshToken: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new TransformInterceptor());

    await app.init();

    prisma = moduleFixture.get<PrismaService>(PrismaService);
    await prisma.cleanDatabase();
  });

  afterAll(async () => {
    await prisma.cleanDatabase();
    await app.close();
  });

  // ─── Health ────────────────────────────────────────────────────────────────

  describe('GET /api/health', () => {
    it('returns 200 with status ok', () => {
      return request(app.getHttpServer())
        .get('/api/health')
        .expect(200)
        .expect((res) => {
          expect(res.body.success).toBe(true);
          expect(res.body.data.status).toBe('ok');
          expect(res.body.data.uptime).toBeGreaterThan(0);
        });
    });
  });

  describe('GET /api/version', () => {
    it('returns API version info', () => {
      return request(app.getHttpServer())
        .get('/api/version')
        .expect(200)
        .expect((res) => {
          expect(res.body.data.name).toBe('Webyne IronWatch API');
          expect(res.body.data.apiVersion).toBe('v1');
        });
    });
  });

  // ─── Auth ──────────────────────────────────────────────────────────────────

  describe('Auth Module', () => {
    const testUser = {
      email: 'e2e-test@nexusbmc.local',
      username: 'e2etest',
      password: 'Test@E2E2024!',
    };

    beforeAll(async () => {
      const argon2 = await import('argon2');
      const passwordHash = await argon2.hash(testUser.password);
      await prisma.user.create({
        data: {
          email: testUser.email,
          username: testUser.username,
          passwordHash,
          isActive: true,
        },
      });
    });

    it('POST /api/auth/login — success with email', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: testUser.email, password: testUser.password })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      expect(res.body.data.user.email).toBe(testUser.email);
      accessToken = res.body.data.accessToken;
      refreshToken = res.body.data.refreshToken;
    });

    it('POST /api/auth/login — success with username', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: testUser.username, password: testUser.password })
        .expect(200);

      expect(res.body.data.user.username).toBe(testUser.username);
    });

    it('POST /api/auth/login — wrong password returns 401', () => {
      return request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: testUser.email, password: 'WrongPassword!' })
        .expect(401);
    });

    it('POST /api/auth/login — missing fields returns 400', () => {
      return request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: testUser.email })
        .expect(400);
    });

    it('GET /api/auth/me — returns current user', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body.data.email).toBe(testUser.email);
    });

    it('GET /api/auth/me — 401 without token', () => {
      return request(app.getHttpServer()).get('/api/auth/me').expect(401);
    });

    it('POST /api/auth/refresh — rotates refresh token', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken })
        .expect(200);

      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      // New tokens should be different
      expect(res.body.data.refreshToken).not.toBe(refreshToken);
      accessToken = res.body.data.accessToken;
      refreshToken = res.body.data.refreshToken;
    });

    it('POST /api/auth/refresh — reuse detection revokes all tokens', async () => {
      const oldRefreshToken = refreshToken;

      // Rotate once to get new token
      const rotateRes = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: oldRefreshToken })
        .expect(200);

      accessToken = rotateRes.body.data.accessToken;

      // Try to reuse the old token — should revoke all
      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: oldRefreshToken })
        .expect(401);

      // Even the new token from above rotation should now be invalid
      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: rotateRes.body.data.refreshToken })
        .expect(401);
    });

    it('POST /api/auth/logout — clears session', async () => {
      // Re-login to get fresh tokens
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: testUser.email, password: testUser.password });

      accessToken = loginRes.body.data.accessToken;

      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      // Token should be invalid after logout
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);
    });
  });

  // ─── Assets ────────────────────────────────────────────────────────────────

  describe('Assets Module', () => {
    let adminToken: string;
    let createdAssetId: string;

    beforeAll(async () => {
      const argon2 = await import('argon2');
      const passwordHash = await argon2.hash('Admin@E2E2024!');
      const admin = await prisma.user.create({
        data: {
          email: 'admin-e2e@nexusbmc.local',
          username: 'admine2e',
          passwordHash,
          isActive: true,
          isSuperAdmin: true,
        },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: 'admin-e2e@nexusbmc.local', password: 'Admin@E2E2024!' });
      adminToken = loginRes.body.data.accessToken;
    });

    it('GET /api/assets — returns paginated list', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta).toBeDefined();
      expect(res.body.meta.total).toBeGreaterThanOrEqual(0);
    });

    it('POST /api/assets — creates an asset', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Test Server e2e',
          hostname: 'test-server-e2e.local',
          ipAddress: '192.168.1.200',
          assetType: 'PHYSICAL_SERVER',
          manufacturer: 'Dell',
          model: 'PowerEdge R740',
          datacenter: 'DC1',
          rack: 'R01',
          rackUnit: 1,
        })
        .expect(201);

      expect(res.body.data.id).toBeDefined();
      expect(res.body.data.name).toBe('Test Server e2e');
      createdAssetId = res.body.data.id;
    });

    it('GET /api/assets/:id — returns the created asset', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/assets/${createdAssetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.data.id).toBe(createdAssetId);
      expect(res.body.data.name).toBe('Test Server e2e');
    });

    it('PATCH /api/assets/:id — updates the asset', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/assets/${createdAssetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ notes: 'Updated via e2e test' })
        .expect(200);

      expect(res.body.data.notes).toBe('Updated via e2e test');
    });

    it('GET /api/assets?search=e2e — filters by search', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/assets?search=e2e')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.data.length).toBeGreaterThan(0);
      expect(res.body.data[0].name).toContain('e2e');
    });

    it('DELETE /api/assets/:id — removes the asset', async () => {
      await request(app.getHttpServer())
        .delete(`/api/assets/${createdAssetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/assets/${createdAssetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('GET /api/assets/stats — returns asset statistics', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/assets/stats')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.data.byStatus).toBeDefined();
      expect(res.body.data.byType).toBeDefined();
    });
  });

  // ─── Organizations ─────────────────────────────────────────────────────────

  describe('Organizations Module', () => {
    let adminToken: string;
    let orgId: string;

    beforeAll(async () => {
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: 'admin-e2e@nexusbmc.local', password: 'Admin@E2E2024!' });
      adminToken = loginRes.body.data.accessToken;
    });

    it('POST /api/organizations — creates an organization', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Test Org e2e', slug: 'test-org-e2e' })
        .expect(201);

      expect(res.body.data.slug).toBe('test-org-e2e');
      orgId = res.body.data.id;
    });

    it('GET /api/organizations — returns organizations list', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('GET /api/organizations/:id — returns the org', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/organizations/${orgId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.data.name).toBe('Test Org e2e');
    });

    it('POST /api/organizations — duplicate slug returns 400', () => {
      return request(app.getHttpServer())
        .post('/api/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Another Org', slug: 'test-org-e2e' })
        .expect(400);
    });
  });

  // ─── Audit ─────────────────────────────────────────────────────────────────

  describe('Audit Module', () => {
    let adminToken: string;

    beforeAll(async () => {
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ login: 'admin-e2e@nexusbmc.local', password: 'Admin@E2E2024!' });
      adminToken = loginRes.body.data.accessToken;
    });

    it('GET /api/audit — returns audit logs', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/audit')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta.total).toBeGreaterThanOrEqual(0);
    });

    it('GET /api/audit?action=LOGIN — filters by action', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/audit?action=LOGIN')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });
});
