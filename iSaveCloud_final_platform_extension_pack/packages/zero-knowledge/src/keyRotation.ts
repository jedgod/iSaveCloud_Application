export type KeyRotationPlan={oldKeyVersion:string;newKeyVersion:string;affectedFileIds:string[];rotateMetadata:boolean;rotateVaultItems:boolean};
export function createKeyRotationPlan(input:KeyRotationPlan){return {...input,status:'PLANNED',createdAt:new Date().toISOString()};}
