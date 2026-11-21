import { Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "crypto";
import { mkdir, readFile, writeFile, access, rm, stat } from "fs/promises";
import { constants as fsConstants, existsSync } from "fs";
import { execFile } from "child_process";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { PrismaService } from "../prisma/prisma.service";
import {
  decryptFileContent,
  encryptFileContent,
  resolveStoragePath,
  safePreviewInputPath,
} from "../lib/secure-file-storage";

const execFileAsync = promisify(execFile);

const storageRoots = [
  path.resolve(process.cwd(), "storage/secure-files"),
  path.resolve(__dirname, "../../storage/secure-files"),
];

function normalizeBase64(contentBase64: string) {
  return String(contentBase64 || "").replace(/^data:[^;]+;base64,/, "");
}

function storagePath(storageKey: string, root = storageRoots[0]) {
  return resolveStoragePath(root, storageKey);
}

async function writeSecureFile(storageKey: string, contentBase64: string) {
  const filePath = storagePath(storageKey);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    encryptFileContent(Buffer.from(normalizeBase64(contentBase64), "base64")),
  );
  return filePath;
}

async function readSecureFile(storageKey: string) {
  for (const root of storageRoots) {
    const filePath = storagePath(storageKey, root);
    try {
      await access(filePath, fsConstants.R_OK);
      return decryptFileContent(await readFile(filePath));
    } catch {
      continue;
    }
  }

  return decryptFileContent(await readFile(storagePath(storageKey)));
}

@Injectable()
export class FilesService {
  constructor(private prisma: PrismaService) {}

  async listFiles(query?: string, folder?: string, sensitivity?: string) {
    return this.prisma.secureFile.findMany({
      where: {
        AND: [
          query
            ? {
                OR: [
                  { name: { contains: query, mode: "insensitive" } },
                  { folder: { contains: query, mode: "insensitive" } },
                  { ownerName: { contains: query, mode: "insensitive" } },
                ],
              }
            : {},
          folder && folder !== "All" ? { folder } : {},
          sensitivity && sensitivity !== "All" ? { sensitivity } : {},
          { status: "ACTIVE" },
        ],
      },
      orderBy: { updatedAt: "desc" },
      include: {
        activities: {
          orderBy: { createdAt: "desc" },
          take: 3,
        },
      },
    });
  }

