const {canonical,sha256}=require('../src/patps/crypto');
test('canonical JSON stable regardless of object key order',()=>expect(canonical({b:2,a:1})).toBe(canonical({a:1,b:2})));
test('SHA-256 output is hex digest',()=>expect(sha256(canonical({a:1}))).toMatch(/^[a-f0-9]{64}$/));
