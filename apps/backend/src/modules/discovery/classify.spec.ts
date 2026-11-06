import { classify, serviceName } from './classify';

describe('device classification from scan evidence', () => {
  it('names the controller family from the Redfish service root (high confidence)', () => {
    expect(classify({ redfish: { vendor: 'Dell', model: 'Integrated Dell Remote Access Controller' }, ipmi: true, openPorts: [443, 623] })).toMatchObject({
      type: 'IDRAC',
      family: 'iDRAC',
      vendor: 'Dell',
      confidence: 'high',
    });
    expect(classify({ redfish: { vendor: 'HPE', model: 'ProLiant DL380 Gen10' }, ipmi: false, openPorts: [443] })).toMatchObject({ type: 'ILO', family: 'iLO', vendor: 'HPE' });
    expect(classify({ redfish: { vendor: 'Supermicro', model: null }, ipmi: false, openPorts: [443, 5900] })).toMatchObject({ type: 'BMC', family: 'Supermicro BMC' });
    // Gigabyte / ASRockRack boards (AMI MegaRAC) name the board maker, not AMI
    expect(classify({ redfish: { vendor: 'Giga Computing', model: 'R113-C10-AA02-000' }, ipmi: false, openPorts: [443] })).toMatchObject({ family: 'Gigabyte BMC', model: 'R113-C10-AA02-000' });
    expect(classify({ redfish: { vendor: 'OpenBmc', model: null }, ipmi: false, openPorts: [443] })).toMatchObject({ type: 'OPENBMC' });
    const unknownVendor = classify({ redfish: { vendor: 'Contoso', model: 'X1' }, ipmi: false, openPorts: [443] });
    expect(unknownVendor).toMatchObject({ type: 'BMC', family: 'Contoso BMC', vendor: 'Contoso' });
    expect(unknownVendor.evidence[0]).toMatch(/Redfish service root identifies itself as Contoso X1/);
  });

  it('calls an IPMI answer a BMC with medium confidence', () => {
    const c = classify({ redfish: null, ipmi: true, openPorts: [623] });
    expect(c).toMatchObject({ type: 'BMC', family: 'IPMI BMC', confidence: 'medium' });
    expect(c.evidence[0]).toMatch(/RMCP ping answered/);
    expect(classify({ redfish: null, ipmi: true, openPorts: [623, 443], hostname: 'idrac-r740-07.dc.local' })).toMatchObject({ type: 'IDRAC', family: 'iDRAC' });
  });

  it('never calls something a BMC or a server from open ports 443 or 22 alone', () => {
    const web = classify({ redfish: null, ipmi: false, openPorts: [443, 5900] });
    expect(web).toMatchObject({ type: 'UNKNOWN', confidence: 'low' });
    expect(web.evidence.join(' ')).toMatch(/HTTPS and VNC without a Redfish service/);
    const ssh = classify({ redfish: null, ipmi: false, openPorts: [22, 80] });
    expect(ssh).toMatchObject({ type: 'UNKNOWN', confidence: 'low' });
    expect(ssh.evidence).toEqual(['answers on SSH, HTTP', 'no management service identified itself; open ports alone do not say what this is']);
  });

  it('reads a switch or router hint from the reverse DNS name, with low confidence', () => {
    expect(classify({ redfish: null, ipmi: false, openPorts: [22], hostname: 'core-switch-01.dc.local' })).toMatchObject({ type: 'SWITCH', confidence: 'low' });
    expect(classify({ redfish: null, ipmi: false, openPorts: [22, 443], hostname: 'fw-01' })).toMatchObject({ type: 'UNKNOWN', family: 'router or firewall (by name)' });
    expect(serviceName(5986)).toBe('WinRM (TLS)');
    expect(serviceName(9100)).toBe('port 9100');
  });
});
