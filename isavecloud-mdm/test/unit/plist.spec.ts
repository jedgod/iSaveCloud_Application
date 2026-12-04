import {buildPlist, MAX_PLIST_BYTES, parsePlist, PlistError} from '../../src/mdm/apple/plist';

const xml = (body: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${body}</plist>`);

describe('plist transport hardening', () => {
  it('parses a normal check-in message', () => {
    const value = parsePlist(xml('<dict><key>MessageType</key><string>Authenticate</string><key>UDID</key><string>ABC</string></dict>'));
    expect(value).toMatchObject({MessageType: 'Authenticate', UDID: 'ABC'});
  });

  it('round-trips data elements as Buffers', () => {
    const built = buildPlist({Token: Buffer.from('hello'), Name: 'x'});
    const parsed = parsePlist(Buffer.from(built));
    expect(Buffer.isBuffer(parsed['Token'])).toBe(true);
    expect((parsed['Token'] as Buffer).toString()).toBe('hello');
  });

  it.each([
    ['empty body', Buffer.alloc(0)],
    ['binary plist', Buffer.from('bplist00junk')],
    ['not a plist', Buffer.from('{"json":true}')],
    ['array root', xml('<array><string>x</string></array>')],
    ['entity declaration (XXE / billion laughs)', Buffer.from('<?xml version="1.0"?><!DOCTYPE plist [<!ENTITY a "aaaa">]><plist><dict><key>k</key><string>&a;</string></dict></plist>')],
    ['external entity', Buffer.from('<?xml version="1.0"?><!DOCTYPE plist [<!ENTITY x SYSTEM "file:///etc/passwd">]><plist><dict><key>k</key><string>&x;</string></dict></plist>')],
    ['malformed xml', xml('<dict><key>a</key>')],
  ])('rejects %s', (_name, body) => {
    expect(() => parsePlist(body as Buffer)).toThrow(PlistError);
  });

  it('rejects oversize bodies before parsing', () => {
    expect(() => parsePlist(Buffer.alloc(MAX_PLIST_BYTES + 1, 0x20))).toThrow('too large');
  });

  it('rejects deeply nested structures', () => {
    const depth = 40;
    const body = '<dict><key>a</key>'.repeat(depth) + '<string>x</string></dict>'.repeat(depth);
    expect(() => parsePlist(xml(body))).toThrow('nested too deeply');
  });
});
