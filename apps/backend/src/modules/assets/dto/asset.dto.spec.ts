import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateAssetDto } from './asset.dto';

const check = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateAssetDto, body);
  return { dto, errors: (await validate(dto)).map((e) => e.property) };
};

describe('UpdateAssetDto location fields', () => {
  it('accepts rack, U position (with or without U) and trims them', async () => {
    const { dto, errors } = await check({ rack: '  B-14 ', rackUnit: 'U18', datacenter: ' WDC-80 ' });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ rack: 'B-14', rackUnit: '18', datacenter: 'WDC-80' });
    expect((await check({ rackUnit: '18-19' })).errors).toEqual([]);
    expect((await check({ rackUnit: 18 })).dto.rackUnit).toBe('18');
  });

  it('rejects an invalid U position', async () => {
    expect((await check({ rackUnit: 'top' })).errors).toContain('rackUnit');
  });

  it('cleans tags: trims, drops empties and case-insensitive duplicates', async () => {
    const { dto, errors } = await check({ tags: [' Production', 'GPU', 'gpu', '', '  '] });
    expect(errors).toEqual([]);
    expect(dto.tags).toEqual(['Production', 'GPU']);
  });

  it('limits tag count and length', async () => {
    expect((await check({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).errors).toContain('tags');
    expect((await check({ tags: ['x'.repeat(33)] })).errors).toContain('tags');
  });
});
