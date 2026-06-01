export async function encryptText(value:string){ return btoa(value); } export async function decryptText(value:string){ return atob(value); }
