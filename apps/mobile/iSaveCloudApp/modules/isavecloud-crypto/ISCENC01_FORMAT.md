# ISCENC01 binary format

All integers are unsigned big-endian.

Header: 8-byte `ISCENC01` magic, one-byte version, four-byte chunk size,
eight-byte random nonce prefix, and eight-byte original plaintext size.

Each record contains a four-byte sequential chunk index, four-byte plaintext
length, four-byte sealed length, then AES-GCM ciphertext and its 16-byte tag.
The 12-byte nonce is the per-file prefix plus the chunk index. AAD binds the
magic, version, index, plaintext length, and original plaintext size.

Decryptors reject invalid headers and sizes, reordered or missing chunks,
authentication failures, truncation, size mismatch, and trailing bytes.
