export const syncQueue:any[]=[]; export const enqueue=(job:any)=>syncQueue.push({...job,createdAt:Date.now()});
