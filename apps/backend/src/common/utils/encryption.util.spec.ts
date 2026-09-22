import { EncryptionUtil } from './encryption.util';

// A valid 32-byte (256-bit) key expressed as 64 hex characters
const TEST_KEY = 'a'.repeat(64); // 64 hex chars = 32 bytes

describe('EncryptionUtil', () => {
  describe('encrypt()', () => {
    it('returns a string with three colon-separated parts (iv:authTag:ciphertext)', () => {
      const result = EncryptionUtil.encrypt('hello world', TEST_KEY);
      const parts = result.split(':');
      expect(parts).toHaveLength(3);
    });

    it('iv part is 32 hex characters (16 bytes)', () => {
      const result = EncryptionUtil.encrypt('test', TEST_KEY);
      const [iv] = result.split(':');
      expect(iv).toHaveLength(32);
    });

    it('authTag part is 32 hex characters (16 bytes)', () => {
      const result = EncryptionUtil.encrypt('test', TEST_KEY);
      const [, authTag] = result.split(':');
      expect(authTag).toHaveLength(32);
    });

    it('produces different ciphertext each call due to random IV', () => {
      const first = EncryptionUtil.encrypt('same text', TEST_KEY);
      const second = EncryptionUtil.encrypt('same text', TEST_KEY);
      expect(first).not.toBe(second);
    });

    it('returns the input unchanged when passed an empty string', () => {
      const result = EncryptionUtil.encrypt('', TEST_KEY);
      expect(result).toBe('');
    });
  });

  describe('decrypt()', () => {
    it('restores the original plaintext', () => {
      const plaintext = 'my secret password';
      const encrypted = EncryptionUtil.encrypt(plaintext, TEST_KEY);
      const decrypted = EncryptionUtil.decrypt(encrypted, TEST_KEY);
      expect(decrypted).toBe(plaintext);
    });

    it('handles unicode and special characters in round-trip', () => {
      const plaintext = 'päßwörD!@#$%^&*()_+';
      const encrypted = EncryptionUtil.encrypt(plaintext, TEST_KEY);
      const decrypted = EncryptionUtil.decrypt(encrypted, TEST_KEY);
      expect(decrypted).toBe(plaintext);
    });

    it('returns empty string unchanged', () => {
      const result = EncryptionUtil.decrypt('', TEST_KEY);
      expect(result).toBe('');
    });

    it('throws when the format is not iv:authTag:ciphertext', () => {
      expect(() => EncryptionUtil.decrypt('onlyone', TEST_KEY)).toThrow(
        'Invalid encrypted text format',
      );
    });

    it('throws on a tampered authTag (AES-GCM integrity check)', () => {
      const encrypted = EncryptionUtil.encrypt('sensitive data', TEST_KEY);
      const parts = encrypted.split(':');
      // Flip one byte in the authTag
      parts[1] = '00'.repeat(16);
      const tampered = parts.join(':');
      expect(() => EncryptionUtil.decrypt(tampered, TEST_KEY)).toThrow();
    });
  });

  describe('encrypt() then decrypt() round-trip', () => {
    it('recovers a long string', () => {
      const plaintext = 'x'.repeat(1000);
      expect(EncryptionUtil.decrypt(EncryptionUtil.encrypt(plaintext, TEST_KEY), TEST_KEY)).toBe(
        plaintext,
      );
    });

    it('recovers a JSON payload', () => {
      const obj = { user: 'admin', pass: 'secret123', nested: { a: 1 } };
      const plaintext = JSON.stringify(obj);
      expect(EncryptionUtil.decrypt(EncryptionUtil.encrypt(plaintext, TEST_KEY), TEST_KEY)).toBe(
        plaintext,
      );
    });
  });

  describe('hash()', () => {
    it('returns a 64-character hex string (SHA-256)', () => {
      const result = EncryptionUtil.hash('some input');
      expect(result).toHaveLength(64);
      expect(result).toMatch(/^[0-9a-f]+$/);
    });

    it('is deterministic – same input always produces same hash', () => {
      const a = EncryptionUtil.hash('consistent');
      const b = EncryptionUtil.hash('consistent');
      expect(a).toBe(b);
    });

    it('produces different hashes for different inputs', () => {
      expect(EncryptionUtil.hash('foo')).not.toBe(EncryptionUtil.hash('bar'));
    });
  });

  describe('generateToken()', () => {
    it('returns a hex string of double the requested byte length', () => {
      const token = EncryptionUtil.generateToken(32);
      expect(token).toHaveLength(64); // 32 bytes → 64 hex chars
    });

    it('honours a custom length parameter', () => {
      const token = EncryptionUtil.generateToken(16);
      expect(token).toHaveLength(32);
    });

    it('generates unique tokens on successive calls', () => {
      const a = EncryptionUtil.generateToken(32);
      const b = EncryptionUtil.generateToken(32);
      expect(a).not.toBe(b);
    });

    it('contains only hex characters', () => {
      const token = EncryptionUtil.generateToken(32);
      expect(token).toMatch(/^[0-9a-f]+$/);
    });
  });
});
