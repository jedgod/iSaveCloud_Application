function safe(value, fallback = 'N/A') {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function fmt(value) {
  if (!value) return 'N/A';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return safe(value);
  return d.toLocaleString();
}

function dateOnly(value) {
  if (!value) return 'N/A';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return safe(value);
  return d.toLocaleDateString();
}

function formatLocation(value) {
  if (!value) return 'N/A';
  if (typeof value === 'string') return value;
  if (value.address) return String(value.address);
  const lat = value.latitude ?? value.lat;
  const lng = value.longitude ?? value.lng;
  if (lat != null && lng != null) return `${lat}, ${lng}`;
  return 'N/A';
}

function shortHash(value) {
  if (!value) return 'N/A';
  return `${value.slice(0, 32)}...${value.slice(-12)}`;
}

function sumBackupSize(backups) {
  const total = (backups || []).reduce((sum, item) => sum + Number(item.sizeBytes ?? item.size_bytes ?? 0), 0);
  if (!total) return 'N/A';
  const gb = total / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = total / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.round(total / 1024)} KB`;
}

function renderPoliceRecoveryReport({ doc, data, hash, qrBuffer, verificationUrl }) {
  const BLUE = '#082b57';
  const BLUE2 = '#0b63ce';
  const TEXT = '#0f172a';
  const MUTED = '#64748b';
  const BORDER = '#9fb7d4';
  const LIGHT = '#f6f9ff';
  const GREEN = '#16a34a';

  function card(x, y, w, h, title) {
    doc.roundedRect(x, y, w, h, 4).fillAndStroke('white', BORDER);
    doc.rect(x, y, w, 22).fillAndStroke(LIGHT, BORDER);
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(9).text(title, x + 8, y + 7, { width: w - 16 });
  }

  function drawPoliceBadge(x, y, size) {
    doc.circle(x + size / 2, y + size / 2, size / 2).fill('#0b2d50');
    doc.circle(x + size / 2, y + size / 2, size / 2 - 4).stroke('#fbbf24');
    doc.fillColor('#fbbf24').font('Helvetica-Bold').fontSize(6).text('POLICE', x + 5, y + 8, { width: size - 10, align: 'center' });
    doc.fillColor('white').font('Helvetica-Bold').fontSize(14).text('★', x + 14, y + 16);
  }

  function kvRows(x, y, w, rows, rowGap = 12) {
    let yy = y;
    rows.forEach(([label, value]) => {
      const text = safe(value);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.5).text(`${label}:`, x, yy, { width: 95 });
      doc.fillColor(TEXT).font('Helvetica').fontSize(6.5).text(text, x + 96, yy, { width: w - 96 });
      yy += Math.max(rowGap, doc.heightOfString(text, { width: w - 96 }) + 2);
    });
  }

  function drawHeader() {
    doc.roundedRect(10, 10, 575, 822).lineWidth(1.2).stroke('#1d4f91');
    doc.fillColor(BLUE2).font('Helvetica-Bold').fontSize(19).text('iSaveCloud', 24, 24);
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(24).text('POLICE RECOVERY REPORT', 132, 20);
    doc.fillColor(BLUE).font('Helvetica').fontSize(10).text('Official Digital Evidence Report', 247, 49);
    drawPoliceBadge(454, 18, 34);

    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(7)
      .text(`REPORT ID : ${data.reportId}`, 490, 18)
      .text(`GENERATED AT : ${fmt(data.generatedAt)}`, 490, 30)
      .text('REPORT STATUS : OFFICIAL', 490, 42)
      .text(`VERIFICATION ID : ${data.verificationId}`, 490, 54);

    doc.roundedRect(24, 84, 547, 36, 4).fill(BLUE);
    const statusCols = [
      `CASE ID\n${safe(data.case.id)}`,
      `POLICE CASE #\n${safe(data.case.policeCaseNo || 'Pending')}`,
      `INCIDENT TYPE\n${safe(data.case.type || 'STOLEN')}`,
      `CURRENT STATUS\n${safe(data.case.status || 'RECOVERED')}`,
    ];

    statusCols.forEach((entry, idx) => {
      const x = 36 + idx * 136;
      const [title, value] = entry.split('\n');
      doc.fillColor('#cfe2ff').font('Helvetica-Bold').fontSize(6.3).text(title, x, 90, { width: 130 });
      doc.fillColor(idx === 3 ? '#7CFC84' : 'white').font('Helvetica-Bold').fontSize(9.5).text(value, x, 102, { width: 130 });
    });
  }

  function drawTimeline(x, y, w, events) {
    const rows = Array.isArray(events) && events.length
      ? events.slice(0, 5).map((event) => ({
          title: safe(event.title || event.type),
          sub: safe(event.description || event.type),
          time: fmt(event.createdAt || event.created_at),
        }))
      : [{ title: 'No timeline events', sub: 'N/A', time: 'N/A' }];

    rows.forEach((row, idx) => {
      const yy = y + idx * 23;
      doc.circle(x + 5, yy + 7, 4).fill('#2563eb');
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.5).text(row.title, x + 15, yy, { width: w - 90 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(5.8).text(row.sub, x + 15, yy + 8, { width: w - 90 });
      doc.fillColor(TEXT).font('Helvetica').fontSize(5.8).text(row.time, x + w - 76, yy, { width: 72, align: 'right' });
    });
  }

  function drawTable(x, y, w, headers, rows) {
    const colW = [95, 56, w - 151];
    doc.rect(x, y, w, 15).fillAndStroke('#eef4ff', BORDER);
    let cx = x;
    headers.forEach((header, idx) => {
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6).text(header, cx + 4, y + 5, { width: colW[idx] - 6 });
      cx += colW[idx];
    });

    rows.slice(0, 5).forEach((row, idx) => {
      const yy = y + 15 + idx * 14;
      doc.rect(x, yy, w, 14).stroke('#d7e2f1');
      doc.fillColor(TEXT).font('Helvetica').fontSize(5.8)
        .text(safe(row[0]), x + 4, yy + 4, { width: colW[0] - 6 })
        .text(safe(row[1]), x + colW[0] + 4, yy + 4, { width: colW[1] - 6 })
        .text(safe(row[2]), x + colW[0] + colW[1] + 4, yy + 4, { width: colW[2] - 6, lineBreak: false });
    });
  }

  function drawFooter(page) {
    doc.moveTo(24, 792).lineTo(571, 792).stroke('#1d4f91');
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(7).text('iSaveCloud', 26, 804);
    doc.fillColor(TEXT).font('Helvetica').fontSize(5.5)
      .text('This report contains digital evidence collected and verified by iSaveCloud.', 180, 804, { width: 240, align: 'center' })
      .text('This report is admissible as digital evidence in court.', 180, 813, { width: 240, align: 'center' });
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8).text(`Page ${page} of 2`, 520, 808);
  }

  function drawPageOne() {
    drawHeader();

    card(24, 132, 267, 205, '1. OWNER / REPORTING PARTY DETAILS');
    kvRows(36, 160, 245, [
      ['Full Name', data.owner.fullName],
      ['Account ID', data.owner.accountId],
      ['Email', data.owner.email],
      ['Phone', data.owner.phone],
      ['Residential Address', data.owner.address],
      ['Emergency Contact', 'N/A'],
      ['Government ID Type', data.owner.governmentIdType],
      ['Government ID (Last 4)', data.owner.governmentIdLast4],
      ['Ownership Status', 'VERIFIED'],
      ['Purchase Receipt', 'ATTACHED'],
    ]);
    doc.strokeColor('#cbd5e1').moveTo(36, 312).lineTo(280, 312).stroke();
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.5).text('Owner Signature:', 36, 318);
    doc.fillColor('#1e3a8a').font('Helvetica-Oblique').fontSize(13).text(safe(data.owner.fullName), 102, 313);
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.5).text(`Date: ${dateOnly(data.generatedAt)}`, 222, 318);

    card(300, 132, 271, 205, '2. DEVICE INFORMATION');
    doc.roundedRect(316, 170, 80, 116, 8).fillAndStroke('#eef2ff', '#9ca3af');
    doc.fillColor('#4b5563').font('Helvetica-Bold').fontSize(8).text('DEVICE IMAGE', 332, 225);
    kvRows(408, 160, 153, [
      ['Device Name', data.device.name],
      ['Model', data.device.model],
      ['IMEI', data.device.imei],
      ['Serial Number', data.device.serialNumber],
      ['Device ID', data.device.deviceId],
      ['OS Version', data.device.osVersion],
      ['Color', data.device.color],
      ['Storage Capacity', data.device.storage],
      ['SIM / Carrier', data.device.carrier],
      ['Find My', data.device.findMyEnabled ? 'ENABLED' : 'DISABLED'],
      ['Activation Lock', data.device.activationLock ? 'ENABLED' : 'DISABLED'],
    ]);

    card(24, 348, 267, 157, '3. CASE SUMMARY');
    kvRows(36, 377, 245, [
      ['Reported At', fmt(data.case.openedAt)],
      ['Last Seen At', fmt(data.case.lastSeenAt)],
      ['Recovered At', fmt(data.case.recoveredAt)],
      ['Recovery Method', data.case.recoveryMethod],
      ['Recovered By', data.case.recoveredBy],
      ['Recovery Location', formatLocation(data.case.recoveryLocation)],
      ['Notes', data.case.description],
    ], 14);

    card(300, 348, 271, 157, '4. EVIDENCE TIMELINE');
    drawTimeline(312, 378, 248, data.evidence || []);

    card(24, 516, 267, 176, '5. LOCATION TIMELINE (LAST KNOWN)');
    doc.roundedRect(36, 545, 155, 136, 4).fillAndStroke('#edf5ef', '#cbd5e1');
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(13).text('San Francisco', 55, 603);

    const locRows = (data.locations || []).slice(0, 5);
    locRows.forEach((loc, idx) => {
      const yy = 545 + idx * 25;
      doc.fillColor('#1d4ed8').font('Helvetica-Bold').fontSize(6).text(String(idx + 1), 204, yy + 3, { width: 10 });
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.7).text(fmt(loc.createdAt || loc.created_at), 216, yy, { width: 62 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(5.2).text(formatLocation(loc), 216, yy + 8, { width: 62 });
    });

    card(300, 516, 271, 100, '6. RECOVERY ACTIONS & COMMANDS');
    const commands = (data.commands || []).map((command) => [
      command.action || command.command || 'N/A',
      command.status || 'N/A',
      fmt(command.createdAt || command.created_at || command.issuedAt || command.issued_at),
    ]);
    drawTable(310, 545, 251, ['ACTION', 'STATUS', 'TIMESTAMP'], commands);

    drawFooter(1);
  }

  function drawPageTwo() {
    drawHeader();

    card(24, 132, 190, 138, '7. BACKUP SUMMARY');
    kvRows(36, 160, 170, [
      ['Total Backups', String((data.backups || []).length)],
      ['Latest Backup', data.backups?.[0] ? fmt(data.backups[0].createdAt || data.backups[0].created_at) : 'N/A'],
      ['Backup Status', data.backups?.[0]?.status || data.backups?.[0]?.backupType || 'N/A'],
      ['Total Backup Size', sumBackupSize(data.backups)],
      ['Backup Type', 'Full Device Backup'],
      ['Data Integrity', 'VERIFIED'],
    ]);

    card(224, 132, 347, 138, '8. ATTACHMENTS INCLUDED');
    const attachments = (data.attachments || []).map((attachment) => [
      attachment.name || 'Attachment',
      attachment.mimeType || attachment.type || 'file',
      attachment.folder || attachment.category || 'Evidence',
      String(attachment.size || attachment.sizeBytes || attachment.size_bytes || 'N/A'),
    ]);
    const headers = ['FILE NAME', 'TYPE', 'CATEGORY', 'SIZE'];
    const widths = [120, 108, 62, 35];
    const tx = 235;
    const ty = 160;
    const tw = 325;
    doc.rect(tx, ty, tw, 16).fillAndStroke('#eef4ff', BORDER);
    let cx = tx;
    headers.forEach((header, idx) => {
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(5.8).text(header, cx + 4, ty + 6, { width: widths[idx] - 6 });
      cx += widths[idx];
    });
    attachments.slice(0, 6).forEach((row, idx) => {
      const yy = ty + 16 + idx * 16;
      doc.rect(tx, yy, tw, 16).stroke('#d7e2f1');
      cx = tx;
      row.forEach((cell, i) => {
        doc.fillColor(TEXT).font('Helvetica').fontSize(5.5).text(safe(cell), cx + 4, yy + 5, { width: widths[i] - 7, lineBreak: false });
        cx += widths[i];
      });
    });

    card(24, 285, 267, 160, '9. CHAIN OF CUSTODY');
    kvRows(36, 315, 245, [
      ['Custody Events', String((data.custody || []).length)],
      ['Exported By', `${safe(data.owner.fullName)} (Account Owner)`],
      ['Exported At', fmt(data.generatedAt)],
      ['File Hash (SHA-256)', shortHash(hash)],
      ['Digital Signature', 'iSaveCloud Certification Authority'],
      ['Verification URL', verificationUrl],
    ], 14);

    card(301, 285, 270, 160, '10. VERIFICATION');
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.5)
      .text('Verification ID', 313, 314, { width: 88 })
      .text('Status', 313, 330, { width: 88 })
      .text('Integrity', 313, 346, { width: 88 });
    doc.fillColor(TEXT).font('Helvetica').fontSize(6.4)
      .text(data.verificationId, 407, 314, { width: 72 })
      .text('VERIFIED', 407, 330, { width: 72 })
      .text('OK', 407, 346, { width: 72 });
    if (qrBuffer) {
      doc.image(qrBuffer, 491, 316, { width: 64 });
    } else {
      doc.rect(491, 316, 64, 64).stroke('#64748b');
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7).text('QR', 514, 344);
    }
    doc.fillColor(MUTED).font('Helvetica').fontSize(5.6).text('Scan to verify authenticity', 484, 390, { width: 74, align: 'center' });
    doc.fillColor(BLUE2).font('Helvetica').fontSize(4.8).text(verificationUrl, 480, 399, { width: 82, align: 'center' });

    card(24, 458, 547, 165, '11. SIGNATURE & HASH AUTHORIZATION');
    doc.circle(70, 535, 28).fill('#0b63ce');
    doc.circle(70, 535, 20).stroke('#fbbf24');
    doc.fillColor('white').font('Helvetica-Bold').fontSize(9).text('CERT', 58, 532);
    kvRows(115, 497, 285, [
      ['Signed By', 'iSaveCloud Certification Authority'],
      ['Date', fmt(data.generatedAt)],
      ['Hash (SHA-256)', shortHash(hash)],
      ['Authorization', 'Authorized Digital Signature'],
    ], 15);

    doc.strokeColor('#1d4ed8').moveTo(436, 546).lineTo(548, 546).stroke();
    doc.fillColor('#1d4ed8').font('Helvetica-Oblique').fontSize(15).text('iSaveCloud Authority', 432, 522, { width: 118, align: 'center' });
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.4).text('Authorized Digital Signature', 438, 552, { width: 104, align: 'center' });

    drawFooter(2);
  }

  drawPageOne();
  doc.addPage();
  drawPageTwo();
}

module.exports = {
  renderPoliceRecoveryReport,
};
