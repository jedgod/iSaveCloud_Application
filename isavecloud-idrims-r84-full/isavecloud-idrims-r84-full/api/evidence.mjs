import {matchDevice} from './match.mjs';
// Invoke only inside existing authorized evidence export workflow; no private photo bytes by default.
export async function imageEvidence(db,device){const image=await matchDevice(db,device);return {imageKind:image.kind,assetKey:image.assetKey,label:'Representative catalog illustration — not proof of ownership',modelId:image.modelId??null};}
