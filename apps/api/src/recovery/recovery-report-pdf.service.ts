import { Injectable, NotFoundException } from "@nestjs/common";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class RecoveryReportPdfService {
  constructor(private readonly prisma: PrismaService) {}

  async generatePdf(userId: string, caseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: { id: caseId, userId },
      include: {
        evidence: { orderBy: { createdAt: "asc" } },
        locations: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!recoveryCase) throw new NotFoundException("Recovery case not found");

    const device = await this.prisma.device.findFirst({
      where: {
        id: recoveryCase.deviceId,
        userId,
      },
    });

    const pdf = await PDFDocument.create();
    let page = pdf.addPage([612, 792]);

    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

    let y = 740;

    const write = (text: string, size = 10, isBold = false) => {
      if (y < 60) {
        page = pdf.addPage([612, 792]);
        y = 740;
      }

      page.drawText(String(text).slice(0, 105), {
        x: 50,
        y,
        size,
        font: isBold ? bold : font,
        color: rgb(0.08, 0.08, 0.08),
      });

      y -= size + 8;
    };

    write("iSaveCloud Police Investigation Report", 18, true);
    write(`Generated: ${new Date().toISOString()}`);
    write(`Report ID: POL-${recoveryCase.id}`);
    y -= 12;

    write("Case Information", 14, true);
    write(`Case ID: ${recoveryCase.id}`);
    write(`Type: ${recoveryCase.type}`);
    write(`Status: ${recoveryCase.status}`);
    write(`Police Case No: ${recoveryCase.policeCaseNo ?? "N/A"}`);
    write(`Opened At: ${recoveryCase.openedAt.toISOString()}`);
    write(`Description: ${recoveryCase.description ?? "N/A"}`);

    y -= 12;
    write("Device Information", 14, true);
    write(`Device Name: ${device?.name ?? "N/A"}`);
    write(`Model: ${device?.model ?? "N/A"}`);
    write(`IMEI: ${device?.imei ?? "N/A"}`);
    write(`Serial Number: ${device?.serialNumber ?? "N/A"}`);
    write(`Status: ${device?.status ?? "N/A"}`);

    y -= 12;
    write("Evidence Timeline", 14, true);

    for (const item of recoveryCase.evidence) {
      write(`${item.createdAt.toISOString()} - ${item.type} - ${item.title}`, 9);
      if (item.description) write(`Description: ${item.description}`, 8);
    }

    y -= 12;
    write("Location Timeline", 14, true);

    for (const point of recoveryCase.locations) {
      write(
        `${point.createdAt.toISOString()} - Lat: ${point.lat}, Lng: ${point.lng}, Accuracy: ${
          point.accuracy ?? "N/A"
        }`,
        9
      );
    }

    y -= 16;
    write("Chain-of-Custody Statement", 14, true);
    write(
      "This report was generated from iSaveCloud recovery case records, device registration data, location timeline, and evidence logs.",
      9
    );

    const bytes = await pdf.save();

    return Buffer.from(bytes);
  }
}
