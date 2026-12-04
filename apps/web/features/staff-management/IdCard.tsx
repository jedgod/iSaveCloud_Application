'use client';

/**
 * The staff ID card, front and back, drawn at any size: every measurement is in container units (cqw), so the same markup
 * serves the on-screen preview and the printed CR80 card (85.6 × 54 mm).
 *  - Front: photo, name, role, email, issue and expiry dates, serial, live status, Code 128 barcode of the serial.
 *  - Back: credential rules, a QR code carrying the card's server-signed token, which opens verification inside iSaveCloud
 *    (sign-in required; the answer is the live card and account status), credential id, issue
 *    date, barcode, and the issuing administrator as the authorising signature.
 */
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import QRCode from 'qrcode';
import {Calendar, Check, Cloud, Mail, ShieldCheck, TriangleAlert} from 'lucide-react';
import {ROLE_META} from './staff-data';
import type {StaffRole} from './staff-data';

export type CardStatus = 'ACTIVE' | 'REVOKED' | 'SUPERSEDED' | 'EXPIRED';
export type IdCardData = {
  id: string; serial: string; userId: string; name: string; email: string; role: string; team: string | null;
  issuedAt: string; expiresAt: string; issuedBy: string; status: CardStatus; hasPhoto?: boolean;
  /** Server-signed token for the QR code (null if card signing is not configured on the server). */
  verifyToken?: string | null;
};

const ASPECT = 85.6 / 54;
const date = (iso: string) => new Date(iso).toLocaleDateString('en-US', {year: 'numeric', month: 'short', day: 'numeric'});
const roleLabel = (role: string) => ROLE_META[role as StaffRole]?.label.replace(/s$/, '') ?? role;
const initials = (card: IdCardData) => (card.name || card.email).split(/[\s@.]+/).filter(Boolean).map(part => part[0]).slice(0, 2).join('').toUpperCase();

/**
 * Where the QR code points: the ID Cards tab in the staff workspace (open to Staff, Admin and Super Admin; checking needs
 * the directory permission), which verifies the signed token on arrival. The code identifies the card and grants nothing:
 * whoever scans it still has to be signed in to iSaveCloud to see a result.
 */
