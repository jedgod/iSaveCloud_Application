import { mobileApi } from "../../services/api/client";

export async function listFiles() {
  const { data } = await mobileApi.get("/files");
  return data;
}

export async function createUploadUrl(input: { fileName: string; contentType: string; size: number }) {
  const { data } = await mobileApi.post("/files/upload-url", input);
  return data;
}

export async function completeUpload(id: string) {
  const { data } = await mobileApi.post(`/files/${id}/complete`);
  return data;
}

export async function getDownloadUrl(id: string) {
  const { data } = await mobileApi.get(`/files/${id}/download-url`);
  return data;
}