  async listActivity() {
    return this.prisma.fileActivityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { file: true },
    });
  }

  async uploadFile(body: any) {
    const checksum = createHash("sha256")
      .update(`${body.name}-${Date.now()}-${randomBytes(8).toString("hex")}`)
      .digest("hex");
    const storageKey = `secure-files/${checksum}`;
    const contentBase64 = body.contentBase64 ? String(body.contentBase64) : "";

    if (!contentBase64) {
      throw new Error("contentBase64 is required");
    }
    await writeSecureFile(storageKey, contentBase64);

    return this.prisma.secureFile.create({
      data: {
        name: body.name,
        folder: body.folder ?? "Evidence",
        mimeType: body.mimeType ?? "application/octet-stream",
        sizeBytes: Number(body.sizeBytes ?? 0),
        ownerName: body.ownerName ?? "Jerry Coffie",
        sensitivity: body.sensitivity ?? "PRIVATE",
        encrypted: true,
        scanned: false,
        versioned: true,
        checksum,
        storageKey,
        activities: {
          create: [
            {
              actorName: body.ownerName ?? "Jerry Coffie",
              action: "FILE_UPLOADED",
              result: "SUCCESS",
              ipAddress: body.ipAddress ?? "127.0.0.1",
              device: body.device ?? "Web Dashboard",
            },
            {
              actorName: "System",
              action: "ENCRYPTION_COMPLETED",
              result: "SUCCESS",
              metadata: { algorithm: "AES-256-GCM" },
            },
            {
              actorName: "System",
              action: "MALWARE_SCAN_PENDING",
              result: "PENDING",
              metadata: { reason: "No malware scanning provider is configured." },
            },
          ],
        },
      },
      include: { activities: true },
    });
  }

  async backfillFileContent(id: string, contentBase64: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException("File not found");

    if (!contentBase64) {
      throw new NotFoundException("No content provided for backfill");
    }

    await writeSecureFile(file.storageKey, contentBase64);

    return {
      ok: true,
      id: file.id,
      storageKey: file.storageKey,
    };
  }

  async getFileContent(id: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== "ACTIVE") {
      throw new NotFoundException("File not found");
    }

    if (!file.storageKey) {
      throw new NotFoundException("Stored file bytes not found");
    }

    const buffer = await readSecureFile(file.storageKey);

    await this.prisma.fileActivityLog.create({
      data: {
        fileId: file.id,
        actorName: "Jerry Coffie",
        action: "FILE_VIEWED",
        result: "SUCCESS",
        device: "Web Dashboard",
      },
    });

    return {
      name: file.name,
      mimeType: normalizeMime(file.name, file.mimeType),
      buffer,
    };
  }

  async getPreviewFile(id: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });

    if (!file || !file.storageKey || !existsSync(file.storageKey)) {
      throw new NotFoundException("Stored file not found");
    }

    const ext = path.extname(file.name).toLowerCase();

    if ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf"].includes(ext)) {
      return {
        name: file.name,
        mimeType: normalizeMime(file.name, file.mimeType),
        buffer: await readFile(file.storageKey),
      };
    }

    if (![".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"].includes(ext)) {
      throw new NotFoundException("Preview not supported for this file type");
    }

    return this.convertOfficeToPdf(file.storageKey, file.name);
  }

  private async convertOfficeToPdf(storagePath: string, fileName: string) {
    const ext = path.extname(fileName).toLowerCase();
    const workDir = path.join(tmpdir(), `isave-preview-${randomUUID()}`);

    await mkdir(workDir, { recursive: true });

    const inputPath = safePreviewInputPath(workDir, fileName);
    await writeFile(inputPath, await readFile(storagePath));

    try {
      await execFileAsync(resolveSoffice(), [
        "--headless",
        "--convert-to",
        "pdf",
        "--outdir",
        workDir,
        inputPath,
      ]);

      const outputPath = path.join(workDir, `${path.basename(fileName, ext)}.pdf`);

      if (!existsSync(outputPath)) {
        throw new NotFoundException("Office preview conversion failed");
      }

      await stat(outputPath);

      const buffer = await readFile(outputPath);

      return {
        name: `${path.basename(fileName, ext)}.pdf`,
        mimeType: "application/pdf",
        buffer,
      };
    } finally {
      setTimeout(() => {
        rm(workDir, { recursive: true, force: true }).catch(() => {});
      }, 30000);
    }
  }

  async logFileView(id: string, body: any) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== "ACTIVE") {
      throw new NotFoundException("File not found");
    }

    return this.prisma.fileActivityLog.create({
      data: {
        fileId: id,
        actorName: body?.actorName ?? "Jerry Coffie",
        action: "FILE_PREVIEW_OPENED",
        result: "SUCCESS",
        ipAddress: body?.ipAddress,
        device: body?.device ?? "Web Dashboard",
        metadata: {
          viewer: body?.viewer ?? "enterprise-file-viewer",
        },
      },
    });
  }

  async deleteFile(id: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException("File not found");

    await this.prisma.fileActivityLog.create({
      data: {
        fileId: id,
        actorName: "Jerry Coffie",
        action: "FILE_DELETED",
        result: "SUCCESS",
        device: "Web Dashboard",
      },
    });

    return this.prisma.secureFile.update({
      where: { id },
      data: { status: "DELETED" },
    });
  }

  async shareFile(id: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException("File not found");

    return this.prisma.secureFile.update({
      where: { id },
      data: {
        shared: true,
        activities: {
          create: {
            actorName: "Jerry Coffie",
            action: "SECURE_SHARE_CREATED",
            result: "SUCCESS",
            device: "Web Dashboard",
          },
        },
      },
    });
  }

  async restoreVersion(id: string) {
    const file = await this.prisma.secureFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException("File not found");

    await this.prisma.fileActivityLog.create({
      data: {
        fileId: id,
        actorName: "Jerry Coffie",
        action: "VERSION_RESTORE_REQUESTED",
        result: "SUCCESS",
        device: "Web Dashboard",
      },
    });

    return { ok: true };
  }

  async summary() {
    const [total, encrypted, restricted, recentUploads, failedScans] =
      await Promise.all([
        this.prisma.secureFile.count({ where: { status: "ACTIVE" } }),
        this.prisma.secureFile.count({
          where: { encrypted: true, status: "ACTIVE" },
        }),
        this.prisma.secureFile.count({
          where: { sensitivity: "RESTRICTED", status: "ACTIVE" },
        }),
        this.prisma.fileActivityLog.count({
          where: { action: "FILE_UPLOADED" },
        }),
        this.prisma.fileActivityLog.count({
          where: { action: "MALWARE_SCAN_COMPLETED", result: "FAILED" },
        }),
      ]);

    return {
      total,
      encrypted,
      restricted,
      recentUploads,
      failedScans,
      updatedAt: new Date(),
    };
  }
}

function normalizeMime(name: string, mime?: string | null) {
  const ext = path.extname(name).toLowerCase();

  if (mime === "image/jpg") return "image/jpeg";
  if (mime) return mime;

  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";

  return "application/octet-stream";
}

function resolveSoffice() {
  if (process.env.LIBREOFFICE_PATH) {
    return process.env.LIBREOFFICE_PATH.replaceAll('"', "");
  }

  if (process.platform === "win32") {
    return "C:\\Program Files\\LibreOffice\\program\\soffice.exe";
  }

  return "soffice";
}