export function verifyUrl(card: Pick<IdCardData, 'serial' | 'verifyToken'>): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/staff/staff-management?tab=idcards&verify=${encodeURIComponent(card.verifyToken || card.serial)}`;
}

// ---------------------------------------------------------------- Code 128 (set B)

// Bar/space module widths for symbol values 0–106 (106 is the stop pattern, 7 elements).
const CODE128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

/** Bars as [x, width] in modules, plus the total width including the 10-module quiet zones. */
export function code128B(text: string): {bars: Array<[number, number]>; width: number} {
  const values = [...text].map(character => {
    const code = character.charCodeAt(0) - 32;
    if (code < 0 || code > 94) throw new Error(`Code 128 B cannot encode "${character}".`);
    return code;
  });
  const checksum = values.reduce((sum, value, index) => sum + value * (index + 1), 104) % 103;
  const symbols = [104, ...values, checksum, 106];
  const bars: Array<[number, number]> = [];
  let x = 10;
  for (const symbol of symbols) {
    [...CODE128[symbol]].forEach((digit, index) => {
      const width = Number(digit);
      if (index % 2 === 0) bars.push([x, width]);
      x += width;
    });
  }
  return {bars, width: x + 10};
}

function Barcode({value, caption}: {value: string; caption?: boolean}): React.JSX.Element {
  const {bars, width} = code128B(value);
  return (
    <div style={{background: '#fff', borderRadius: '1.6cqw', padding: '1cqw 1.6cqw 0.6cqw', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'stretch', height: '100%'}}>
      <svg role="img" aria-label={`Barcode ${value}`} viewBox={`0 0 ${width} 40`} preserveAspectRatio="none" shapeRendering="crispEdges" style={{flex: 1, width: '100%', minHeight: 0}}>
        {bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={40} fill="#000" />)}
      </svg>
      {caption ? <span style={{fontSize: '2.3cqw', lineHeight: 1.1, textAlign: 'center', color: '#0f172a', fontWeight: 600, letterSpacing: '.04em', marginTop: '0.3cqw'}}>{value}</span> : null}
    </div>
  );
}

function useQr(text: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(text, {margin: 0, width: 360, errorCorrectionLevel: 'M', color: {dark: '#000000', light: '#ffffff'}})
      .then(result => { if (live) setUrl(result); })
      .catch(() => { if (live) setUrl(null); });
    return () => { live = false; };
  }, [text]);
  return url;
}

// ---------------------------------------------------------------- shared pieces

const frame: React.CSSProperties = {
  containerType: 'inline-size', width: '100%', aspectRatio: `${ASPECT}`, position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '4.2cqw',
  border: '0.45cqw solid #8b5cf6', color: '#fff', fontFamily: 'system-ui, "Segoe UI", Roboto, Arial, sans-serif',
  background: 'radial-gradient(ellipse at 100% 100%, rgba(124,58,237,.45), transparent 55%), radial-gradient(ellipse at 0% 0%, rgba(76,29,149,.35), transparent 50%), #0b0a26',
  boxShadow: '0 0 0 0.3cqw rgba(139,92,246,.25), 0 12px 35px rgba(76,29,149,.35)', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact', boxSizing: 'border-box',
};

/** Card-sized container: cqw units inside resolve against this width. */
function Sized({children, label}: {children: React.ReactNode; label: string}): React.JSX.Element {
  return <div role="group" aria-label={label} style={{containerType: 'inline-size', width: '100%'}}><div style={frame}>{children}</div></div>;
}

function Waves(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 63" preserveAspectRatio="none" style={{position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none'}}>
      {[0, 1, 2, 3, 4, 5].map(index => (
        <path key={index} d={`M ${40 + index * 4} 63 C ${60 + index * 3} ${50 - index * 2}, ${80 + index * 2} ${58 - index * 3}, 100 ${38 - index * 3}`} fill="none" stroke="rgba(167,139,250,.16)" strokeWidth=".25" />
      ))}
    </svg>
  );
}

function HeaderBar({staff}: {staff?: boolean}): React.JSX.Element {
  return (
    <div style={{height: '10cqw', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4.5cqw', position: 'relative',
      background: 'linear-gradient(100deg, #4c1d95 0%, #6d28d9 55%, #8b5cf6 78%, #6d28d9 100%)'}}>
      <span style={{display: 'flex', alignItems: 'center', gap: '1.6cqw', fontWeight: 800, fontSize: '5cqw', letterSpacing: '-.01em'}}>
        <Cloud aria-hidden="true" style={{width: '6cqw', height: '6cqw'}} strokeWidth={2.2} /> iSaveCloud
      </span>
      {staff ? (
        <span style={{display: 'flex', alignItems: 'center', gap: '1.4cqw', fontWeight: 800, fontSize: '4.1cqw', letterSpacing: '.03em'}}>
          <ShieldCheck aria-hidden="true" style={{width: '5.2cqw', height: '5.2cqw'}} strokeWidth={2.2} /> STAFF
        </span>
      ) : null}
    </div>
  );
}

const STATUS_STYLE: Record<CardStatus, {text: string; color: string; bg: string}> = {
  ACTIVE: {text: 'active', color: '#4ade80', bg: 'rgba(22,101,52,.35)'},
  EXPIRED: {text: 'expired', color: '#fbbf24', bg: 'rgba(146,64,14,.35)'},
  REVOKED: {text: 'revoked', color: '#fb7185', bg: 'rgba(159,18,57,.35)'},
  SUPERSEDED: {text: 'replaced', color: '#94a3b8', bg: 'rgba(51,65,85,.45)'},
};

const divider: React.CSSProperties = {height: '0.35cqw', background: 'linear-gradient(90deg, rgba(139,92,246,.9), rgba(167,139,250,.5) 70%, transparent)', margin: '0 4.5cqw'};

// ---------------------------------------------------------------- front

export function IdCardFront({card, photo}: {card: IdCardData; photo?: string | null}): React.JSX.Element {
  const status = STATUS_STYLE[card.status];
  return (
    <Sized label={`ID card front for ${card.name}`}>
      <Waves />
      <HeaderBar staff />
      <div style={{display: 'flex', gap: '3.2cqw', padding: '3.2cqw 4.5cqw 2.4cqw', position: 'relative'}}>
        <div style={{width: '21.5cqw', height: '25cqw', flexShrink: 0, borderRadius: '2.8cqw', border: '0.45cqw solid #a78bfa', overflow: 'hidden', background: '#2e1065',
          display: 'grid', placeItems: 'center', boxShadow: '0 0 2cqw rgba(139,92,246,.45)'}}>
          {photo
            // eslint-disable-next-line @next/next/no-img-element -- a data URL from the card record, printed as-is
            ? <img src={photo} alt={`Photo of ${card.name}`} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
            : <span aria-hidden="true" style={{fontSize: '9cqw', fontWeight: 800, color: '#ddd6fe'}}>{initials(card)}</span>}
        </div>
        <div style={{width: '0.3cqw', background: 'rgba(167,139,250,.55)', alignSelf: 'stretch'}} />
        <div style={{minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1.5cqw', justifyContent: 'center'}}>
          <span style={{fontSize: card.name.length > 18 ? '5.2cqw' : '6.4cqw', fontWeight: 800, lineHeight: 1.05, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'}}>{card.name || card.email}</span>
          <span style={{alignSelf: 'flex-start', background: 'linear-gradient(90deg, #7c3aed, #9333ea)', borderRadius: '99cqw', padding: '0.7cqw 2.6cqw', fontSize: '3.6cqw', fontWeight: 700}}>
            {roleLabel(card.role)}{card.team ? ` · ${card.team}` : ''}
          </span>
          <span style={{display: 'flex', alignItems: 'center', gap: '1.6cqw', fontSize: '2.9cqw', color: '#e2e8f0', whiteSpace: 'nowrap', overflow: 'hidden'}}>
            <Mail aria-hidden="true" style={{width: '3.6cqw', height: '3.6cqw', flexShrink: 0, color: '#c4b5fd'}} />
            <span style={{overflow: 'hidden', textOverflow: 'ellipsis'}}>{card.email}</span>
          </span>
          <span style={{display: 'flex', alignItems: 'center', gap: '1.6cqw', fontSize: '2.7cqw', color: '#e2e8f0', whiteSpace: 'nowrap'}}>
            <Calendar aria-hidden="true" style={{width: '3.6cqw', height: '3.6cqw', flexShrink: 0, color: '#c4b5fd'}} />
            Issued {date(card.issuedAt)} · Valid until {date(card.expiresAt)}
          </span>
        </div>
      </div>
      <div style={divider} />
      <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '3cqw', padding: '1.8cqw 4.5cqw 0', position: 'relative'}}>
        <div style={{display: 'flex', gap: '2cqw'}}>
          <span aria-hidden="true" style={{width: '0.9cqw', borderRadius: '1cqw', background: 'linear-gradient(#a78bfa, #6d28d9)'}} />
          <div style={{display: 'flex', flexDirection: 'column', gap: '0.5cqw'}}>
            <span style={{fontSize: '2.7cqw', color: '#cbd5e1'}}>Serial</span>
            <span style={{fontSize: '4.6cqw', fontWeight: 800, letterSpacing: '.02em', lineHeight: 1, whiteSpace: 'nowrap'}}>{card.serial}</span>
            <span style={{alignSelf: 'flex-start', marginTop: '0.8cqw', display: 'flex', alignItems: 'center', gap: '1cqw', borderRadius: '99cqw', border: `0.35cqw solid ${status.color}`,
              background: status.bg, color: '#fff', padding: '0.3cqw 2cqw 0.3cqw 0.7cqw', fontSize: '3.1cqw', fontWeight: 700}}>
              <span style={{display: 'grid', placeItems: 'center', width: '3.6cqw', height: '3.6cqw', borderRadius: '50%', background: status.color, color: '#052e16'}}>
                {card.status === 'ACTIVE' ? <Check aria-hidden="true" style={{width: '2.6cqw', height: '2.6cqw'}} strokeWidth={3.5} /> : <TriangleAlert aria-hidden="true" style={{width: '2.4cqw', height: '2.4cqw'}} strokeWidth={3} />}
              </span>
              {status.text}
            </span>
          </div>
        </div>
        <div style={{width: '37cqw', height: '12cqw', flexShrink: 0}}><Barcode value={card.serial} caption /></div>
      </div>
    </Sized>
  );
}

// ---------------------------------------------------------------- back

const RULES = [
  'This card remains the property of iSaveCloud.',
  'Display while on duty.',
  'Return upon separation or upon request.',
  'Report loss or suspected misuse immediately.',
];

export function IdCardBack({card}: {card: IdCardData}): React.JSX.Element {
  const qr = useQr(verifyUrl(card));
  const label: React.CSSProperties = {fontSize: '2.6cqw', color: '#cbd5e1'};
  const value: React.CSSProperties = {fontSize: '3.3cqw', fontWeight: 800, whiteSpace: 'nowrap'};
  const rule: React.CSSProperties = {width: '0.3cqw', alignSelf: 'stretch', background: 'rgba(167,139,250,.55)'};
  return (
    <Sized label={`ID card back for ${card.name}`}>
      <Waves />
      <HeaderBar />
      <div style={{display: 'flex', gap: '3cqw', padding: '2.2cqw 4.5cqw 1.4cqw', position: 'relative'}}>
        <div style={{flex: 1, minWidth: 0}}>
          <p style={{margin: 0, fontSize: '4.2cqw', fontWeight: 800, letterSpacing: '.01em', whiteSpace: 'nowrap'}}>STAFF CREDENTIAL SECURITY</p>
          <ul style={{listStyle: 'none', margin: '1.2cqw 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.7cqw'}}>
            {RULES.map(text => (
              <li key={text} style={{display: 'flex', alignItems: 'center', gap: '1.6cqw', fontSize: '2.6cqw', lineHeight: 1.2, color: '#e2e8f0'}}>
                <span aria-hidden="true" style={{width: '1.9cqw', height: '1.9cqw', borderRadius: '50%', background: '#8b5cf6', flexShrink: 0}} />{text}
              </li>
            ))}
          </ul>
        </div>
        <div style={{width: '16.5cqw', flexShrink: 0, borderRadius: '1.6cqw', overflow: 'hidden', background: '#6d28d9', border: '0.35cqw solid #a78bfa'}}>
          <div style={{background: '#fff', padding: '1.2cqw', aspectRatio: '1'}}>
            {qr
              // eslint-disable-next-line @next/next/no-img-element -- generated QR data URL
              ? <img src={qr} alt={`QR code to verify credential ${card.serial}`} style={{width: '100%', height: '100%', display: 'block', imageRendering: 'pixelated'}} />
              : null}
          </div>
          <p style={{margin: 0, padding: '0.5cqw 0.4cqw', textAlign: 'center', fontSize: '1.7cqw', fontWeight: 800, lineHeight: 1.15}}>SCAN TO VERIFY<br />CREDENTIAL</p>
        </div>
      </div>
      <div style={divider} />
      <div style={{display: 'flex', gap: '3cqw', padding: '1.3cqw 4.5cqw', position: 'relative'}}>
        <div style={{flex: 1.4}}><div style={label}>Credential ID:</div><div style={value}>{card.serial}</div></div>
        <span style={rule} />
        <div style={{flex: 1}}><div style={label}>Status:</div><div style={value}>Verify online</div></div>
        <span style={rule} />
        <div style={{flex: 1}}><div style={label}>Issued:</div><div style={value}>{date(card.issuedAt)}</div></div>
      </div>
      <div style={{display: 'flex', alignItems: 'stretch', gap: '3cqw', padding: '0 4.5cqw', position: 'relative'}}>
        <div style={{width: '37cqw', height: '10cqw', flexShrink: 0}}><Barcode value={card.serial} caption /></div>
        <span style={rule} />
        <div style={{flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end'}}>
          <span style={{fontFamily: '"Brush Script MT", "Segoe Script", "Lucida Handwriting", cursive', fontSize: '5cqw', lineHeight: 1, color: '#f1f5f9', whiteSpace: 'nowrap',
            maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis'}}>{card.issuedBy}</span>
          <span style={{alignSelf: 'stretch', height: '0.25cqw', background: 'rgba(167,139,250,.8)', margin: '0.6cqw 0'}} />
          <span style={{fontSize: '2.3cqw', color: '#e2e8f0'}}>Authorized Representative</span>
        </div>
      </div>
      <p style={{marginTop: 'auto', marginBottom: '1.6cqw', textAlign: 'center', fontSize: '2.3cqw', fontStyle: 'italic', color: '#e2e8f0', position: 'relative'}}>
        Verification requires an authorized iSaveCloud system.
      </p>
    </Sized>
  );
}

// ---------------------------------------------------------------- printing

/**
 * Prints both sides, one card per page at CR80 size, from this same document: the cards are rendered into a print-only
 * root and everything else is hidden for the duration of the print.
 */
export function PrintCard({card, photo, onDone}: {card: IdCardData; photo: string | null; onDone: () => void}): React.JSX.Element | null {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!mounted) return undefined;
    const finish = () => onDone();
    window.addEventListener('afterprint', finish);
    // Give the QR code a moment to render before the print dialog takes its snapshot.
    const timer = window.setTimeout(() => window.print(), 350);
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', finish); };
  }, [mounted, onDone]);
  if (!mounted) return null;
  return createPortal(
    <div className="isc-card-print" aria-hidden="true">
      <style>{`
        .isc-card-print{display:none}
        @media print{
          @page{size:85.6mm 54mm;margin:0}
          html,body{margin:0!important;padding:0!important;background:#fff!important}
          body>*:not(.isc-card-print){display:none!important}
          .isc-card-print{display:block!important}
          .isc-card-page{width:85.6mm;height:54mm;overflow:hidden;break-after:page;page-break-after:always}
          .isc-card-page:last-child{break-after:auto;page-break-after:auto}
          .isc-card-page *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
        }`}</style>
      <div className="isc-card-page"><IdCardFront card={card} photo={photo} /></div>
      <div className="isc-card-page"><IdCardBack card={card} /></div>
    </div>,
    document.body,
  );
}

/** Downscale a chosen image to a card-sized JPEG data URL (keeps uploads small). */
export function photoFromFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject(new Error('Choose a PNG, JPEG or WebP image.')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The image could not be read.'));
      image.onload = () => {
        // Crop to the 23:27 portrait frame, centred, at up to 460 × 540.
        const ratio = 23 / 27;
        const sourceRatio = image.width / image.height;
        const sw = sourceRatio > ratio ? image.height * ratio : image.width;
        const sh = sourceRatio > ratio ? image.height : image.width / ratio;
        const width = Math.min(460, Math.round(sw));
        const height = Math.round(width / ratio);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) { reject(new Error('The image could not be processed.')); return; }
        context.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 4, sw, sh, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
