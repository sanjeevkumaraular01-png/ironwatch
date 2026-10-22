import { fileURLToPath } from 'url';
import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CredentialType } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';

// ---------------------------------------------------------------------------
// EncryptionUtil uses static methods - mock the module (ESM: register the mock
// before the service is imported)
// ---------------------------------------------------------------------------
// In ESM mode relative mock paths resolve against jest.setup.ts, so give an absolute path
const encryptionUtilPath = fileURLToPath(new URL('../../common/utils/encryption.util.ts', import.meta.url));
jest.unstable_mockModule(encryptionUtilPath, () => ({
  EncryptionUtil: {
    encrypt: jest.fn().mockImplementation((text: string) => `enc::${text}`),
    decrypt: jest.fn().mockImplementation((text: string) => text.replace('enc::', '')),
  },
}));

const { EncryptionUtil } = await import('../../common/utils/encryption.util');
const { CredentialsService } = await import('./credentials.service');
type CredentialsServiceT = InstanceType<typeof CredentialsService>;

const encryptMock = EncryptionUtil.encrypt as jest.Mock;
const decryptMock = EncryptionUtil.decrypt as jest.Mock;

// ---------------------------------------------------------------------------
// Prisma mock
// ---------------------------------------------------------------------------

const prismaMock = {
  assetCredential: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  },
};

const configMock = {
  get: jest.fn().mockReturnValue('a'.repeat(64)), // 32-byte key as 64-char hex
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('CredentialsService', () => {
  let service: CredentialsServiceT;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CredentialsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: ConfigService, useValue: configMock },
      ],
    }).compile();

    service = module.get(CredentialsService);
  });

  // -------------------------------------------------------------------------
  // create()
  // -------------------------------------------------------------------------

  describe('create()', () => {
    it('encrypts the password before saving to DB', async () => {
      prismaMock.assetCredential.create.mockResolvedValue({ id: 'cred-1' });

      await service.create('asset-1', {
        type: CredentialType.IPMI,
        username: 'admin',
        password: 'secret123',
      });

      expect(encryptMock).toHaveBeenCalledWith('secret123', expect.any(String));
      expect(prismaMock.assetCredential.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ password: 'enc::secret123' }),
        }),
      );
    });

    it('encrypts privateKey when provided', async () => {
      prismaMock.assetCredential.create.mockResolvedValue({ id: 'cred-2' });

      await service.create('asset-1', {
        type: CredentialType.SSH,
        privateKey: 'BEGIN RSA PRIVATE KEY',
      });

      expect(encryptMock).toHaveBeenCalledWith('BEGIN RSA PRIVATE KEY', expect.any(String));
    });

    it('stores communityString encrypted for SNMP credentials', async () => {
      prismaMock.assetCredential.create.mockResolvedValue({ id: 'cred-3' });

      await service.create('asset-1', {
        type: CredentialType.SNMP_V2,
        communityString: 'public',
      });

      expect(prismaMock.assetCredential.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ communityString: 'enc::public' }),
        }),
      );
    });

    it('returns the created credential record', async () => {
      const created = { id: 'cred-1', type: CredentialType.IPMI, username: 'admin' };
      prismaMock.assetCredential.create.mockResolvedValue(created);

      const result = await service.create('asset-1', {
        type: CredentialType.IPMI,
        username: 'admin',
        password: 'pass',
      });

      expect(result.id).toBe('cred-1');
    });

    it('does not call encrypt when no sensitive fields are provided', async () => {
      prismaMock.assetCredential.create.mockResolvedValue({ id: 'cred-4' });

      await service.create('asset-1', { type: CredentialType.IPMI, username: 'admin' });

      expect(encryptMock).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // getDecrypted()
  // -------------------------------------------------------------------------

  describe('getDecrypted()', () => {
    it('returns decrypted password field', async () => {
      prismaMock.assetCredential.findUnique.mockResolvedValue({
        id: 'cred-1',
        type: CredentialType.IPMI,
        username: 'admin',
        password: 'enc::secret123',
        privateKey: null,
        port: 623,
        communityString: null,
        authProtocol: null,
        privProtocol: null,
        authPassword: null,
        privPassword: null,
      });

      const result = await service.getDecrypted('cred-1');

      expect(result.password).toBe('secret123');
      expect(decryptMock).toHaveBeenCalledWith('enc::secret123', expect.any(String));
    });

    it('throws NotFoundException when credential does not exist', async () => {
      prismaMock.assetCredential.findUnique.mockResolvedValue(null);

      await expect(service.getDecrypted('missing')).rejects.toThrow(NotFoundException);
    });

    it('omits password field when the DB column is null', async () => {
      prismaMock.assetCredential.findUnique.mockResolvedValue({
        id: 'cred-2',
        type: CredentialType.SSH,
        username: 'root',
        password: null,
        privateKey: 'enc::BEGIN RSA',
        port: null,
        communityString: null,
        authProtocol: null,
        privProtocol: null,
        authPassword: null,
        privPassword: null,
      });

      const result = await service.getDecrypted('cred-2');

      expect(result.password).toBeUndefined();
      expect(result.privateKey).toBe('BEGIN RSA');
    });
  });

  // -------------------------------------------------------------------------
  // findByAsset()
  // -------------------------------------------------------------------------

  describe('findByAsset()', () => {
    it('returns all credentials for an asset (without sensitive fields)', async () => {
      const creds = [
        { id: 'c1', type: CredentialType.IPMI, username: 'admin', port: 623, isDefault: true, authProtocol: null, privProtocol: null, createdAt: new Date() },
        { id: 'c2', type: CredentialType.SSH, username: 'root', port: 22, isDefault: false, authProtocol: null, privProtocol: null, createdAt: new Date() },
      ];
      prismaMock.assetCredential.findMany.mockResolvedValue(creds);

      const result = await service.findByAsset('asset-1');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('c1');
      expect(prismaMock.assetCredential.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { assetId: 'asset-1' } }),
      );
    });

    it('returns empty array when asset has no credentials', async () => {
      prismaMock.assetCredential.findMany.mockResolvedValue([]);

      const result = await service.findByAsset('empty-asset');

      expect(result).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // delete()
  // -------------------------------------------------------------------------

  describe('delete()', () => {
    it('deletes only a credential of the given server', async () => {
      prismaMock.assetCredential.deleteMany.mockResolvedValue({ count: 1 });

      await expect(service.delete('cred-1', 'asset-1')).resolves.toEqual({ deleted: true });

      expect(prismaMock.assetCredential.deleteMany).toHaveBeenCalledWith({
        where: { id: 'cred-1', assetId: 'asset-1' },
      });
    });

    it('refuses an id that belongs to another server (or organization)', async () => {
      prismaMock.assetCredential.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.delete('cred-1', 'other-asset')).rejects.toThrow('Credential not found');
    });
  });
});
