export async function findFilesTool(query:string){return {tool:'find_files',output:{query,results:[]}};}
export async function summarizeFileTool(fileId:string){return {tool:'summarize_file',output:{fileId,summary:'Summary placeholder. Connect to SummaryService.'}};}
export async function organizePhotosTool(folderId:string){return {tool:'organize_photos',output:{folderId,actions:['group_by_date','smart_album_suggestions']}};}
