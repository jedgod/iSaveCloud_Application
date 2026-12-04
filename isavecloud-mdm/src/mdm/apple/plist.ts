import plist from 'plist';

/** Apple MDM bodies are small XML property lists. Anything bigger, binary, DTD-carrying or deeply nested is refused before parsing. */
export const MAX_PLIST_BYTES = 1_048_576;
const MAX_DEPTH = 32;

export class PlistError extends Error {}

export function parsePlist(body: Buffer): Record<string, unknown> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new PlistError('Empty request body');
  if (body.length > MAX_PLIST_BYTES) throw new PlistError('Request body too large');
  const text = body.toString('utf8');
  if (text.startsWith('bplist')) throw new PlistError('Binary property lists are not accepted');
  if (!/^\s*(<\?xml[^>]*\?>\s*)?(<!DOCTYPE\s+plist[^>\[]*>\s*)?<plist[\s>]/i.test(text)) throw new PlistError('Not a property list');
  // XML entity declarations and internal DTD subsets are how XXE and entity-expansion attacks are delivered.
  if (/<!ENTITY|<!DOCTYPE[^>]*\[|<!ELEMENT|<!ATTLIST|<!\[CDATA\[\s*<!ENTITY/i.test(text)) throw new PlistError('DTD declarations are not allowed');
  let depth = 0;
  for (const token of text.matchAll(/<(\/?)(dict|array)\s*\/?>|<(dict|array)\s*\/>/g)) {
    if (token[3]) continue; // self-closing
    depth += token[1] ? -1 : 1;
    if (depth > MAX_DEPTH) throw new PlistError('Property list is nested too deeply');
  }
  let value: unknown;
  try {
    value = plist.parse(text);
  } catch {
    throw new PlistError('Malformed property list');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PlistError('Expected a dictionary');
  return value as Record<string, unknown>;
}

export function buildPlist(value: unknown): string {
  return plist.build(value as plist.PlistValue);
}

export function str(value: unknown, max = 256): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}
