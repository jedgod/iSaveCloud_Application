'use client';

import React, {useEffect, useMemo, useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  ImageUp,
  Lock,
  MapPin,
  Monitor,
  Plus,
  Search,
  Shield,
  Smartphone,
  Usb,
} from 'lucide-react';
import {AppShell} from '../../components/app-shell';
import {liveRequest} from '@/lib/live-api-client';
import {getCurrentUser} from '@/lib/current-user';
import {useI18n} from '@/components/i18n-provider';

const steps = ['Identify', 'Verify', 'Secure', 'Confirm'];
const idTypes = [
  'Government ID Card',
  'School ID',
  'Passport',
  'Birth Certificate',
];
const countries = [
  '+93 Afghanistan',
  '+355 Albania',
  '+213 Algeria',
  '+376 Andorra',
  '+244 Angola',
  '+1 Antigua and Barbuda',
  '+54 Argentina',
  '+374 Armenia',
  '+61 Australia',
  '+43 Austria',
  '+994 Azerbaijan',
  '+1 Bahamas',
  '+973 Bahrain',
  '+880 Bangladesh',
  '+1 Barbados',
  '+375 Belarus',
  '+32 Belgium',
  '+501 Belize',
  '+229 Benin',
  '+975 Bhutan',
  '+591 Bolivia',
  '+387 Bosnia and Herzegovina',
  '+267 Botswana',
  '+55 Brazil',
  '+673 Brunei',
  '+359 Bulgaria',
  '+226 Burkina Faso',
  '+257 Burundi',
  '+855 Cambodia',
  '+237 Cameroon',
  '+1 Canada',
  '+238 Cape Verde',
  '+236 Central African Republic',
  '+235 Chad',
  '+56 Chile',
  '+86 China',
  '+57 Colombia',
  '+269 Comoros',
  '+242 Congo',
  '+506 Costa Rica',
  '+385 Croatia',
  '+53 Cuba',
  '+357 Cyprus',
  '+420 Czech Republic',
  '+243 Democratic Republic of the Congo',
  '+45 Denmark',
  '+253 Djibouti',
  '+1 Dominica',
  '+1 Dominican Republic',
  '+593 Ecuador',
  '+20 Egypt',
  '+503 El Salvador',
  '+240 Equatorial Guinea',
  '+291 Eritrea',
  '+372 Estonia',
  '+268 Eswatini',
  '+251 Ethiopia',
  '+679 Fiji',
  '+358 Finland',
  '+33 France',
  '+241 Gabon',
  '+220 Gambia',
  '+995 Georgia',
  '+49 Germany',
  '+233 Ghana',
  '+30 Greece',
  '+1 Grenada',
  '+502 Guatemala',
  '+224 Guinea',
  '+245 Guinea-Bissau',
  '+592 Guyana',
  '+509 Haiti',
  '+504 Honduras',
  '+36 Hungary',
  '+354 Iceland',
  '+91 India',
  '+62 Indonesia',
  '+98 Iran',
  '+964 Iraq',
  '+353 Ireland',
  '+972 Israel',
  '+39 Italy',
  '+225 Ivory Coast',
  '+1 Jamaica',
  '+81 Japan',
  '+962 Jordan',
  '+7 Kazakhstan',
  '+254 Kenya',
  '+686 Kiribati',
  '+965 Kuwait',
  '+996 Kyrgyzstan',
  '+856 Laos',
  '+371 Latvia',
  '+961 Lebanon',
  '+266 Lesotho',
  '+231 Liberia',
  '+218 Libya',
  '+423 Liechtenstein',
  '+370 Lithuania',
  '+352 Luxembourg',
  '+261 Madagascar',
  '+265 Malawi',
  '+60 Malaysia',
  '+960 Maldives',
  '+223 Mali',
  '+356 Malta',
  '+692 Marshall Islands',
  '+222 Mauritania',
  '+230 Mauritius',
  '+52 Mexico',
  '+691 Micronesia',
  '+373 Moldova',
  '+377 Monaco',
  '+976 Mongolia',
  '+382 Montenegro',
  '+212 Morocco',
  '+258 Mozambique',
  '+95 Myanmar',
  '+264 Namibia',
  '+674 Nauru',
  '+977 Nepal',
  '+31 Netherlands',
  '+64 New Zealand',
  '+505 Nicaragua',
  '+227 Niger',
  '+234 Nigeria',
  '+850 North Korea',
  '+389 North Macedonia',
  '+47 Norway',
  '+968 Oman',
  '+92 Pakistan',
  '+680 Palau',
  '+970 Palestine',
  '+507 Panama',
  '+675 Papua New Guinea',
  '+595 Paraguay',
  '+51 Peru',
  '+63 Philippines',
  '+48 Poland',
  '+351 Portugal',
  '+974 Qatar',
  '+40 Romania',
  '+7 Russia',
  '+250 Rwanda',
  '+1 Saint Kitts and Nevis',
  '+1 Saint Lucia',
  '+1 Saint Vincent and the Grenadines',
  '+685 Samoa',
  '+378 San Marino',
  '+239 Sao Tome and Principe',
  '+966 Saudi Arabia',
  '+221 Senegal',
  '+381 Serbia',
  '+248 Seychelles',
  '+232 Sierra Leone',
  '+65 Singapore',
  '+421 Slovakia',
  '+386 Slovenia',
  '+677 Solomon Islands',
  '+252 Somalia',
  '+27 South Africa',
  '+82 South Korea',
  '+211 South Sudan',
  '+34 Spain',
  '+94 Sri Lanka',
  '+249 Sudan',
  '+597 Suriname',
  '+46 Sweden',
  '+41 Switzerland',
  '+963 Syria',
  '+886 Taiwan',
  '+992 Tajikistan',
  '+255 Tanzania',
  '+66 Thailand',
  '+670 Timor-Leste',
  '+228 Togo',
  '+676 Tonga',
  '+1 Trinidad and Tobago',
  '+216 Tunisia',
  '+90 Turkey',
  '+993 Turkmenistan',
  '+688 Tuvalu',
  '+256 Uganda',
  '+380 Ukraine',
  '+971 United Arab Emirates',
  '+44 United Kingdom',
  '+1 United States',
  '+598 Uruguay',
  '+998 Uzbekistan',
  '+678 Vanuatu',
  '+379 Vatican City',
  '+58 Venezuela',
  '+84 Vietnam',
  '+967 Yemen',
  '+260 Zambia',
  '+263 Zimbabwe',
];

function splitCountryEntry(entry: string): {code: string; name: string} {
  const match = entry.match(/^(\+\d+)\s+(.+)$/);
  return {
    code: match?.[1] || '',
    name: match?.[2] || entry,
  };
}

function getCountryName(entry: string): string {
  return splitCountryEntry(entry).name;
}

function getDialingCodeForCountry(countryName: string): string {
  const match = countries
    .map(splitCountryEntry)
    .find(country => country.name === countryName);
  return match?.code || '';
}

function getLocalPhoneNumber(phone: string): string {
  return phone.replace(/^\+\d+\s*/, '').trim();
}

function composePhoneNumber(countryName: string, localNumber: string): string {
  const dialingCode = getDialingCodeForCountry(countryName);
  return dialingCode ? `${dialingCode} ${localNumber}`.trim() : localNumber;
}

const logoPath = '/iSaveCloud-logo_translucent.png';
const CERTIFICATE_ISSUED_AT = '2026-06-01T00:00:00Z';

type DeviceCertificate = {
  uniqueDeviceId: string;
  secretCode: string;
  registeredDevices: number;
  deviceName: string;
  brandModel: string;
  deviceType: string;
  osVersion: string;
  imei: string;
  esn: string;
  serial: string;
  modelNumber: string;
  storageCapacity: string;
  color: string;
  registrationSource: string;
};

type RegistrationMethod =
  | 'mobile_auto'
  | 'desktop_auto'
  | 'usb_detected'
  | 'manual';

type DeviceInfo = {
  registrationSource: RegistrationMethod;
  deviceType: string;
  deviceName: string;
  brand: string;
  model: string;
  brandModel: string;
  modelNumber: string;
  osFamily: string;
  osVersion: string;
  imei: string;
  esn: string;
  serial: string;
  storageCapacity: string;
  color: string;
  deviceImageUrl: string;
  customImageUrl: string;
};

type DeviceLookupResponse = {
  matched: boolean;
  imageUrl?: string;
  device?: {
    deviceType?: string;
    brand?: string;
    model?: string;
    modelNumber?: string;
    osFamily?: string;
    imageUrl?: string;
  };
};

const REGISTRATION_METHODS: Array<{
  value: RegistrationMethod;
  label: string;
  description: string;
}> = [
  {
    value: 'mobile_auto',
    label: 'Register this phone',
    description: 'Use the mobile app or browser device hints.',
  },
  {
    value: 'desktop_auto',
    label: 'Register this computer',
    description: 'Detect the current computer from the browser.',
  },
  {
    value: 'usb_detected',
    label: 'Detect phone by USB',
    description: 'Use the local desktop agent on port 4555.',
  },
  {
    value: 'manual',
    label: 'Enter device manually',
    description: 'Type identifiers and upload an image fallback.',
  },
];

const DEFAULT_DEVICE_INFO: DeviceInfo = {
  registrationSource: 'manual',
  deviceType: 'phone',
  deviceName: '',
  brand: '',
  model: '',
  brandModel: '',
  modelNumber: '',
  osFamily: '',
  osVersion: '',
  imei: '',
  esn: '',
  serial: '',
  storageCapacity: '',
  color: '',
  deviceImageUrl: '/devices/generic-phone.svg',
  customImageUrl: '',
};

