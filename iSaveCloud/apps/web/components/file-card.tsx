import type { CloudFile } from "@isavecloud/shared";
export function FileCard({ file }: { file: CloudFile }) { return <div className="card"><b>{file.name}</b><p className="muted">{file.kind} • {(file.size/1024/1024).toFixed(1)} MB</p><p>{file.encrypted ? "Encrypted" : "Standard"}</p></div>; }
