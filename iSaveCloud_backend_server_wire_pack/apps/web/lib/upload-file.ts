import { api } from "./api";

export async function uploadBrowserFile(file: File) {
  const result = await api.files.createUploadUrl({
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    size: file.size
  });

  await fetch(result.uploadUrl, {
    method: result.method || "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file
  });

  return api.files.complete(result.file.id);
}
