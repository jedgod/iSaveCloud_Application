import type PDFDocument from 'pdfkit';

type RenderInput = {
  doc: PDFDocument;
  data: any;
  hash: string;
  qrBuffer: Buffer;
  verificationUrl: string;
};

function safe(value: unknown, fallback = 'N/A'): string {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function fmt(value: unknown): string {
  if (!value) return 'N/A';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return safe(value);
  return d.toLocaleString();
}

export function renderPoliceRecoveryReport({ doc, data, hash, qrBuffer, verificationUrl }: RenderInput): void {
  const caseData = data?.case ?? {};
  const owner = {
    name: safe(caseData.owner_full_name),
    account: safe(caseData.owner_account_id),
    email: safe(caseData.owner_email),
    phone: safe(caseData.owner_phone),
  };

  doc.rect(10, 10, 575, 822).lineWidth(1).stroke('#1d4f91');

  doc.font('Helvetica-Bold').fontSize(20).fillColor('#082b57').text('POLICE RECOVERY REPORT', 24, 24);
  doc.font('Helvetica').fontSize(10).fillColor('#334155').text('Official Digital Evidence Report', 24, 50);

  doc.roundedRect(24, 72, 547, 24, 4).fill('#082b57');
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text(`Case: ${safe(caseData.case_id || caseData.id)}`, 32, 80);
  doc.text(`Status: ${safe(caseData.status)}`, 220, 80);
  doc.text(`Type: ${safe(caseData.type)}`, 380, 80);

  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(11).text('Owner', 24, 112);
  doc.font('Helvetica').fontSize(9)
    .text(`Name: ${owner.name}`, 24, 128)
    .text(`Account: ${owner.account}`, 24, 142)
    .text(`Email: ${owner.email}`, 24, 156)
    .text(`Phone: ${owner.phone}`, 24, 170);

  doc.font('Helvetica-Bold').fontSize(11).text('Device', 24, 198);
  doc.font('Helvetica').fontSize(9)
    .text(`Name: ${safe(caseData.device_name)}`, 24, 214)
    .text(`Model: ${safe(caseData.model)}`, 24, 228)
    .text(`IMEI: ${safe(caseData.imei)}`, 24, 242)
    .text(`Serial: ${safe(caseData.serial_number)}`, 24, 256)
    .text(`OS: ${safe(caseData.os_version)}`, 24, 270);

  doc.font('Helvetica-Bold').fontSize(11).text('Evidence Summary', 24, 300);
  doc.font('Helvetica').fontSize(9)
    .text(`Events: ${Number(data?.evidence?.length || 0)}`, 24, 316)
    .text(`Locations: ${Number(data?.locations?.length || 0)}`, 24, 330)
    .text(`Commands: ${Number(data?.commands?.length || 0)}`, 24, 344)
    .text(`Backups: ${Number(data?.backups?.length || 0)}`, 24, 358)
    .text(`Attachments: ${Number(data?.attachments?.length || 0)}`, 24, 372)
    .text(`Custody Records: ${Number(data?.custody?.length || 0)}`, 24, 386);

  doc.font('Helvetica-Bold').fontSize(11).text('Verification', 330, 112);
  doc.image(qrBuffer, 330, 130, { fit: [150, 150] });
  doc.font('Helvetica').fontSize(8)
    .fillColor('#334155')
    .text(`Verification ID: ${safe(data?.verificationId)}`, 330, 292)
    .text(`Generated At: ${fmt(data?.generatedAt)}`, 330, 306)
    .text(`SHA-256: ${hash.slice(0, 20)}...${hash.slice(-20)}`, 330, 320, { width: 230 })
    .text(`URL: ${verificationUrl}`, 330, 346, { width: 230 });

  doc.font('Helvetica').fontSize(8).fillColor('#64748b').text('Page 1 of 2', 500, 814);

  doc.addPage();
  doc.rect(10, 10, 575, 822).lineWidth(1).stroke('#1d4f91');

  doc.font('Helvetica-Bold').fontSize(16).fillColor('#082b57').text('Timeline and Custody', 24, 24);

  let y = 60;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Evidence Events', 24, y);
  y += 14;

  const evidenceRows = Array.isArray(data?.evidence) ? data.evidence.slice(0, 8) : [];
  if (!evidenceRows.length) {
    doc.font('Helvetica').fontSize(9).fillColor('#334155').text('No evidence events found.', 24, y);
    y += 16;
  } else {
    for (const row of evidenceRows) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a').text(safe(row.title || row.type), 24, y);
      doc.font('Helvetica').fontSize(8).fillColor('#475569').text(fmt(row.created_at || row.createdAt), 220, y);
      y += 12;
    }
  }

  y += 8;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Chain of Custody', 24, y);
  y += 14;

  const custodyRows = Array.isArray(data?.custody) ? data.custody.slice(0, 8) : [];
  if (!custodyRows.length) {
    doc.font('Helvetica').fontSize(9).fillColor('#334155').text('No custody records found.', 24, y);
  } else {
    for (const row of custodyRows) {
      doc.font('Helvetica').fontSize(8).fillColor('#334155').text(
        `${safe(row.action || row.event || 'ENTRY')} • ${safe(row.actor || row.by || 'SYSTEM')} • ${fmt(row.created_at || row.createdAt)}`,
        24,
        y,
        { width: 540 }
      );
      y += 11;
    }
  }

  doc.font('Helvetica').fontSize(8).fillColor('#64748b').text('Page 2 of 2', 500, 814);
}
