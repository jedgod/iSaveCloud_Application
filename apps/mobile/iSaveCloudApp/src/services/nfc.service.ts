// R8.6: NFC as an optional transport for registration-location pairing. A tag holds ONE short NDEF URI record with an opaque, single-use pairing token
// (isavecloud://pair?t=<token>, valid five minutes): no device id, serial, IMEI, session token or coordinates. Reading a tag goes through the same account
// binding, consent prompt and paired-scan provenance as the QR code, and never registers or transfers anything on its own.
//
// Needs the native module `react-native-nfc-manager` (an Expo development build; it is not in Expo Go). It is loaded lazily and optionally: when the module or the
// hardware is missing, every function here says so and the screens fall back to QR.
type NdefRecord = {id?: number[]; tnf?: number; type?: number[] | string; payload: number[]};
type Nfc = {
  default: {start: () => Promise<void>; isSupported: () => Promise<boolean>; isEnabled: () => Promise<boolean>; requestTechnology: (tech: unknown, options?: unknown) => Promise<unknown>;
    cancelTechnologyRequest: () => Promise<void>; getTag: () => Promise<{ndefMessage?: NdefRecord[]} | null>; ndefHandler: {writeNdefMessage: (bytes: number[]) => Promise<void>};
    goToNfcSetting?: () => Promise<unknown>};
  NfcTech: {Ndef: unknown};
  Ndef: {encodeMessage: (records: unknown[]) => number[]; uriRecord: (uri: string) => unknown; uri: {decodePayload: (payload: Uint8Array | number[]) => string}; isType?: (record: NdefRecord, tnf: number, type: unknown) => boolean};
  TNF_WELL_KNOWN?: number;
  RTD_URI?: unknown;
};

function load(): Nfc | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-nfc-manager') as Nfc;
  } catch {
    return null;
  }
}

export const NFC_TOKEN_MAX_URI_LENGTH = 120; // "isavecloud://pair?t=" plus a 32-character token fits well inside this
export const NFC_PAIR_URI = /^isavecloud:\/\/pair\?t=([A-Za-z0-9_-]{20,64})$/;

export type NfcResult = {ok: boolean; message: string};
export type NfcState = 'ready' | 'disabled' | 'no-hardware' | 'no-module' | 'error';

export const nfcModuleAvailable = (): boolean => load() !== null;

const STATE_MESSAGE: Record<NfcState, string> = {
  ready: 'NFC is ready.',
  disabled: 'NFC is turned off. Turn it on in Settings, then try again.',
  'no-hardware': 'This phone has no NFC. Use the QR code instead.',
  'no-module': 'NFC is not available in this version of the app. Use the QR code instead.',
  error: 'NFC could not be started on this phone. Use the QR code instead.',
};
export const nfcStateMessage = (state: NfcState): string => STATE_MESSAGE[state];

/** What this phone can do right now. Never throws. */
export async function nfcState(): Promise<NfcState> {
  const nfc = load();
  if (!nfc) return 'no-module';
  try {
    if (!(await nfc.default.isSupported())) return 'no-hardware';
    await nfc.default.start();
    return (await nfc.default.isEnabled()) ? 'ready' : 'disabled';
  } catch {
    return 'error';
  }
}

/** Opens the system NFC settings (Android), for the "NFC is turned off" prompt. */
export async function openNfcSettings(): Promise<void> {
  await load()?.default.goToNfcSetting?.().catch(() => undefined);
}

/** The pairing token inside a tag's text, or null. Anything else (another scheme, extra parameters, a long value) is rejected without being echoed. */
export function pairingTokenFromUri(uri: string | null | undefined): string | null {
  const text = String(uri || '');
  if (!text || text.length > NFC_TOKEN_MAX_URI_LENGTH) return null;
  return NFC_PAIR_URI.exec(text)?.[1] ?? null;
}

/** Validates the NDEF message a tag returned: exactly one well-known URI record, small, in our own format. */
export function validatedPairingUri(nfc: Nfc, message: NdefRecord[] | undefined): string | null {
  if (!message || message.length !== 1) return null;
  const record = message[0];
  if (!record || !Array.isArray(record.payload) || record.payload.length === 0 || record.payload.length > NFC_TOKEN_MAX_URI_LENGTH + 1) return null;
  if (nfc.TNF_WELL_KNOWN !== undefined && nfc.Ndef.isType && !nfc.Ndef.isType(record, nfc.TNF_WELL_KNOWN, nfc.RTD_URI)) return null;
  let uri: string;
  try { uri = nfc.Ndef.uri.decodePayload(record.payload); } catch { return null; }
  return pairingTokenFromUri(uri) ? uri : null;
}

/** Writes the pairing URI to a tag the person holds against the back of the phone. Refuses anything that is not our own token format. */
export async function writePairingTag(uri: string): Promise<NfcResult> {
  if (!pairingTokenFromUri(uri)) return {ok: false, message: 'That is not a pairing token.'};
  const state = await nfcState();
  if (state !== 'ready') return {ok: false, message: nfcStateMessage(state)};
  const nfc = load() as Nfc;
  try {
    await nfc.default.requestTechnology(nfc.NfcTech.Ndef);
    await nfc.default.ndefHandler.writeNdefMessage(nfc.Ndef.encodeMessage([nfc.Ndef.uriRecord(uri)]));
    return {ok: true, message: 'The tag is written. It works once and stops working after five minutes.'};
  } catch {
    return {ok: false, message: 'The tag could not be written. Hold it steady against the back of the phone and try again.'};
  } finally {
    await nfc.default.cancelTechnologyRequest().catch(() => undefined);
  }
}

/** Reads a pairing token from a tag. Returns the validated URI only; the caller still has to get the person's consent. */
export async function readPairingTag(): Promise<NfcResult & {uri: string | null}> {
  const state = await nfcState();
  if (state !== 'ready') return {ok: false, message: nfcStateMessage(state), uri: null};
  const nfc = load() as Nfc;
  try {
    await nfc.default.requestTechnology(nfc.NfcTech.Ndef);
    const tag = await nfc.default.getTag();
    const uri = validatedPairingUri(nfc, tag?.ndefMessage);
    return uri ? {ok: true, message: 'Tag read.', uri} : {ok: false, message: 'That tag is not an iSaveCloud pairing tag.', uri: null};
  } catch {
    return {ok: false, message: 'The tag could not be read. Hold it steady against the back of the phone and try again.', uri: null};
  } finally {
    await nfc.default.cancelTechnologyRequest().catch(() => undefined);
  }
}
