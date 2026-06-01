export type BackgroundUploadJob={id:string;fileUri:string;destinationPath:string;status:'QUEUED'|'RUNNING'|'DONE'|'FAILED'};
const queue:BackgroundUploadJob[]=[];
export function enqueueBackgroundUpload(fileUri:string,destinationPath:string){const job={id:Math.random().toString(36).slice(2),fileUri,destinationPath,status:'QUEUED' as const};queue.push(job);return job;}
export function listBackgroundUploads(){return queue;}