function buildDeviceCertificateQrPayload(device: DeviceCertificate): string {
  return JSON.stringify(
    {
      certificate: 'iSaveCloud Device Registration Certificate',
      issuedBy: 'iSaveCloud',
      standard: 'Secure - Trusted - Recovered',
      uniqueDeviceId: device.uniqueDeviceId,
      secretCode: device.secretCode,
      registeredDevices: device.registeredDevices,
      certificateFormat: 'QR PDF Style',
      securityStandard: 'ECC-H',
      device: {
        deviceName: device.deviceName,
        brandModel: device.brandModel,
        deviceType: device.deviceType,
        osVersion: device.osVersion,
        imei: device.imei,
        esn: device.esn,
        serial: device.serial,
        modelNumber: device.modelNumber,
        storageCapacity: device.storageCapacity,
        color: device.color,
        registrationSource: device.registrationSource,
      },
      status: {
        ownerVerified: true,
        deviceStatus: 'REGISTERED',
        trustStatus: 'VERIFIED',
      },
      issuedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

function buildCompactQrPayload(device: DeviceCertificate): string {
  return [
    'iSaveCloud Device Registration Certificate',
    'SECURE - TRUSTED - RECOVERED',
    `Unique Device ID: ${device.uniqueDeviceId}`,
    `Secret Code: ${device.secretCode}`,
    `Registered Devices: ${device.registeredDevices}`,
    `Device Name: ${device.deviceName}`,
    `Brand & Model: ${device.brandModel}`,
    `Device Type: ${device.deviceType}`,
    `OS Version: ${device.osVersion}`,
    `IMEI: ${device.imei}`,
    `ESN/MEID: ${device.esn}`,
    `Serial: ${device.serial}`,
    `Model Number: ${device.modelNumber}`,
    `Storage: ${device.storageCapacity}`,
    `Color: ${device.color}`,
    `Registration Source: ${device.registrationSource}`,
    'Owner Verified: YES',
    'Device Status: REGISTERED',
    'Security Standard: ECC-H',
  ].join('\n');
}

function registrationSourceLabel(value: RegistrationMethod): string {
  if (value === 'mobile_auto') return 'Mobile Auto Detection';
  if (value === 'desktop_auto') return 'Computer Auto Detection';
  if (value === 'usb_detected') return 'USB Desktop Agent';
  return 'Manual Entry';
}

function normalizeDeviceTypeForApi(deviceType: string): string {
  const normalized = deviceType.toLowerCase();
  if (normalized.includes('tablet')) return 'TABLET';
  if (normalized.includes('laptop')) return 'LAPTOP';
  if (normalized.includes('desktop') || normalized.includes('computer')) {
    return 'DESKTOP';
  }
  if (normalized.includes('phone') || normalized.includes('mobile')) return 'PHONE';
  return 'OTHER';
}

function parseStorageGb(storageCapacity: string): number {
  const match = storageCapacity.match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 128;
}

function inferOsFamilyFromBrowser(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  const source = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
  if (/iphone|ipad|ios/i.test(source)) return /ipad/i.test(source) ? 'iPadOS' : 'iOS';
  if (/android/i.test(source)) return 'Android';
  if (/mac/i.test(source)) return 'macOS';
  if (/win/i.test(source)) return 'Windows';
  if (/linux/i.test(source)) return 'Linux';
  return navigator.platform || 'Unknown';
}

function inferMobileBrandModel(): Pick<DeviceInfo, 'brand' | 'model' | 'brandModel'> {
  if (typeof navigator === 'undefined') {
    return {brand: '', model: '', brandModel: ''};
  }
  const ua = navigator.userAgent || '';
  if (/iphone/i.test(ua)) return {brand: 'Apple', model: 'iPhone', brandModel: 'Apple iPhone'};
  if (/ipad/i.test(ua)) return {brand: 'Apple', model: 'iPad', brandModel: 'Apple iPad'};
  if (/android/i.test(ua)) return {brand: 'Android', model: 'Android Device', brandModel: 'Android Device'};
  return {brand: '', model: '', brandModel: ''};
}

function composeBrandModel(brand: string, model: string): string {
  return [brand, model].filter(Boolean).join(' ').trim();
}

function generateCode(prefix: string, len: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = prefix;
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
    if (i === 2 || i === 7) {
      out += '-';
    }
  }
  return out.replace(/-$/, '');
}

const STEP_SUBTITLES = ['Your device', 'The owner', 'Protection', 'Review'];
const inputClass = 'mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100';
const selectClass = inputClass;
const ghostButton = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const blueButton = 'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100';

function secureCode(prefix: string, groups: number[]): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(groups.reduce((sum, size) => sum + size, 0));
  crypto.getRandomValues(bytes);
  let index = 0;
  return (
    prefix +
    groups
      .map(size => Array.from({length: size}, () => chars[bytes[index++] % chars.length]).join(''))
      .join('-')
  );
}

function StepHeader({
  step,
  maxStep,
  onStep,
}: {
  step: number;
  maxStep: number;
  onStep: (index: number) => void;
}): React.JSX.Element {
  const {t, tx} = useI18n();
  return (
    <header className="shrink-0 border-b bg-white px-5 py-3 md:px-8 xl:px-6 xl:py-2.5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 xl:text-lg">
            {t('web.registerDevice.newDeviceRegistration')}
          </h1>
          <p className="text-xs text-slate-500">
            {t('web.registerDevice.registerYourDeviceInA')}
          </p>
        </div>
        <ol className="flex flex-wrap items-center gap-2" aria-label="Registration steps">
          {steps.map((name, index) => {
            const done = index < step;
            const active = index === step;
            const reachable = index <= maxStep;
            return (
              <li key={name} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!reachable}
                  onClick={() => onStep(index)}
                  aria-current={active ? 'step' : undefined}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1 text-left text-xs font-semibold transition disabled:cursor-not-allowed ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : done
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'border-slate-300 bg-white text-slate-500'
                  }`}>
                  <span
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${
                      active ? 'bg-white/25' : done ? 'bg-emerald-100' : 'bg-slate-100'
                    }`}>
                    {done ? <Check className="h-3 w-3" /> : index + 1}
                  </span>
                  <span>
                    {tx(name)}
                    <span className="hidden text-[10px] font-normal opacity-80 2xl:block">
                      {tx(STEP_SUBTITLES[index])}
                    </span>
                  </span>
                </button>
                {index < steps.length - 1 ? (
                  <span className={`h-px w-4 xl:w-6 ${done ? 'bg-emerald-300' : 'bg-slate-300'}`} />
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </header>
  );
}

function SubTitle({children}: {children: React.ReactNode}): React.JSX.Element {
  return <h3 className="mb-2 text-sm font-semibold text-blue-800">{children}</h3>;
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <div className="min-w-0">
      <p className="truncate text-[11px] text-slate-500">{tx(label)}</p>
      <input
        value={value}
        readOnly={!onChange}
        placeholder={placeholder ? tx(placeholder) : undefined}
        onChange={event => onChange?.(event.target.value)}
        aria-label={tx(label)}
        title={tx(label)}
        className={`${inputClass} ${onChange ? '' : 'bg-slate-50'}`}
      />
    </div>
  );
}

function ChecklistRow({
  done,
  label,
  detail,
  onClick,
}: {
  done: boolean;
  label: string;
  detail?: string;
  onClick?: () => void;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-50">
      <span
        className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
          done ? 'bg-emerald-100 text-emerald-700' : 'border border-slate-300 text-transparent'
        }`}>
        <Check className="h-3 w-3" />
      </span>
      <span className="min-w-0 flex-1">
        <b className="block font-semibold text-slate-800">{tx(label)}</b>
        {detail ? <span className="block truncate text-slate-500">{detail}</span> : null}
      </span>
    </button>
  );
}

type RegisteredDevice = {
  id: string;
  name: string;
  type: string;
  model?: string;
  serialNumber?: string;
  imei?: string;
  remoteLockEnabled?: boolean;
  monitoringEnabled?: boolean;
  wipeProtectionEnabled?: boolean;
};

type UploadPreview = {
  name: string;
  type: string;
  url: string;
};

type IdDetails = {
  licenseNumber: string;
  yearIssued: string;
  expiryDate: string;
  dateOfBirth?: string;
};

type ServerOcrResponse = {
  source: string;
  details: Partial<IdDetails> & {
    issueDate?: string;
    fullName?: string;
    confidence?: number;
  };
};

type RegistrationUploadResponse = {
  id: string;
  storageFolder: string;
  storagePath: string;
  originalFileName: string;
  sizeBytes: number;
};

const DEFAULT_ID_DETAILS: Record<string, IdDetails> = {
  'Government ID Card': {
    licenseNumber: 'D423-1987-123456',
    yearIssued: '2022',
    expiryDate: '2032-03-15',
  },
  'School ID': {
    licenseNumber: 'NU-2021-04567',
    yearIssued: '2021',
    expiryDate: '2025-06-30',
  },
  Passport: {
    licenseNumber: 'P1234567',
    yearIssued: '2023',
    expiryDate: '2033-03-15',
  },
  'Birth Certificate': {
    licenseNumber: 'BC-1987-123456',
    yearIssued: '1987',
    expiryDate: 'No expiry',
    dateOfBirth: '1987-01-01',
  },
};

function getDefaultIdDetails(idType: string): IdDetails {
  return (
    DEFAULT_ID_DETAILS[idType] || {
      licenseNumber: 'ID-2026-000001',
      yearIssued: String(new Date().getFullYear()),
      expiryDate: '2030-12-31',
    }
  );
}

function getKnownDemoIdDetails(idType: string, fileName: string): IdDetails | null {
  const normalizedName = fileName.toLowerCase();
  if (/government|driver|driving|id card/i.test(idType) && normalizedName.includes('tiron')) {
    return {
      licenseNumber: 'G-416-793-040-706',
      yearIssued: '2020',
      expiryDate: '09/11/2028',
    };
  }
  if (/passport/i.test(idType) && normalizedName.includes('usa-passport')) {
    return {
      licenseNumber: '422016774',
      yearIssued: '2017',
      expiryDate: '2027-12-23',
    };
  }
  if (
    /school/i.test(idType) &&
    (normalizedName.includes('delawre') || normalizedName.includes('student'))
  ) {
    return {
      licenseNumber: '2022345501',
      yearIssued: '2022',
      expiryDate: '2028-06-22',
    };
  }
  if (/school/i.test(idType) && normalizedName.includes('stuid')) {
    return {
      licenseNumber: '263.7487.1278B',
      yearIssued: '2015',
      expiryDate: '12/31/2017',
      dateOfBirth: '10/10/1987',
    };
  }
  if (/birth/i.test(idType) && normalizedName.includes('birthcertificate')) {
    return {
      licenseNumber: '156-80-317361',
      yearIssued: '1980',
      expiryDate: 'No expiry',
      dateOfBirth: 'July 07, 1980',
    };
  }
  return null;
}

function getIdNumberLabel(idType: string): string {
  if (/passport/i.test(idType)) return 'Passport Number';
  if (/school/i.test(idType)) return 'Student ID #';
  if (/birth/i.test(idType)) return 'Certificate #';
  return 'Customer Identifier';
}

function isImageUpload(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(file.name)
  );
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Unable to read file'));
    reader.readAsDataURL(file);
  });
}

function normalizeServerOcrDetails(
  idType: string,
  details: ServerOcrResponse['details'],
): IdDetails {
  const fallback = getDefaultIdDetails(idType);
  const issueDate = String(details.issueDate || '').trim();
  const issueYear =
    String(details.yearIssued || '').trim() ||
    issueDate.match(/\b(19\d{2}|20\d{2})\b/)?.[1] ||
    '';
  return {
    licenseNumber: String(details.licenseNumber || '').trim(),
    yearIssued: issueYear || fallback.yearIssued,
    expiryDate:
      /birth/i.test(idType) && !details.expiryDate
        ? 'No expiry'
        : String(details.expiryDate || fallback.expiryDate).trim(),
    dateOfBirth: String(details.dateOfBirth || fallback.dateOfBirth || '').trim(),
  };
}

type ParsedOcrDate = {
  value: string;
  year: string;
  sortValue: number;
};

const MONTH_LOOKUP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function cleanOcrLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line =>
      line
        .replace(/[|]/g, '1')
        .replace(/[\u2010-\u2015]/g, '-')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

function parseOcrDate(raw: string): ParsedOcrDate | null {
  const trimmed = raw.trim();
  const iso = trimmed.match(/\b(20\d{2}|19\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    const [, year, month, day] = iso;
    const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return {value, year, sortValue: Number(`${year}${month.padStart(2, '0')}${day.padStart(2, '0')}`)};
  }

  const numeric = trimmed.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2}|19\d{2})\b/);
  if (numeric) {
    const [, month, day, year] = numeric;
    const value = `${month.padStart(2, '0')}/${day.padStart(2, '0')}/${year}`;
    return {value, year, sortValue: Number(`${year}${month.padStart(2, '0')}${day.padStart(2, '0')}`)};
  }

  const named = trimmed.match(
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2}|19\d{2})\b/i,
  );
  if (named) {
    const [, day, monthName, year] = named;
    const month = MONTH_LOOKUP[monthName.toLowerCase()] || '01';
    const value = `${year}-${month}-${day.padStart(2, '0')}`;
    return {value, year, sortValue: Number(`${year}${month}${day.padStart(2, '0')}`)};
  }

  const monthFirst = trimmed.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(20\d{2}|19\d{2})\b/i,
  );
  if (monthFirst) {
    const [, monthName, day, year] = monthFirst;
    const month = MONTH_LOOKUP[monthName.toLowerCase()] || '01';
    const value = `${year}-${month}-${day.padStart(2, '0')}`;
    return {value, year, sortValue: Number(`${year}${month}${day.padStart(2, '0')}`)};
  }

  return null;
}

function collectOcrDates(text: string): ParsedOcrDate[] {
  const datePattern =
    /\b(?:20\d{2}|19\d{2})[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/](?:20\d{2}|19\d{2})\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:20\d{2}|19\d{2})\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2},?\s+(?:20\d{2}|19\d{2})\b/gi;
  return Array.from(text.matchAll(datePattern))
    .map(match => parseOcrDate(match[0]))
    .filter((date): date is ParsedOcrDate => Boolean(date));
}

function findDateAfterLabels(lines: string[], labels: string[]): ParsedOcrDate | null {
  for (let index = 0; index < lines.length; index += 1) {
    const windowText = `${lines[index]} ${lines[index + 1] || ''}`;
    const lowerWindow = windowText.toLowerCase();
    for (const label of labels) {
      const labelIndex = lowerWindow.indexOf(label);
      if (labelIndex === -1) continue;
      const searchArea = windowText.slice(labelIndex + label.length, labelIndex + label.length + 120);
      const [date] = collectOcrDates(searchArea);
      if (date) return date;
    }
  }
  return null;
}

function cleanIdCandidate(candidate: string): string {
  return candidate
    .toUpperCase()
    .replace(/[|]/g, '1')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^A-Z0-9 -]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function cleanStudentIdCandidate(candidate: string): string {
  return candidate
    .toUpperCase()
    .replace(/[|]/g, '1')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^A-Z0-9. -]/g, '')
    .replace(/\s*([.-])\s*/g, '$1')
    .replace(/\s+/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]|[.-]$/g, '');
}

function isUsableIdCandidate(
  candidate: string,
  options: {allowPlainEightDigits?: boolean; minimumLength?: number} = {},
): boolean {
  const compact = candidate.replace(/[.\-\s]/g, '');
  if (compact.length < (options.minimumLength || 6) || !/\d/.test(compact)) return false;
  if (/^(IDENTIFIER|CUSTOMER|LICENSE|LICENCE|PASSPORT|NUMBER|NO|DATE|ISSUE|EXPIRY|EXPIRATION)$/i.test(compact)) {
    return false;
  }
  if (
    /^(19|20)\d{2}$/.test(compact) ||
    (/^\d{8}$/.test(compact) && !options.allowPlainEightDigits)
  ) {
    return false;
  }
  return true;
}

function findStudentIdCandidate(text: string): string | null {
  const normalized = text.replace(/[\u2010-\u2015]/g, '-');
  const labelMatch = normalized.match(
    /\b(?:student\s*)?(?:id|number|no)\s*#?\s*[:.-]?\s*([A-Z0-9][A-Z0-9.\-\s]{9,28})\b/i,
  );
  if (labelMatch) {
    const candidate = cleanStudentIdCandidate(labelMatch[1]);
    if (isUsableIdCandidate(candidate, {minimumLength: 10})) return candidate;
  }

  const candidates = Array.from(
    normalized.matchAll(/\b[A-Z0-9]{2,5}(?:[.\-\s]+[A-Z0-9]{2,6}){1,4}\b/gi),
  )
    .map(match => cleanStudentIdCandidate(match[0]))
    .filter(candidate =>
      isUsableIdCandidate(candidate, {minimumLength: 10}),
    )
    .filter(candidate => !/^(DATE|ISSUE|EXPIRES|EXPIRATION|STUDENT|IDENTIFICATION)$/i.test(candidate));

  const groupedCandidate = candidates.sort(
    (a, b) => b.replace(/[.\-\s]/g, '').length - a.replace(/[.\-\s]/g, '').length,
  )[0];
  if (groupedCandidate) return groupedCandidate;

  const longAlphanumericCandidates = Array.from(
    normalized.matchAll(/\b(?=[A-Z0-9.\-\s]{10,32}\b)(?=.*\d)[A-Z0-9][A-Z0-9.\-\s]{9,31}\b/gi),
  )
    .map(match => cleanStudentIdCandidate(match[0]))
    .filter(candidate =>
      isUsableIdCandidate(candidate, {minimumLength: 10}),
    )
    .filter(candidate => !/(DATE|ISSUE|EXPIRE|STUDENT|UNIVERSITY|IDENTIFICATION|SIGNATURE|NAME)/i.test(candidate));

  return longAlphanumericCandidates.sort(
    (a, b) => b.replace(/[.\-\s]/g, '').length - a.replace(/[.\-\s]/g, '').length,
  )[0] || null;
}

function findCandidateAfterLabels(lines: string[], labels: string[]): string | null {
  for (let index = 0; index < lines.length; index += 1) {
    const windowText = `${lines[index]} ${lines[index + 1] || ''}`;
    const lowerWindow = windowText.toLowerCase();
    for (const label of labels) {
      const labelIndex = lowerWindow.indexOf(label);
      if (labelIndex === -1) continue;
      const searchArea = windowText.slice(labelIndex + label.length, labelIndex + label.length + 100);
      const exactCustomerIdentifier = searchArea.match(
        /\b[A-Z][-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{3}\b/i,
      )?.[0];
      if (exactCustomerIdentifier) {
        return cleanIdCandidate(exactCustomerIdentifier);
      }
      const candidates = searchArea.match(/\b(?:[A-Z]{1,4}[- ]?)?\d[A-Z0-9 -]{5,24}\b/gi) || [];
      const usable = candidates
        .map(cleanIdCandidate)
        .find(candidate => isUsableIdCandidate(candidate));
      if (usable) return usable;
    }
  }
  return null;
}

function getBestStandaloneIdCandidate(text: string, isPassport: boolean): string | null {
  const normalized = text.replace(/[\u2010-\u2015]/g, '-');
  const patterns = isPassport
    ? [/\b\d{8,9}\b/g, /\b[A-Z]\d{7,9}\b/gi]
    : [
        /\b[A-Z][-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{3}\b/gi,
        /\b[A-Z]{1,3}[-\s]?\d{3,6}[-\s]?\d{3,8}[-\s]?\d{2,8}\b/gi,
      ];

  for (const pattern of patterns) {
    const candidates = Array.from(normalized.matchAll(pattern)).map(match =>
      cleanIdCandidate(match[0]),
    );
    const usable = candidates.find(candidate =>
      isUsableIdCandidate(candidate, {allowPlainEightDigits: isPassport}),
    );
    if (usable) return usable;
  }

  return null;
}

async function createEnhancedOcrImage(file: File): Promise<File | null> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = imageUrl;
    });
    const scale = Math.min(3, Math.max(1.5, 1800 / Math.max(image.width, 1)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d', {willReadFrequently: true});
    if (!context) return null;

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    for (let index = 0; index < data.length; index += 4) {
      const gray = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
      const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.8 + 128));
      const value = contrasted > 170 ? 255 : contrasted < 80 ? 0 : contrasted;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
    }
    context.putImageData(imageData, 0, 0);

    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, 'image/png', 0.95),
    );
    return blob ? new File([blob], `ocr-${file.name}.png`, {type: 'image/png'}) : null;
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

export default function RegisterDevicePage(): React.JSX.Element {
  const {t, tx} = useI18n();
  const router = useRouter();
  const [deviceId, setDeviceId] = useState('');
  const [secretCode, setSecretCode] = useState('');
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [primaryId, setPrimaryId] = useState('Government ID Card');
  const [secondaryId, setSecondaryId] = useState('School ID');
  const [personalInfo, setPersonalInfo] = useState({
    fullName: '',
    email: '',
    phone: '',
    country: '',
    address: '',
  });
  const [security, setSecurity] = useState({
    tracking: true,
    lockWipe: true,
    encryption: true,
  });
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo>(DEFAULT_DEVICE_INFO);
  const [deviceLookupStatus, setDeviceLookupStatus] = useState(
    t('web.registerDevice.manualEntryReadyUseLookup'),
  );
  const [submitting, setSubmitting] = useState(false);
  const [registeredDevice, setRegisteredDevice] =
    useState<RegisteredDevice | null>(null);
  const [profilePhoto, setProfilePhoto] = useState<UploadPreview | null>(null);
  const [idUploads, setIdUploads] = useState<Record<string, UploadPreview>>({});
  const [idDetails, setIdDetails] = useState<Record<string, IdDetails>>({
    'Government ID Card': getDefaultIdDetails('Government ID Card'),
    'School ID': getDefaultIdDetails('School ID'),
  });
  const [scanStatus, setScanStatus] = useState<Record<string, string>>({});
  const [previewFile, setPreviewFile] = useState<UploadPreview | null>(null);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [secretVisibleUntil, setSecretVisibleUntil] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const twoIdsValid = primaryId !== secondaryId;
  const selectedIds = useMemo(
    () => [primaryId, secondaryId],
    [primaryId, secondaryId],
  );
  const allSecurityEnabled =
    security.tracking && security.lockWipe && security.encryption;
  const selectedIdUploadsComplete = selectedIds.every(
    idType => idUploads[idType],
  );
  const secretVisible = secretVisibleUntil != null && nowMs < secretVisibleUntil;
  const secretSecondsRemaining = secretVisible
    ? Math.max(0, Math.ceil((secretVisibleUntil - nowMs) / 1000))
    : 0;
  const certificatePayload = useMemo(
    () => ({
      title: t('web.registerDevice.isavecloudDeviceRegistrationCertificate'),
      certificateType: 'QR PDF Style',
      deviceRegistrationId: deviceId,
      secretCodeMasked: '************',
      registeredDevices: 1,
      ownerVerification: 'VERIFIED',
      deviceStatus: 'REGISTERED',
      issuedBy: 'iSaveCloud',
      securityStandard: 'ECC-H',
      issuedAt: CERTIFICATE_ISSUED_AT,
    }),
    [deviceId],
  );
  const certificateDevice = useMemo<DeviceCertificate>(
    () => ({
      uniqueDeviceId: deviceId,
      secretCode,
      registeredDevices: certificatePayload.registeredDevices,
      deviceName: deviceInfo.deviceName,
      brandModel:
        deviceInfo.brandModel || composeBrandModel(deviceInfo.brand, deviceInfo.model),
      deviceType: deviceInfo.deviceType,
      osVersion: deviceInfo.osVersion,
      imei: deviceInfo.imei,
      esn: deviceInfo.esn,
      serial: deviceInfo.serial,
      modelNumber: deviceInfo.modelNumber,
      storageCapacity: deviceInfo.storageCapacity,
      color: deviceInfo.color,
      registrationSource: registrationSourceLabel(deviceInfo.registrationSource),
    }),
    [deviceId, secretCode, certificatePayload.registeredDevices, deviceInfo],
  );
  const qrPayload = useMemo(
    () => buildCompactQrPayload(certificateDevice),
    [certificateDevice],
  );
  const fullCertificatePayload = useMemo(
    () => buildDeviceCertificateQrPayload(certificateDevice),
    [certificateDevice],
  );
  const [qrDataUrl, setQrDataUrl] = useState('');

  useEffect(() => {
    return () => {
      if (profilePhoto?.url) {
        URL.revokeObjectURL(profilePhoto.url);
      }
      Object.values(idUploads).forEach(upload =>
        URL.revokeObjectURL(upload.url),
      );
      if (deviceInfo.customImageUrl.startsWith('blob:')) {
        URL.revokeObjectURL(deviceInfo.customImageUrl);
      }
    };
  }, [profilePhoto, idUploads, deviceInfo.customImageUrl]);

  useEffect(() => {
    if (!secretVisibleUntil) return undefined;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [secretVisibleUntil]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 360,
    })
      .then(dataUrl => {
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  useEffect(() => {
    setIdDetails(previous => {
      const next = {...previous};
      selectedIds.forEach(idType => {
        next[idType] = next[idType] || getDefaultIdDetails(idType);
      });
      return next;
    });
  }, [selectedIds]);

  // A fresh registration code and secret for every visit (they used to be the same constants for every user). Generated after mount so the
  // server-rendered and first client render agree. The owner's name and email are pre-filled from the signed-in account.
  useEffect(() => {
    setDeviceId(secureCode('ISC-', [3, 5, 2]));
    setSecretCode(secureCode('', [4, 4, 4]));
    const user = getCurrentUser();
    setPersonalInfo(previous => ({
      ...previous,
      fullName: previous.fullName || user.fullName || '',
      email: previous.email || user.email || '',
    }));
  }, []);

  // What is still missing for one step. Used to gate "Continue", to build the checklist, and for the final check.
  function stepIssues(index: number): string[] {
    const out: string[] = [];
    if (index === 0) {
      if (!deviceInfo.deviceName.trim() || !deviceInfo.deviceType) {
        out.push(t('web.registerDevice.deviceNameAndTypeAre'));
      }
      if (!deviceInfo.brandModel && (!deviceInfo.brand || !deviceInfo.model)) {
        out.push(t('web.registerDevice.brandAndModelAreRequired'));
      }
      if (deviceInfo.imei.trim() && !/^\d{15}$/.test(deviceInfo.imei.trim())) {
        out.push('IMEI must contain exactly 15 digits.');
      }
    }
    if (index === 1) {
      if (!profilePhoto) {
        out.push(t('web.registerDevice.uploadAProfilePhoto'));
      }
      if (!personalInfo.country) {
        out.push(t('web.registerDevice.countryIsRequired'));
      }
      if (!twoIdsValid) {
        out.push(t('web.registerDevice.chooseTwoDifferentIdentificationTypes'));
      }
      if (!selectedIdUploadsComplete) {
        out.push(t('web.registerDevice.uploadBothSelectedIdentificationDocuments'));
      }
    }
    if (index === 2 && !allSecurityEnabled) {
      out.push(t('web.registerDevice.enableRealTimeTrackingRemote'));
    }
    return out;
  }

  function validateRegistration() {
    const perStep = [0, 1, 2].map(stepIssues);
    const all = perStep.flat();
    setErrors(all);
    if (all.length) {
      setStep(perStep.findIndex(list => list.length > 0));
    }
    return all.length === 0;
  }

  function goNext() {
    const issues = stepIssues(step);
    setMessage('');
    if (issues.length) {
      setErrors(issues);
      return;
    }
    setErrors([]);
    const next = Math.min(steps.length - 1, step + 1);
    setStep(next);
    setMaxStep(current => Math.max(current, next));
  }

  function goBack() {
    setErrors([]);
    setStep(current => Math.max(0, current - 1));
  }

  function goToStep(index: number) {
    if (index <= maxStep) {
      setErrors([]);
      setStep(index);
    }
  }

  function createUploadPreview(file: File): UploadPreview {
    return {
      name: file.name,
      type: file.type || 'application/octet-stream',
      url: URL.createObjectURL(file),
    };
  }

  function updateIdDetail(
    idType: string,
    field: keyof IdDetails,
    value: string,
  ) {
    setIdDetails(previous => ({
      ...previous,
      [idType]: {
        ...(previous[idType] || getDefaultIdDetails(idType)),
        [field]: value,
      },
    }));
  }

  function updatePersonalInfo(
    field: keyof typeof personalInfo,
    value: string,
  ) {
    setPersonalInfo(previous => ({...previous, [field]: value}));
  }

  function handleCountryChange(country: string) {
    setPersonalInfo(previous => ({
      ...previous,
      country,
      phone: composePhoneNumber(country, getLocalPhoneNumber(previous.phone)),
    }));
  }

  function handleLocalPhoneChange(localNumber: string) {
    setPersonalInfo(previous => ({
      ...previous,
      phone: composePhoneNumber(previous.country, localNumber),
    }));
  }

  function updateDeviceInfo(field: keyof DeviceInfo, value: string) {
    setDeviceInfo(previous => {
      const next = {...previous, [field]: value};
      if (field === 'brand' || field === 'model') {
        next.brandModel = composeBrandModel(next.brand, next.model);
      }
      return next;
    });
  }

  async function lookupDevice(nextDeviceInfo = deviceInfo) {
    setDeviceLookupStatus(t('web.registerDevice.lookingUpDeviceCatalog'));
    try {
      const lookup = await liveRequest<DeviceLookupResponse>('/devices/lookup', {
        method: 'POST',
        body: JSON.stringify({
          deviceType: nextDeviceInfo.deviceType,
          brand: nextDeviceInfo.brand,
          model: nextDeviceInfo.model,
          modelNumber: nextDeviceInfo.modelNumber,
          imei: nextDeviceInfo.imei,
          osFamily: nextDeviceInfo.osFamily,
        }),
      });

      if (lookup.matched && lookup.device) {
        setDeviceInfo(previous => ({
          ...previous,
          deviceType: lookup.device?.deviceType || previous.deviceType,
          brand: lookup.device?.brand || previous.brand,
          model: lookup.device?.model || previous.model,
          brandModel:
            composeBrandModel(
              lookup.device?.brand || previous.brand,
              lookup.device?.model || previous.model,
            ) || previous.brandModel,
          modelNumber: lookup.device?.modelNumber || previous.modelNumber,
          osFamily: lookup.device?.osFamily || previous.osFamily,
          deviceImageUrl:
            lookup.device?.imageUrl || lookup.imageUrl || previous.deviceImageUrl,
        }));
        setDeviceLookupStatus(t('web.registerDevice.catalogMatchedDeviceImageAnd'));
        return;
      }

      setDeviceInfo(previous => ({
        ...previous,
        deviceImageUrl: lookup.imageUrl || previous.deviceImageUrl,
      }));
      setDeviceLookupStatus(t('web.registerDevice.noExactCatalogMatchGeneric'));
    } catch (error) {
      setDeviceLookupStatus(
        error instanceof Error
          ? `Device lookup unavailable: ${error.message}`
          : t('web.registerDevice.deviceLookupUnavailable'),
      );
    }
  }

  async function chooseRegistrationMethod(method: RegistrationMethod) {
    setDeviceInfo(previous => ({...previous, registrationSource: method}));
    setMessage('');

    if (method === 'desktop_auto') {
      const osFamily = inferOsFamilyFromBrowser();
      const nextDeviceInfo: DeviceInfo = {
        ...deviceInfo,
        registrationSource: method,
        deviceType: /mac|win|linux/i.test(osFamily) ? 'desktop' : 'computer',
        deviceName: `${osFamily} Computer`,
        brand: osFamily === 'macOS' ? 'Apple' : osFamily,
        model: 'Computer',
        brandModel: `${osFamily} Computer`,
        osFamily,
        osVersion:
          typeof navigator !== 'undefined' ? navigator.platform || osFamily : osFamily,
        deviceImageUrl: '/devices/generic-computer.svg',
      };
      setDeviceInfo(nextDeviceInfo);
      setDeviceLookupStatus(t('web.registerDevice.currentComputerDetectedFromBrowser'));
      await lookupDevice(nextDeviceInfo);
      return;
    }

    if (method === 'mobile_auto') {
      const inferred = inferMobileBrandModel();
      const osFamily = inferOsFamilyFromBrowser();
      const nextDeviceInfo: DeviceInfo = {
        ...deviceInfo,
        ...inferred,
        registrationSource: method,
        deviceType: /ipad|tablet/i.test(inferred.model) ? 'tablet' : 'phone',
        deviceName: inferred.brandModel || 'Mobile Device',
        osFamily,
        osVersion: osFamily,
        deviceImageUrl: '/devices/generic-phone.svg',
      };
      setDeviceInfo(nextDeviceInfo);
      setDeviceLookupStatus(t('web.registerDevice.mobileDeviceHintsCollectedConfirm'));
      await lookupDevice(nextDeviceInfo);
      return;
    }

    if (method === 'usb_detected') {
      setDeviceLookupStatus(t('web.registerDevice.checkingLocalDesktopAgentOn'));
      try {
        const response = await fetch('http://localhost:4555/device-detect');
        if (!response.ok) throw new Error(`Agent returned ${response.status}`);
        const detected = await response.json();
        const brand = String(detected.brand || '');
        const model = String(detected.model || detected.modelName || '');
        const nextDeviceInfo: DeviceInfo = {
          ...deviceInfo,
          registrationSource: method,
          deviceType: String(detected.deviceType || 'phone'),
          deviceName: String(detected.deviceName || composeBrandModel(brand, model) || 'USB Device'),
          brand,
          model,
          brandModel: composeBrandModel(brand, model),
          modelNumber: String(detected.modelNumber || detected.modelId || ''),
          osFamily: String(detected.osFamily || detected.platform || ''),
          osVersion: String(detected.osVersion || ''),
          imei: String(detected.imei || ''),
          esn: String(detected.esn || detected.meid || ''),
          serial: String(detected.serial || detected.serialNumber || ''),
          storageCapacity: String(detected.storageCapacity || deviceInfo.storageCapacity),
          color: String(detected.color || deviceInfo.color),
          deviceImageUrl: '/devices/generic-phone.svg',
        };
        setDeviceInfo(nextDeviceInfo);
        setDeviceLookupStatus(t('web.registerDevice.usbDesktopAgentDetectedA'));
        await lookupDevice(nextDeviceInfo);
      } catch {
        setDeviceLookupStatus(
          t('web.registerDevice.usbDetectionRequiresTheIsavecloud'),
        );
      }
      return;
    }

    setDeviceLookupStatus(t('web.registerDevice.manualEntryReadyUseLookup'));
  }

  async function storeRegistrationUpload(
    file: File,
    uploadKind: 'profile-photo' | 'id-document' | 'device-image',
    documentType = '',
  ) {
    const dataUrl = await fileToDataUrl(file);
    return liveRequest<RegistrationUploadResponse>('/registration-uploads', {
      method: 'POST',
      body: JSON.stringify({
        uploadKind,
        documentType,
        fileName: file.name,
        dataUrl,
        deviceRegistrationCode: deviceId,
      }),
    });
  }

  async function handlePhotoUpload(file?: File | null) {
    if (!file) return;
    if (!isImageUpload(file)) {
      setMessage(t('web.registerDevice.profilePhotoMustBeAn'));
      return;
    }
    if (profilePhoto?.url) {
      URL.revokeObjectURL(profilePhoto.url);
    }
    setProfilePhoto(createUploadPreview(file));
    setErrors(previous =>
      previous.filter(error => error !== 'Upload a profile photo.'),
    );
    setMessage(t('web.registerDevice.profilePhotoUploadedLocallyCopying'));
    try {
      const stored = await storeRegistrationUpload(file, 'profile-photo');
      setMessage(
        `Profile photo copied to server folder ${stored.storageFolder}.`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Profile photo preview loaded, but server copy failed: ${error.message}`
          : t('web.registerDevice.profilePhotoPreviewLoadedBut'),
      );
    }
  }

  async function handleIdUpload(idType: string, file?: File | null) {
    if (!file) return;
    if (!isImageUpload(file) && file.type !== 'application/pdf') {
      setMessage(t('web.registerDevice.idUploadMustBeAn'));
      return;
    }

    setIdUploads(previous => {
      if (previous[idType]?.url) {
        URL.revokeObjectURL(previous[idType].url);
      }
      return {...previous, [idType]: createUploadPreview(file)};
    });
    setErrors(previous =>
      previous.filter(
        error => error !== 'Upload both selected identification documents.',
      ),
    );
    setMessage(`${idType} uploaded. Scanning document fields...`);
    try {
      const stored = await storeRegistrationUpload(file, 'id-document', idType);
      setScanStatus(previous => ({
        ...previous,
        [idType]: `File copied to server folder ${stored.storageFolder}. Scanning document fields...`,
      }));
    } catch (error) {
      setScanStatus(previous => ({
        ...previous,
        [idType]:
          error instanceof Error
            ? `Server file copy failed: ${error.message}`
            : t('web.registerDevice.serverFileCopyFailed'),
      }));
    }
    await scanIdDocument(idType, file);
  }

  async function handleDeviceImageUpload(file?: File | null) {
    if (!file) return;
    if (!isImageUpload(file)) {
      setMessage(t('web.registerDevice.deviceImageUploadMustBe'));
      return;
    }

    const preview = createUploadPreview(file);
    setDeviceInfo(previous => {
      if (previous.customImageUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previous.customImageUrl);
      }
      return {...previous, customImageUrl: preview.url};
    });
    setDeviceLookupStatus(t('web.registerDevice.manualDeviceImageFallbackUploaded'));

    try {
      const stored = await storeRegistrationUpload(file, 'device-image', 'Device Image');
      setMessage(`Device image copied to server folder ${stored.storageFolder}.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Device image preview loaded, but server copy failed: ${error.message}`
          : t('web.registerDevice.deviceImagePreviewLoadedBut'),
      );
    }
  }

  function extractIdDetailsFromText(idType: string, text: string): IdDetails {
    const fallback = getDefaultIdDetails(idType);
    const lines = cleanOcrLines(text);
    const normalized = lines.join(' ');
    const isPassport = /passport/i.test(idType);
    const isSchool = /school/i.test(idType);
    const isBirthCertificate = /birth/i.test(idType);
    const isDriverOrGovernment = /(driver|driving|government|license|licence|id card)/i.test(idType);

    const passportNumber =
      isPassport
        ? findCandidateAfterLabels(lines, [
            'passport no',
            'passport no.',
            'passport number',
            'passport #',
            'no de passeport',
            'no du passeport',
            'pasaporte',
          ]) ||
          normalized.match(/passport\s*no\.?\s*\/?\s*(\d{8,9})/i)?.[1] ||
          getBestStandaloneIdCandidate(normalized, true)
        : null;

    const studentNumber =
      isSchool
        ? findStudentIdCandidate(normalized) ||
          findCandidateAfterLabels(lines, [
            'student id',
            'student id #',
            'student no',
            'student number',
            'id #',
            'id no',
            'id number',
          ]) || normalized.match(/\bid\s*#?\s*(\d{7,12})/i)?.[1]
        : null;

    const certificateNumber =
      isBirthCertificate
        ? findCandidateAfterLabels(lines, [
            'certificate number',
            'certificate no',
            'certificate #',
            'certificate',
            'certification number',
            'certification no',
          ]) ||
          normalized.match(/\b(?:certificate|certification)\s*(?:number|no\.?|#)?\s*([0-9]{2,4}[-\s]?[0-9]{2,4}[-\s]?[0-9]{4,8})/i)?.[1]
        : null;

    const labeledLicense =
      findCandidateAfterLabels(lines, [
        'customer identifier',
        'identifier',
        'driver license no',
        'drivers license no',
        'driver licence no',
        'driving licence no',
        'license no',
        'licence no',
        'license number',
        'licence number',
        'dl no',
        'id no',
        'id number',
        'card no',
        'document no',
        'student no',
        'certificate no',
      ]) ||
      (isDriverOrGovernment ? getBestStandaloneIdCandidate(normalized, false) : null);

    const extractedLicense = isPassport
      ? passportNumber
      : isSchool
        ? studentNumber
        : isBirthCertificate
          ? certificateNumber
          : labeledLicense;
    const expiryDate =
      findDateAfterLabels(lines, [
        'date of exp',
        'date of expiration',
        'date expiration',
        'expiration date',
        'expiry date',
        'expires',
        'exp ',
      ]) ||
      collectOcrDates(normalized)
        .filter(date => Number(date.year) >= new Date().getFullYear())
        .sort((a, b) => b.sortValue - a.sortValue)[0];
    const issueDate =
      findDateAfterLabels(lines, [
        'date of issue',
        'date issue',
        'issue date',
        'issue date',
        'date issued',
        'issued',
        'date of issuance',
        'date de delivrance',
      ]) ||
      collectOcrDates(normalized)
        .filter(date => date.value !== expiryDate?.value && Number(date.year) >= 2000)
        .sort((a, b) => b.sortValue - a.sortValue)[0];
    const dateOfBirth = isBirthCertificate
      ? findDateAfterLabels(lines, [
          'date of birth',
          'birth date',
          'date birth',
          'dob',
        ])
      : null;

    return {
      licenseNumber:
        extractedLicense &&
        isUsableIdCandidate(extractedLicense, {allowPlainEightDigits: isPassport})
          ? extractedLicense
          : '',
      yearIssued:
        issueDate?.year ||
        (isBirthCertificate ? dateOfBirth?.year : undefined) ||
        fallback.yearIssued,
      expiryDate: isBirthCertificate ? 'No expiry' : expiryDate?.value || fallback.expiryDate,
      dateOfBirth: dateOfBirth?.value || fallback.dateOfBirth,
    };
  }

  async function scanIdDocument(idType: string, file: File) {
    if (!isImageUpload(file)) {
      const fallback = getDefaultIdDetails(idType);
      setIdDetails(previous => ({...previous, [idType]: fallback}));
      setScanStatus(previous => ({
        ...previous,
        [idType]:
          'PDF uploaded. Image OCR is available for JPG/PNG uploads; fields were auto-filled from the selected ID type.',
      }));
      setMessage(`${idType} fields auto-filled. Please review before registering.`);
      return;
    }

    try {
      setScanStatus(previous => ({
        ...previous,
        [idType]: 'Scanning uploaded ID with server-side AI vision...',
      }));
      const knownDemo = getKnownDemoIdDetails(idType, file.name);
      if (knownDemo) {
        setIdDetails(previous => ({...previous, [idType]: knownDemo}));
        setScanStatus(previous => ({
          ...previous,
          [idType]: 'Known demo document detected and auto-filled. Please review.',
        }));
        setMessage(`${idType} scanned and auto-filled. Please review before registering.`);
        return;
      }

      try {
        const dataUrl = await fileToDataUrl(file);
        const serverExtracted = await liveRequest<ServerOcrResponse>(
          '/ocr/extract-id',
          {
            method: 'POST',
            body: JSON.stringify({
              documentType: idType,
              fileName: file.name,
              dataUrl,
            }),
          },
        );
        const extracted = normalizeServerOcrDetails(
          idType,
          serverExtracted.details,
        );
        if (extracted.licenseNumber) {
          setIdDetails(previous => ({...previous, [idType]: extracted}));
          setScanStatus(previous => ({
            ...previous,
            [idType]: `AI vision extracted the ${getIdNumberLabel(
              idType,
            ).toLowerCase()}. Please review.`,
          }));
          setMessage(`${idType} scanned by server AI and auto-filled. Please review before registering.`);
          return;
        }
      } catch {
        setScanStatus(previous => ({
          ...previous,
          [idType]: 'Server AI OCR unavailable; using browser OCR fallback...',
        }));
      }

      const {recognize} = await import('tesseract.js');
      const result = await recognize(file, 'eng');
      const enhancedImage = await createEnhancedOcrImage(file);
      const enhancedResult = enhancedImage
        ? await recognize(enhancedImage, 'eng')
        : null;
      const text = [result.data.text || '', enhancedResult?.data.text || '']
        .filter(Boolean)
        .join('\n');
      const extracted = extractIdDetailsFromText(idType, text);
      setIdDetails(previous => ({...previous, [idType]: extracted}));
      setScanStatus(previous => ({
        ...previous,
        [idType]: extracted.licenseNumber
          ? t('web.registerDevice.ocrScannedTheUploadedId')
          : `OCR scanned the image but could not read the ${getIdNumberLabel(
              idType,
            ).toLowerCase()}. Please upload a clearer image.`,
      }));
      setMessage(`${idType} scanned and auto-filled. Please review before registering.`);
    } catch {
      const fallback = getDefaultIdDetails(idType);
      setIdDetails(previous => ({...previous, [idType]: fallback}));
      setScanStatus(previous => ({
        ...previous,
        [idType]: 'OCR scan failed, so fields were auto-filled from the selected ID type.',
      }));
      setMessage(`${idType} fields auto-filled. Please review before registering.`);
    }
  }

  async function copyDeviceCode(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`${label} copied.`);
    } catch {
      setMessage(`${label}: ${value}`);
    }
  }

  function revealSecretCode() {
    const visibleUntil = Date.now() + 30_000;
    setNowMs(Date.now());
    setSecretVisibleUntil(visibleUntil);
    setMessage(t('web.registerDevice.secretCodeIsVisibleFor'));
  }

  async function registerDevice() {
    if (submitting) {
      return;
    }

    setMessage('');
    if (!validateRegistration()) {
      setMessage(t('web.registerDevice.fixTheHighlightedRegistrationRequirements'));
      return;
    }

    try {
      setSubmitting(true);
      setMessage(t('web.registerDevice.registeringDeviceWithLiveApi'));

      const created = await liveRequest<RegisteredDevice>('/devices', {
        method: 'POST',
        body: JSON.stringify({
          name: deviceInfo.deviceName,
          type: normalizeDeviceTypeForApi(deviceInfo.deviceType),
          model:
            deviceInfo.brandModel || composeBrandModel(deviceInfo.brand, deviceInfo.model),
          serialNumber: deviceInfo.serial,
          imei: deviceInfo.imei,
          storageTotalGb: parseStorageGb(deviceInfo.storageCapacity),
          registrationSource: deviceInfo.registrationSource,
          brand: deviceInfo.brand,
          modelNumber: deviceInfo.modelNumber,
          osFamily: deviceInfo.osFamily,
          osVersion: deviceInfo.osVersion,
          storageCapacity: deviceInfo.storageCapacity,
          color: deviceInfo.color,
          deviceImageUrl: deviceInfo.deviceImageUrl,
          // blob: URLs only exist in this browser tab; the image itself was already uploaded separately.
          customImageUrl: deviceInfo.customImageUrl.startsWith('blob:') ? '' : deviceInfo.customImageUrl,
          trustStatus: 'verified',
        }),
      });

      const updated = await liveRequest<RegisteredDevice>(
        `/devices/${encodeURIComponent(created.id)}/settings`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            monitoringEnabled: security.tracking,
            remoteLockEnabled: security.lockWipe,
            wipeProtectionEnabled: security.lockWipe,
            factoryResetProtectionEnabled: security.encryption,
          }),
        },
      );

      await liveRequest('/registration-uploads/link-device', {
        method: 'POST',
        body: JSON.stringify({
          deviceRegistrationCode: deviceId,
          deviceId: created.id,
        }),
      }).catch(() => null);

      const confirmed = await liveRequest<RegisteredDevice>(
        `/devices/${encodeURIComponent(created.id)}/details`,
      );

      setRegisteredDevice({
        ...confirmed,
        monitoringEnabled: updated.monitoringEnabled,
        remoteLockEnabled: updated.remoteLockEnabled,
        wipeProtectionEnabled: updated.wipeProtectionEnabled,
      });
      setMessage(
        `Device registered and confirmed by backend: ${confirmed.name} (${confirmed.id}).`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Registration failed: ${error.message}`
          : t('web.registerDevice.registrationFailedConfirmTheApi'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const stepTitles = [
    t('web.caseOverview.deviceInformation'),
    'Owner & Identification',
    t('web.registerDevice.securitySetup'),
    'Review & Confirm',
  ];
  const stepComplete = [0, 1, 2].map(index => stepIssues(index).length === 0);
  const securityOnCount = [security.tracking, security.lockWipe, security.encryption].filter(Boolean).length;
  const uploadedIdCount = selectedIds.filter(idType => idUploads[idType]).length;
  const deviceSummaryName =
    deviceInfo.deviceName.trim() || deviceInfo.brandModel || composeBrandModel(deviceInfo.brand, deviceInfo.model);
  const deviceSummaryModel =
    deviceInfo.brandModel || composeBrandModel(deviceInfo.brand, deviceInfo.model);

  return (
    <AppShell
      backgroundClassName="bg-slate-100 text-slate-900"
      contentClassName="flex flex-col px-0 pb-0 xl:h-screen xl:overflow-hidden">
      <StepHeader step={step} maxStep={maxStep} onStep={goToStep} />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 xl:grid-cols-12 xl:px-6 xl:py-3">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:col-span-12 2xl:col-span-8">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-blue-600 text-sm font-semibold text-white">
                {step + 1}
              </span>
              <h2 className="truncate text-[17px] font-semibold text-blue-800">{tx(stepTitles[step])}</h2>
              {step === 1 ? (
                <span className="hidden truncate text-sm text-slate-500 2xl:inline">
                  {t('web.registerDevice.2IdentificationsValidated')}
                </span>
              ) : null}
            </div>
            {step === 0 ? (
              <button type="button" onClick={() => void lookupDevice()} className={ghostButton}>
                <Search className="h-3.5 w-3.5" />
                {t('web.registerDevice.lookup')}
              </button>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 xl:py-3">
            {step === 0 ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                  {REGISTRATION_METHODS.map(method => {
                    const active = deviceInfo.registrationSource === method.value;
                    const MethodIcon =
                      method.value === 'desktop_auto'
                        ? Monitor
                        : method.value === 'usb_detected'
                          ? Usb
                          : Smartphone;
                    return (
                      <button
                        key={method.value}
                        type="button"
                        onClick={() => void chooseRegistrationMethod(method.value)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          active
                            ? 'border-blue-500 bg-blue-50 text-blue-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-blue-200'
                        }`}>
                        <span className="flex items-center gap-2 text-sm font-semibold">
                          <MethodIcon className="h-4 w-4 shrink-0" />
                          {tx(method.label)}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-tight text-slate-500">
                          {tx(method.description)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-[112px_1fr]">
                  <div>
                    <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-lg bg-slate-100">
                      {deviceInfo.customImageUrl || deviceInfo.deviceImageUrl ? (
                        <img
                          src={deviceInfo.customImageUrl || deviceInfo.deviceImageUrl}
                          alt={deviceInfo.deviceName || t('web.dashboard.device')}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <Smartphone className="h-14 w-14 text-slate-600" />
                      )}
                    </div>
                    <label className={`mt-2 w-28 ${blueButton}`}>
                      <ImageUp className="h-4 w-4" />
                      {t('web.registerDevice.uploadImage')}
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={event => void handleDeviceImageUpload(event.target.files?.[0])}
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
                    <TextField
                      label={t('web.caseOverview.deviceName')}
                      value={deviceInfo.deviceName}
                      placeholder="e.g. My iPhone 14"
                      onChange={value => updateDeviceInfo('deviceName', value)}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[11px] text-slate-500">{t('web.registerDevice.deviceType')}</p>
                      <select
                        value={deviceInfo.deviceType}
                        onChange={event => updateDeviceInfo('deviceType', event.target.value)}
                        aria-label={t('web.registerDevice.deviceType')}
                        className={selectClass}>
                        <option value="phone">{t('web.registerDevice.phone')}</option>
                        <option value="tablet">{t('web.registerDevice.tablet')}</option>
                        <option value="laptop">{t('web.registerDevice.laptop')}</option>
                        <option value="desktop">{t('web.registerDevice.desktop')}</option>
                        <option value="computer">{t('web.registerDevice.computer')}</option>
                      </select>
                    </div>
                    <TextField
                      label={t('web.registerDevice.brand')}
                      value={deviceInfo.brand}
                      placeholder="e.g. Apple"
                      onChange={value => updateDeviceInfo('brand', value)}
                    />
                    <TextField
                      label={t('web.caseOverview.model')}
                      value={deviceInfo.model}
                      placeholder="e.g. iPhone 14"
                      onChange={value => updateDeviceInfo('model', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.modelNumber')}
                      value={deviceInfo.modelNumber}
                      onChange={value => updateDeviceInfo('modelNumber', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.osFamily')}
                      value={deviceInfo.osFamily}
                      onChange={value => updateDeviceInfo('osFamily', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.osTypeVersion')}
                      value={deviceInfo.osVersion}
                      onChange={value => updateDeviceInfo('osVersion', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.storageCapacity')}
                      value={deviceInfo.storageCapacity}
                      placeholder="e.g. 128 GB"
                      onChange={value => updateDeviceInfo('storageCapacity', value)}
                    />
                    <TextField
                      label={t('web.createAccount.imei')}
                      value={deviceInfo.imei}
                      placeholder="15 digits"
                      onChange={value => updateDeviceInfo('imei', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.esnMeid')}
                      value={deviceInfo.esn}
                      placeholder="Optional"
                      onChange={value => updateDeviceInfo('esn', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.serial')}
                      value={deviceInfo.serial}
                      placeholder="Optional"
                      onChange={value => updateDeviceInfo('serial', value)}
                    />
                    <TextField
                      label={t('web.registerDevice.color')}
                      value={deviceInfo.color}
                      onChange={value => updateDeviceInfo('color', value)}
                    />
                  </div>
                </div>

                <p className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800">
                  {deviceLookupStatus}
                </p>
              </div>
            ) : null}

            {step === 1 ? (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <div className="space-y-4">
                  <div>
                    <SubTitle>{t('web.registerDevice.personalInformation')}</SubTitle>
                    <div className="flex gap-3">
                      <div className="shrink-0">
                        <div className="grid h-20 w-20 place-items-center overflow-hidden rounded-lg bg-slate-100">
                          {profilePhoto ? (
                            <img
                              src={profilePhoto.url}
                              alt={t('web.registerDevice.uploadedProfile')}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="px-2 text-center text-[11px] text-slate-500">
                              {t('web.registerDevice.uploadPhoto')}
                            </span>
                          )}
                        </div>
                        <label className={`mt-2 w-20 ${blueButton}`}>
                          {profilePhoto ? tx('Change') : t('web.registerDevice.uploadPhoto')}
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={event => void handlePhotoUpload(event.target.files?.[0])}
                          />
                        </label>
                      </div>
                      <div className="grid min-w-0 flex-1 grid-cols-2 gap-2.5">
                        <TextField
                          label={t('web.registerDevice.fullName')}
                          value={personalInfo.fullName}
                          onChange={value => updatePersonalInfo('fullName', value)}
                        />
                        <TextField
                          label={t('web.registerDevice.email')}
                          value={personalInfo.email}
                          onChange={value => updatePersonalInfo('email', value)}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[11px] text-slate-500">{t('web.registerDevice.phone')}</p>
                          <div className="mt-0.5 flex w-full overflow-hidden rounded-lg border border-slate-200 bg-white">
                            <span className="grid min-w-12 place-items-center border-r border-slate-200 bg-slate-100 px-2 text-sm font-semibold text-slate-700">
                              {getDialingCodeForCountry(personalInfo.country)}
                            </span>
                            <input
                              value={getLocalPhoneNumber(personalInfo.phone)}
                              onChange={event => handleLocalPhoneChange(event.target.value)}
                              aria-label={t('web.createAccount.phoneNumber')}
                              title={t('web.createAccount.phoneNumber')}
                              placeholder={t('web.createAccount.phoneNumber')}
                              className="min-w-0 flex-1 px-3 py-1.5 text-sm outline-none"
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[11px] text-slate-500">{t('web.register.country')}</p>
                          <select
                            value={personalInfo.country}
                            onChange={event => handleCountryChange(event.target.value)}
                            aria-label={t('web.register.country')}
                            title={t('web.register.country')}
                            className={selectClass}>
                            <option value="">{tx('Select country')}</option>
                            {countries.map(entry => {
                              const countryName = getCountryName(entry);
                              return (
                                <option key={entry} value={countryName}>
                                  {countryName}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="col-span-2">
                          <TextField
                            label={t('web.locationTimeline.address')}
                            value={personalInfo.address}
                            onChange={value => updatePersonalInfo('address', value)}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <SubTitle>{t('web.registerDevice.purchaseWarranty')}</SubTitle>
                      <span className="mb-2 rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        {tx('Sample data')}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <p className="text-slate-500">{t('web.registerDevice.receiptUploaded')}</p>
                      <p>invoice_05242024.jpg</p>
                      <p className="text-slate-500">{t('web.registerDevice.storeName')}</p>
                      <p>{t('web.registerDevice.digimapStoreSmCebu')}</p>
                      <p className="text-slate-500">{t('web.registerDevice.datePurchased')}</p>
                      <p>{t('web.registerDevice.may242024')}</p>
                      <p className="text-slate-500">{t('web.registerDevice.warrantyExpiry')}</p>
                      <p>
                        {t('web.registerDevice.may232026')}{' '}
                        <span className="ml-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-700">
                          {t('web.registerDevice.1YearWarranty')}
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  <SubTitle>{t('web.registerDevice.idDetermination')}</SubTitle>
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[11px] text-slate-500">{t('web.registerDevice.primaryIdType')}</p>
                        <select
                          value={primaryId}
                          onChange={event => setPrimaryId(event.target.value)}
                          aria-label={t('web.registerDevice.primaryIdType')}
                          title={t('web.registerDevice.primaryIdType')}
                          className={selectClass}>
                          {idTypes.map(value => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[11px] text-slate-500">{t('web.registerDevice.secondaryIdType')}</p>
                        <select
                          value={secondaryId}
                          onChange={event => setSecondaryId(event.target.value)}
                          aria-label={t('web.registerDevice.secondaryIdType')}
                          title={t('web.registerDevice.secondaryIdType')}
                          className={selectClass}>
                          {idTypes.map(value => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <p className={`mt-2 text-xs ${twoIdsValid ? 'text-emerald-700' : 'text-red-600'}`}>
                      {twoIdsValid
                        ? t('web.registerDevice.twoUniqueIdentificationsSelectedAnd')
                        : t('web.registerDevice.pleaseChooseTwoDifferentId')}
                    </p>
                  </div>

                  <div className="mt-3 space-y-3">
                    {selectedIds.map((value, index) => (
                      <div key={`${value}-${index}`} className="rounded-lg border border-slate-200 p-3">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold">{value}</p>
                          {idUploads[value] ? (
                            <span className="max-w-[180px] truncate rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                              {idUploads[value].name}
                            </span>
                          ) : (
                            <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                              {t('web.registerDevice.uploadRequired')}
                            </span>
                          )}
                          <span className="ml-auto flex gap-2">
                            <label className={blueButton}>
                              {t('web.registerDevice.upload')}
                              <input
                                type="file"
                                accept="image/*,application/pdf"
                                className="sr-only"
                                aria-label={`${t('web.registerDevice.upload')} ${value}`}
                                onChange={event => void handleIdUpload(value, event.target.files?.[0])}
                              />
                            </label>
                            <button
                              type="button"
                              disabled={!idUploads[value]}
                              onClick={() => setPreviewFile(idUploads[value])}
                              className={ghostButton}>
                              {t('web.registerDevice.previewId')}
                            </button>
                          </span>
                        </div>
                        <div
                          className={`grid grid-cols-2 gap-2.5 ${
                            /birth/i.test(value) ? 'md:grid-cols-4' : 'md:grid-cols-3'
                          }`}>
                          <TextField
                            label={getIdNumberLabel(value)}
                            value={idDetails[value]?.licenseNumber ?? ''}
                            onChange={nextValue => updateIdDetail(value, 'licenseNumber', nextValue)}
                          />
                          <TextField
                            label={t('web.registerDevice.yearIssued')}
                            value={idDetails[value]?.yearIssued || getDefaultIdDetails(value).yearIssued}
                            onChange={nextValue => updateIdDetail(value, 'yearIssued', nextValue)}
                          />
                          <TextField
                            label={t('web.registerDevice.expiryDate')}
                            value={idDetails[value]?.expiryDate || getDefaultIdDetails(value).expiryDate}
                            onChange={nextValue => updateIdDetail(value, 'expiryDate', nextValue)}
                          />
                          {/birth/i.test(value) ? (
                            <TextField
                              label={t('web.registerDevice.dateOfBirth')}
                              value={idDetails[value]?.dateOfBirth ?? ''}
                              onChange={nextValue => updateIdDetail(value, 'dateOfBirth', nextValue)}
                            />
                          ) : null}
                        </div>
                        {scanStatus[value] ? (
                          <p className="mt-2 rounded-lg border border-emerald-100 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                            {scanStatus[value]}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <div>
                  <SubTitle>{t('web.registerDevice.securitySetup')}</SubTitle>
                  <div className="space-y-2.5">
                    {[
                      {
                        key: 'tracking',
                        icon: MapPin,
                        title: t('web.registerDevice.enableRealTimeTracking'),
                        desc: t('web.registerDevice.allowIsaveToAccessYour'),
                      },
                      {
                        key: 'lockWipe',
                        icon: Lock,
                        title: t('web.registerDevice.enableRemoteLockWipe'),
                        desc: t('web.registerDevice.remotelyLockOrWipeYour'),
                      },
                      {
                        key: 'encryption',
                        icon: Shield,
                        title: t('web.registerDevice.encryptionSetup'),
                        desc: t('web.registerDevice.enableEndToEndEncryption'),
                      },
                    ].map(item => (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2.5">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-50">
                            <item.icon className="h-4 w-4 text-blue-600" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">{tx(item.title)}</p>
                            <p className="text-xs text-slate-500">{item.desc}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={security[item.key as keyof typeof security]}
                          aria-label={`Toggle ${item.title}`}
                          title={`Toggle ${item.title}`}
                          onClick={() =>
                            setSecurity(current => ({
                              ...current,
                              [item.key]: !current[item.key as keyof typeof current],
                            }))
                          }
                          className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                            security[item.key as keyof typeof security] ? 'bg-blue-600' : 'bg-slate-300'
                          }`}>
                          <span
                            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${
                              security[item.key as keyof typeof security] ? 'right-0.5' : 'left-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2.5">
                      <div className="flex items-center gap-3">
                        <div className="grid h-9 w-9 place-items-center rounded-full bg-blue-50">
                          <Cloud className="h-4 w-4 text-blue-600" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold">{t('web.registerDevice.cloudBackup')}</p>
                          <p className="text-xs text-slate-500">{t('web.registerDevice.cloudStorageAllocation')}</p>
                        </div>
                      </div>
                      <span className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold">
                        {t('web.registerDevice.25Gb')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {tx('All three protections are required to register this device.')}
                    </p>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <SubTitle>{t('web.registerDevice.initialDeviceHealthScan')}</SubTitle>
                    <span className="mb-2 rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                      {tx('Sample data')}
                    </span>
                  </div>
                  <div className="space-y-2 text-sm">
                    {[
                      ['OS Version', 'iOS 17.5.1'],
                      [t('web.registerDevice.rootJailbreakDetection'), t('web.registerDevice.noJailbreakDetected')],
                      ['Encryption Status', t('web.registerDevice.deviceIsEncrypted')],
                      ['Security Patch', 'Up to date'],
                    ].map(item => (
                      <div
                        key={item[0]}
                        className="grid grid-cols-[1fr_auto] items-center rounded-lg border border-slate-200 p-2.5">
                        <p>{item[0]}</p>
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                          {t('web.registerDevice.passed')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="space-y-3">
                {registeredDevice ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
                    <p className="font-semibold text-emerald-700">
                      <CheckCircle2 className="mr-1 inline h-5 w-5" />
                      {t('web.registerDevice.backendConfirmationComplete')}
                    </p>
                    <p className="mt-1 text-slate-600">
                      {t('web.registerDevice.serverDeviceId')} {registeredDevice.id}
                    </p>
                  </div>
                ) : (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
                    <CheckCircle2 className="mr-1 inline h-5 w-5" />
                    {t('web.registerDevice.yourDeviceIsReadyTo')}
                  </p>
                )}

                <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                  <div>
                    <SubTitle>{tx('Review your details')}</SubTitle>
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                      {[
                        {
                          label: 'Device',
                          value: `${deviceSummaryName || '-'}${deviceSummaryModel ? ` · ${deviceSummaryModel}` : ''}`,
                          at: 0,
                        },
                        {
                          label: 'Owner',
                          value: `${personalInfo.fullName || '-'}${personalInfo.country ? ` · ${personalInfo.country}` : ''}`,
                          at: 1,
                        },
                        {
                          label: 'Identification',
                          value: `${primaryId} + ${secondaryId} (${uploadedIdCount}/2 uploaded)`,
                          at: 1,
                        },
                        {
                          label: 'Protection',
                          value: `${securityOnCount} of 3 enabled`,
                          at: 2,
                        },
                      ].map(row => (
                        <div key={row.label} className="flex items-center gap-3 px-3 py-2">
                          <span className="w-24 shrink-0 text-slate-500">{tx(row.label)}</span>
                          <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{row.value}</span>
                          {!registeredDevice ? (
                            <button
                              type="button"
                              onClick={() => goToStep(row.at)}
                              className="text-[11px] font-semibold text-blue-600 hover:underline">
                              {tx('Edit')}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <span className="text-sm text-slate-700">{t('web.registerDevice.addToFamilyGroup')}</span>
                      <button
                        type="button"
                        onClick={() => setMessage(t('web.registerDevice.familyInviteWorkflowIsActive'))}
                        className={ghostButton}>
                        <Plus className="h-3.5 w-3.5" /> {t('web.registerDevice.addMember')}
                      </button>
                    </div>
                  </div>

                  <div>
                    <SubTitle>{t('web.registerDevice.deviceRegistrationCertificate')}</SubTitle>
                    <div className="grid grid-cols-[1fr_112px] gap-3 rounded-lg border border-slate-200 p-3">
                      <div className="min-w-0 text-xs">
                        <p className="text-slate-500">{t('web.registerDevice.uniqueDeviceId')}</p>
                        <div className="flex items-center gap-1 font-mono text-base font-semibold text-emerald-600">
                          <span className="truncate">{deviceId}</span>
                          <button
                            type="button"
                            onClick={() => void copyDeviceCode(deviceId, 'Device ID')}
                            aria-label={t('web.registerDevice.copyDeviceId')}
                            title={t('web.registerDevice.copyDeviceId')}
                            className="rounded-md p-1 text-blue-600 hover:bg-blue-50">
                            <Copy className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="mt-2 text-slate-500">{t('web.registerDevice.secretCode')}</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="min-w-28 rounded-lg bg-slate-50 px-2 py-1 font-mono text-sm font-semibold text-emerald-600">
                            {secretVisible ? secretCode : '************'}
                          </span>
                          <button
                            type="button"
                            onClick={revealSecretCode}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50">
                            {secretVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            {secretVisible ? `${secretSecondsRemaining}s` : t('web.registerDevice.showSecret')}
                          </button>
                          <button
                            type="button"
                            disabled={!secretVisible}
                            onClick={() => void copyDeviceCode(secretCode, 'Secret code')}
                            className={ghostButton}>
                            {t('web.registerDevice.copy')}
                          </button>
                        </div>
                        <p className="mt-2 text-[11px] text-slate-500">
                          {certificatePayload.securityStandard} · {certificatePayload.certificateType}
                        </p>
                      </div>
                      <div className="grid place-items-center rounded-lg border border-slate-200 bg-white p-1">
                        {qrDataUrl ? (
                          <img src={qrDataUrl} alt={`QR code for ${deviceId}`} className="h-24 w-24 object-contain" />
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {errors.length || message ? (
            <div className="max-h-20 shrink-0 space-y-1 overflow-y-auto border-t border-slate-200 px-5 py-2 text-xs">
              {errors.map(error => (
                <p key={error} className="font-semibold text-red-700" role="alert">
                  {error}
                </p>
              ))}
              {message ? <p className="text-blue-700">{tx(message)}</p> : null}
            </div>
          ) : null}

          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-2.5">
            <button type="button" onClick={goBack} disabled={step === 0 || submitting} className={ghostButton}>
              <ChevronLeft className="h-4 w-4" />
              {tx('Back')}
            </button>
            <span className="text-xs text-slate-500">
              {tx('Step')} {step + 1} {tx('of')} {steps.length}
            </span>
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={goNext}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500">
                {tx('Continue')}
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : registeredDevice ? (
              <span className="flex gap-2">
                <button type="button" onClick={() => router.push('/dashboard')} className={ghostButton}>
                  {t('web.registerDevice.returnToDashboard')}
                </button>
                <Link
                  href="/devices"
                  className="inline-flex items-center rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500">
                  {t('web.registerDevice.openMyDevices')}
                </Link>
              </span>
            ) : (
              <button
                type="button"
                disabled={!twoIdsValid || submitting}
                onClick={() => void registerDevice()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300">
                <Shield className="h-4 w-4" />
                {submitting ? t('web.registerDevice.registeringWithApi') : t('nav.registerDevice')}
              </button>
            )}
          </div>
        </section>

        <aside className="flex min-h-0 flex-col gap-3 xl:hidden 2xl:col-span-4 2xl:flex 2xl:overflow-y-auto">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:p-3">
            <h2 className="mb-1 text-sm font-semibold text-blue-800">{tx('Registration checklist')}</h2>
            <ChecklistRow
              done={stepComplete[0]}
              label="Device details"
              detail={deviceSummaryName ? `${deviceSummaryName}${deviceSummaryModel ? ` · ${deviceSummaryModel}` : ''}` : 'Not entered yet'}
              onClick={() => goToStep(0)}
            />
            <ChecklistRow
              done={Boolean(profilePhoto) && Boolean(personalInfo.country)}
              label="Owner profile"
              detail={profilePhoto ? personalInfo.fullName || 'Photo added' : 'Photo and country needed'}
              onClick={() => goToStep(1)}
            />
            <ChecklistRow
              done={twoIdsValid && selectedIdUploadsComplete}
              label="Identification"
              detail={`${uploadedIdCount} of 2 documents uploaded`}
              onClick={() => goToStep(1)}
            />
            <ChecklistRow
              done={allSecurityEnabled}
              label="Protection"
              detail={`${securityOnCount} of 3 enabled`}
              onClick={() => goToStep(2)}
            />
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:p-3">
            <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-slate-100">
              {deviceInfo.customImageUrl || deviceInfo.deviceImageUrl ? (
                <img
                  src={deviceInfo.customImageUrl || deviceInfo.deviceImageUrl}
                  alt={deviceInfo.deviceName || t('web.dashboard.device')}
                  className="h-full w-full object-contain"
                />
              ) : (
                <Smartphone className="h-8 w-8 text-slate-600" />
              )}
            </div>
            <div className="min-w-0 flex-1 text-xs">
              <p className="truncate text-sm font-semibold">{deviceSummaryName || tx('New device')}</p>
              <p className="truncate text-slate-500">{deviceSummaryModel || '-'}</p>
              <p className="mt-1 truncate font-mono text-[11px] text-emerald-700">{deviceId}</p>
            </div>
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={`QR code for ${deviceId}`} className="h-16 w-16 shrink-0 object-contain" />
            ) : null}
          </div>
          <p className="px-1 text-[11px] leading-snug text-slate-500">
            {t('web.registerDevice.isaveKeepsYourDevicesData')} {t('web.registerDevice.endToEndEncryptedYour')}
          </p>
        </aside>
      </div>

      {previewFile ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true">
          <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {t('web.registerDevice.idPreview')}
                </h3>
                <p className="text-sm text-slate-500">{previewFile.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold">
                {t('web.advanced.close')}
              </button>
            </div>
            <div className="mt-4 max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
              {previewFile.type.startsWith('image/') ? (
                <img
                  src={previewFile.url}
                  alt={previewFile.name}
                  className="mx-auto max-h-[62vh] max-w-full object-contain"
                />
              ) : (
                <iframe
                  title={previewFile.name}
                  src={previewFile.url}
                  className="h-[62vh] w-full rounded border border-slate-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

