// R8.3: NFC hand-off of the registration link. A tag holds the same one-time link the web registration screen shows as a QR code
// (isavecloud://register-location?deviceId=...&code=...). Reading a tag goes through the same consent and paired-scan path as the QR.
//
// This needs the native module `react-native-nfc-manager`, which is NOT part of the current app build. It is loaded lazily and optionally: while the
// module is absent every function here reports "not available" and the screens hide the NFC buttons, so nothing breaks. To turn it on, add the
// dependency, rebuild the native app (an Expo development build; the module is not in Expo Go) and use a device with NFC.
// A tag is only a carrier: the link's code is one-time and expires after ten minutes, so a copied or old tag cannot register a location later.
type Nfc = {
  default: {start: () => Promise<void>; isSupported: () => Promise<boolean>; isEnabled: () => Promise<boolean>; requestTechnology: (tech: unknown) => Promise<unknown>;
    cancelTechnologyRequest: () => Promise<void>; getTag: () => Promise<{ndefMessage?: Array<{payload: number[]}>} | null>; ndefHandler: {writeNdefMessage: (bytes: number[]) => Promise<void>}};
  NfcTech: {Ndef: unknown};
  Ndef: {encodeMessage: (records: unknown[]) => number[]; uriRecord: (uri: string) => unknown; uri: {decodePayload: (payload: Uint8Array | number[]) => string}};
};

function load(): Nfc | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-nfc-manager') as Nfc;
  } catch {
    return null;
  }
}

export type NfcResult = {ok: boolean; message: string};
export const nfcModuleAvailable = (): boolean => load() !== null;

async function ready(): Promise<{nfc: Nfc} | NfcResult> {
  const nfc = load();
  if (!nfc) return {ok: false, message: 'NFC is not available in this version of the app.'};
  try {
    if (!(await nfc.default.isSupported())) return {ok: false, message: 'This phone has no NFC.'};
    await nfc.default.start();
    if (!(await nfc.default.isEnabled())) return {ok: false, message: 'Turn on NFC in the phone settings and try again.'};
  } catch {
    return {ok: false, message: 'NFC could not be started on this phone.'};
  }
  return {nfc};
}

/** Writes the registration link to a tag the person holds against the back of the phone. */
export async function writeRegistrationTag(link: string): Promise<NfcResult> {
  const state = await ready();
  if (!('nfc' in state)) return state;
  const {nfc} = state;
  try {
    await nfc.default.requestTechnology(nfc.NfcTech.Ndef);
    await nfc.default.ndefHandler.writeNdefMessage(nfc.Ndef.encodeMessage([nfc.Ndef.uriRecord(link)]));
    return {ok: true, message: 'The tag is written. It stops working after ten minutes or one use.'};
  } catch {
    return {ok: false, message: 'The tag could not be written. Hold it steady against the back of the phone and try again.'};
  } finally {
    await nfc.default.cancelTechnologyRequest().catch(() => undefined);
  }
}

/** Reads a registration link from a tag. Returns the link text only; the caller validates it. */
export async function readRegistrationTag(): Promise<NfcResult & {link: string | null}> {
  const state = await ready();
  if (!('nfc' in state)) return {...state, link: null};
  const {nfc} = state;
  try {
    await nfc.default.requestTechnology(nfc.NfcTech.Ndef);
    const tag = await nfc.default.getTag();
    const record = tag?.ndefMessage?.[0];
    const link = record ? nfc.Ndef.uri.decodePayload(record.payload) : null;
    return link ? {ok: true, message: 'Tag read.', link} : {ok: false, message: 'That tag does not hold a registration link.', link: null};
  } catch {
    return {ok: false, message: 'The tag could not be read. Hold it steady against the back of the phone and try again.', link: null};
  } finally {
    await nfc.default.cancelTechnologyRequest().catch(() => undefined);
  }
}
