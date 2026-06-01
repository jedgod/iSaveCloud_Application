export const isSessionValid=(expiresAt:number)=>Date.now()<expiresAt;
