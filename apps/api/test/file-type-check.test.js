const {declaredMimeAgrees, detectFileType, sniffBase64} = require('../src/lib/file-type-check');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const PDF = Buffer.from('%PDF-1.7\n%\xE2\xE3\n1 0 obj\n');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(32)]);

describe('file type detection', () => {
  test('detects allowed types from content, ignoring the name', () => {
    expect(detectFileType(PNG, 'a.txt')).toEqual({mime: 'image/png', inlineSafe: true});
    expect(detectFileType(PDF, 'whatever.png').mime).toBe('application/pdf');
    expect(detectFileType(JPEG, 'x.bin').mime).toBe('image/jpeg');
    expect(detectFileType(ZIP, 'report.docx').mime).toContain('wordprocessingml');
    expect(detectFileType(ZIP, 'report.docx').inlineSafe).toBe(false);
    expect(detectFileType(Buffer.from('a,b,c\n1,2,3\n'), 'data.csv')).toEqual({mime: 'text/csv', inlineSafe: false});
  });

  test.each([
    ['html disguised as pdf', Buffer.from('<html><script>alert(1)</script></html>'), 'x.pdf'],
    ['svg with script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'x.svg'],
    ['windows executable', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]), 'x.pdf'],
    ['zip that is not an office extension', ZIP, 'x.zip'],
    ['binary named txt', Buffer.concat([Buffer.from('text'), Buffer.from([0, 1, 2, 3])]), 'x.txt'],
    ['empty or tiny', Buffer.from('ab'), 'x.txt'],
    ['text without a text extension', Buffer.from('plain words here'), 'x.bin'],
  ])('rejects %s', (_name, bytes, fileName) => expect(detectFileType(bytes, fileName)).toBeNull());

  test('declared MIME may be absent or generic but never contradicts the content', () => {
    expect(declaredMimeAgrees(undefined, 'image/png')).toBe(true);
    expect(declaredMimeAgrees('application/octet-stream', 'image/png')).toBe(true);
    expect(declaredMimeAgrees('image/png', 'image/png')).toBe(true);
    expect(declaredMimeAgrees('IMAGE/JPG', 'image/jpeg')).toBe(true);
    expect(declaredMimeAgrees('text/html', 'image/png')).toBe(false);
    expect(declaredMimeAgrees('application/pdf', 'image/png')).toBe(false);
  });

  test('sniffBase64 decodes only a prefix', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]).toString('base64');
    const sniffed = sniffBase64(big, 64);
    expect(sniffed.length).toBeLessThan(200);
    expect(detectFileType(sniffed, 'a.png').mime).toBe('image/png');
  });
});
