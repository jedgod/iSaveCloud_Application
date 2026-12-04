// IDRIMS R8.4 unit tests: the integration kit's own tests (ported from node:test) plus the hardening added in the port. No database needed.
const sharp = require('sharp');
const {matchDevice, fallback, normalize} = require('../src/idrims/match');
const {licenseFields, decodeUpload, sanitizeImage} = require('../src/idrims/media');
const {deviceIdentity, csrf} = require('../src/idrims/integration');

describe('match (kit tests)', () => {
  it('normalizes', () => expect(normalize(' SAMSUNG  ')).toBe('samsung'));
  it('unknown category is safe', () => expect(fallback('../x').assetKey).toBe('unknown.svg'));
  it('no identity is generic', async () => expect((await matchDevice(null, {category: 'iphone'})).kind).toBe('generic'));
  it('exact model', async () => {
    const db = {query: async (_q, p) => { expect(p).toEqual(['apple', 'iphone17,2', '']); return {rows: [{id: 1, asset_key: 'phone.webp', color: ''}]}; }};
    expect((await matchDevice(db, {manufacturer: 'Apple', model: 'iPhone17,2'})).kind).toBe('model');
  });
  it('missing approved asset falls back to the category illustration', async () => {
    expect((await matchDevice({query: async () => ({rows: [{category: 'android'}]})}, {manufacturer: 'a', model: 'b'})).assetKey).toBe('android.svg');
  });
});

describe('media (kit tests + hardening)', () => {
  it('requires rights confirmation', () => expect(() => licenseFields({source: 'a', license: 'b', licenseReference: 'c'})).toThrow());
  it('accepts licence metadata', () => expect(licenseFields({source: 'a', license: 'b', licenseReference: 'c', rightsConfirmed: true})).toEqual(['a', 'b', 'c']));
  it('rejects invalid base64', () => expect(() => decodeUpload('abc!')).toThrow());
  it('rejects base64 whose length is not a multiple of 4', () => expect(() => decodeUpload('YQ=')).toThrow());
  it('decodes base64', () => expect(decodeUpload('YQ==').toString()).toBe('a'));
  it('rejects oversized input before any decoder runs', async () => { await expect(sanitizeImage(null, Buffer.alloc(5242881))).rejects.toMatchObject({code: 'INVALID_IMAGE_SIZE', status: 400}); });

  const png = (width, height, extra = {}) => sharp({create: {width, height, channels: 3, background: '#336699', ...extra}}).png().toBuffer();
  it('re-encodes to WebP, strips metadata and bounds the size', async () => {
    const tagged = await sharp(await png(3000, 2000)).withMetadata({exif: {IFD0: {Copyright: 'secret-gps-note'}}}).jpeg().toBuffer();
    const out = await sanitizeImage(sharp, tagged);
    const meta = await sharp(out.bytes).metadata();
    expect([meta.format, Math.max(meta.width, meta.height)]).toEqual(['webp', 1600]);
    expect(meta.exif).toBeUndefined();
    expect(out.bytes.includes(Buffer.from('secret-gps-note'))).toBe(false);
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses SVG, GIF and non-images with a public code only', async () => {
    for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), Buffer.from('GIF89a\u0001\u0000\u0001\u0000'), Buffer.from('not an image at all')]) {
      await expect(sanitizeImage(sharp, bytes)).rejects.toMatchObject({status: 400, message: expect.stringMatching(/^INVALID_IMAGE/)});
    }
  });
  it('refuses a decompression bomb (pixel limit) without leaking decoder text', async () => {
    const bomb = await png(5000, 5000); // 25 megapixels, over the 16 MP limit
    await expect(sanitizeImage(sharp, bomb)).rejects.toMatchObject({code: 'INVALID_IMAGE'});
  });
});

describe('integration helpers', () => {
  it('maps a registered device to model identity and category', () => {
    expect(deviceIdentity({id: 'd', type: 'PHONE', brand: 'Samsung', model: 'Galaxy A03', model_number: 'SM-A037U', os_family: 'Android', color: 'Blue'}))
      .toMatchObject({manufacturer: 'Samsung', model: 'SM-A037U', alternateModel: 'Galaxy A03', category: 'android', confirmedColor: 'Blue'});
    expect(deviceIdentity({id: 'd', type: 'PHONE', brand: 'Apple', model: 'iPhone 15', os_family: 'iOS'})).toMatchObject({category: 'iphone', alternateModel: null});
    expect(deviceIdentity({id: 'd', type: 'LAPTOP'}).category).toBe('laptop');
    expect(deviceIdentity(null)).toBeNull();
  });
  it('csrf refuses a request that carries no Authorization header', () => {
    const res = {status: jest.fn().mockReturnThis(), json: jest.fn()};
    const next = jest.fn();
    csrf({headers: {cookie: 'sid=1'}}, res, next);
    expect([res.status.mock.calls[0][0], next.mock.calls.length]).toEqual([403, 0]);
    csrf({headers: {authorization: 'Bearer abc'}}, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
