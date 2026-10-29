import { detectVendor } from './vendors';

describe('BMC vendor detection', () => {
  it('knows the brands from type, vendor or model', () => {
    expect(detectVendor({ assetType: 'IDRAC' }).vendor).toBe('dell');
    expect(detectVendor({ assetType: 'SERVER', vendor: 'DELL', model: 'R730xd' }).vendor).toBe('dell');
    expect(detectVendor({ assetType: 'ILO', model: 'HPE DL 380 Gen 10' }).vendor).toBe('hpe');
    expect(detectVendor({ assetType: 'BMC', vendor: 'Supermicro', model: 'SYS-4029GP' }).vendor).toBe('supermicro');
    expect(detectVendor({ assetType: 'BMC', model: 'HexaData MegaRAC SP-X' }).vendor).toBe('ami');
    expect(detectVendor({ assetType: 'BMC', vendor: 'Gigabyte', model: 'MC62-G40' }).vendor).toBe('ami');
    expect(detectVendor({ assetType: 'BMC', vendor: 'ASRockRack' }).vendor).toBe('ami');
    expect(detectVendor({ assetType: 'BMC', vendor: 'Lenovo', model: 'ThinkSystem SR650' }).vendor).toBe('lenovo');
    expect(detectVendor({ assetType: 'BMC' }).vendor).toBe('generic');
  });

  it('tries the iDRAC VNC port first for Dell', () => {
    expect(detectVendor({ assetType: 'IDRAC' }).vncPorts).toEqual([5901, 5900]);
    expect(detectVendor({ assetType: 'ILO' }).vncPorts).toEqual([5900]);
  });
});
