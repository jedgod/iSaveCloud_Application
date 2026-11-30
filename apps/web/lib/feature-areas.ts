import {
  Cloud,
  FolderLock,
  Lock,
  Receipt,
  ShieldCheck,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';

// Single source for the public Features menu, /features and /features/[slug]. These pages only explain the product:
// every action (locate, lock, recover, upload) happens after sign-in, on an authorised device, within the plan's limits.
export type FeatureItem = {label: string; slug: string; summary: string; key?: boolean};
export type FeatureArea = {
  slug: string;
  href: string;
  title: string;
  icon: LucideIcon;
  /** Short line used in compact lists. */
  description: string;
  /** Page headline / tagline. */
  headline: string;
  /** Lead paragraph (also the meta description). */
  intro: string;
  /** Further paragraphs shown under the lead. */
  more: string[];
  itemsTitle: string;
  items: FeatureItem[];
  /** Optional step-by-step tracks (used by Electronic Receipts). */
  tracks?: {title: string; question: string; steps: string[]}[];
  /** Section titled "Why choose iSaveCloud?" */
  why: string[];
  closing: string;
  cta: string;
  accent: string;
  /** Short line and chips shown in the Features menu. */
  menuDescription: string;
  chips: string[];
  /** Card shown on /features. */
  overviewDescription: string;
  overviewBullets: string[];
  image: string;
};

const area = (a: Omit<FeatureArea, 'href'>): FeatureArea => ({...a, href: `/features/${a.slug}`});

export const FEATURE_AREAS: FeatureArea[] = [
  area({
    slug: 'cloud-storage',
    menuDescription: 'Securely store, back up, and share your files.',
    chips: ['My Files', 'Secure Vault', 'Backup', 'Sharing'],
    overviewDescription: 'Store, organize, back up, and access your important digital files.',
    overviewBullets: ['Secure File Storage', 'Automatic Backup & Sync', 'Controlled File Sharing'],
    image: '/feature-cloud-storage.png',
    title: 'Cloud Storage',
    icon: Cloud,
    accent: 'from-[#19e3b1] to-[#1571e8]',
    description: 'Securely store and manage your digital files.',
    headline: 'Your Digital World. Safely Stored. Always Within Reach.',
    intro: 'Your files are important. Your memories, personal documents, business records, photographs, videos, and other digital assets deserve a secure and dependable place to live.',
    more: [
      'iSaveCloud provides a centralized cloud storage environment where you can upload, organize, access, and manage your digital files from supported devices. Whether you are working from your computer, using your smartphone, or switching between devices, iSaveCloud helps keep your important information organized and accessible.',
      'With intelligent file management, secure storage, backup capabilities, and convenient sharing options, you can spend less time worrying about where your files are and more time focusing on what matters.',
    ],
    itemsTitle: 'What you can do with Cloud Storage',
    items: [
      {label: 'Secure File Storage', slug: 'secure-file-storage', key: true, summary: 'Store your important documents, photographs, videos, and other digital files in one organized location.'},
      {label: 'Automatic Backup', slug: 'automatic-backup', summary: 'Protect supported files through scheduled or automatic backup options, reducing the risk of losing important information.'},
      {label: 'File Synchronization', slug: 'file-synchronization', summary: 'Keep supported devices and files synchronized so that you can work with your information across multiple devices.'},
      {label: 'Secure File Sharing', slug: 'file-sharing', key: true, summary: 'Share selected files through controlled sharing options, including permissions and expiration settings where supported.'},
      {label: 'File Organization', slug: 'file-organization', summary: 'Create folders, categorize documents, search for files, and manage your digital content efficiently.'},
      {label: 'File Recovery', slug: 'file-recovery', summary: 'Retrieve eligible deleted files through available recovery features.'},
      {label: 'Anywhere Access', slug: 'anywhere-access', summary: 'Access your stored information through supported web, mobile, and desktop applications.'},
    ],
    why: [
      'Instead of scattering your important information across multiple devices and storage locations, bring your digital files together in one convenient environment. iSaveCloud gives you greater control over how your information is stored, organized, accessed, and protected.',
      'Your files deserve more than storage. They deserve protection.',
    ],
    closing: 'Your files deserve more than storage. They deserve protection.',
    cta: 'Get Started with Secure Storage',
  }),
  area({
    slug: 'device-protection',
    menuDescription: 'Register, monitor, and control your devices.',
    chips: ['Register', 'Monitor', 'Locate', 'Lock'],
    overviewDescription: 'Register, identify, monitor, and manage your supported electronic devices.',
    overviewBullets: ['Device Registration & ID', 'Ownership Records', 'Locate, Lock & Lost Mode'],
    image: '/feature-device-protection.png',
    title: 'Device Protection',
    icon: Smartphone,
    accent: 'from-[#35c4ff] to-[#6d4bff]',
    description: 'Register and protect your devices.',
    headline: 'Your Devices. Your Ownership. Your Control.',
    intro: 'Your smartphone, tablet, laptop, and computer are more than electronic equipment. They contain personal information, valuable memories, important documents, business information, and data that you cannot easily replace.',
    more: [
      'iSaveCloud helps you establish a centralized record of your registered devices, making it easier to identify, manage, monitor, and protect the devices you own. Register your devices, maintain their identifying information, preserve ownership documentation, and access available protection tools from one convenient account.',
      'Whether you are managing one smartphone or multiple devices across your household or organization, iSaveCloud helps you maintain better visibility and control over your digital equipment.',
    ],
    itemsTitle: 'What you can do with Device Protection',
    items: [
      {label: 'Device Registration', slug: 'device-registration', key: true, summary: 'Register smartphones, tablets, laptops, desktop computers, and other supported electronic devices.'},
      {label: 'Device Identification', slug: 'device-identification', summary: 'Maintain important identifying information such as manufacturer, model, serial number, IMEI, and other applicable identifiers.'},
      {label: 'Device Ownership Records', slug: 'ownership-records', summary: 'Associate registered devices with purchase receipts, ownership documents, and warranty information.'},
      {label: 'Device Monitoring', slug: 'device-monitoring', summary: 'View available device information, registration details, status, and supported monitoring activity.'},
      {label: 'Device Location', slug: 'device-location', key: true, summary: 'Access supported location services to help identify a device’s reported location when the necessary permissions and integrations are available.'},
      {label: 'Remote Device Lock', slug: 'remote-device-lock', summary: 'Use supported remote-lock capabilities to help protect a missing device from unauthorized access.'},
      {label: 'Lost Mode', slug: 'lost-mode', summary: 'Activate available lost-device protection workflows to help communicate that a device is missing.'},
      {label: 'Device Management', slug: 'device-management', summary: 'Review registered devices, update information, manage access, and maintain your device inventory.'},
    ],
    why: [
      'Losing a device should not mean losing your ability to identify it, establish ownership, or organize the information needed to report it.',
      'iSaveCloud gives you a dedicated place to maintain device records and access supported protection tools when you need them.',
    ],
    closing: 'Know what you own. Protect what matters. Stay in control.',
    cta: 'Register Your First Device',
  }),
  area({
    slug: 'electronic-receipts',
    menuDescription: 'Add and manage purchase receipts to prove ownership.',
    chips: ['e-Receipts', 'Paper Upload', 'Verification'],
    overviewDescription: 'Preserve paper and electronic purchase receipts and connect them to your devices.',
    overviewBullets: ['Upload Paper or e-Receipts', 'Device Association', 'Ownership & Warranty Records'],
    image: '/feature-electronic-receipts.png',
    title: 'Electronic Receipts',
    icon: Receipt,
    accent: 'from-[#19e3b1] to-[#0fb5a3]',
    description: 'Preserve proof of purchase and ownership.',
    headline: 'Every Purchase Has a Record. Every Device Has an Ownership Story.',
    intro: 'What happens when you lose your phone, tablet, or laptop? Can you quickly find the receipt proving that you purchased it?',
    more: [
      'Many people discover that their purchase receipts are missing, faded, misplaced, buried in email accounts, or difficult to retrieve when they need them most. iSaveCloud makes purchase documentation easier to organize by allowing you to preserve both paper-based and electronic receipts in one centralized location.',
      'Whether you purchase a smartphone from a retail store, order a laptop online, or receive an electronic receipt directly from a manufacturer, you can upload or organize the available purchase documentation and associate it with the appropriate registered device. Your purchase records become part of your digital ownership history.',
    ],
    tracks: [
      {
        title: 'Paper-Based Receipts',
        question: 'Purchased a device from a physical retail store?',
        steps: [
          'Photograph your printed receipt.',
          'Upload a JPG, JPEG, PNG, or PDF.',
          'Use document scanning and OCR to extract available purchase information.',
          'Review and correct automatically detected information.',
          'Associate the receipt with your registered device.',
          'Preserve the original receipt for future reference.',
        ],
      },
      {
        title: 'Electronic Receipts',
        question: 'Purchased your device online or received an electronic receipt?',
        steps: [
          'Upload your digital receipt.',
          'Import or submit supported electronic receipt documents.',
          'Capture available merchant and transaction information.',
          'Associate the receipt with the purchased device.',
          'Organize purchase records in your electronic receipt library.',
        ],
      },
    ],
    itemsTitle: 'Additional Electronic Receipt capabilities',
    items: [
      {label: 'Purchase Documentation', slug: 'purchase-documentation', key: true, summary: 'Maintain merchant, purchase date, product description, and transaction details when available.'},
      {label: 'Device Association', slug: 'device-association', summary: 'Connect receipts with registered smartphones, tablets, laptops, and computers.'},
      {label: 'Ownership Records', slug: 'ownership-records', key: true, summary: 'Maintain supporting documentation that may help establish proof of purchase.'},
      {label: 'Warranty Management', slug: 'warranty-management', summary: 'Preserve warranty documents and related purchase information.'},
      {label: 'Receipt Search', slug: 'receipt-search', summary: 'Find receipts using available information such as merchant, device, or purchase date.'},
      {label: 'Secure Receipt Storage', slug: 'secure-receipt-storage', summary: 'Keep important purchase documents organized in your protected account.'},
      {label: 'Evidence Preparation', slug: 'evidence-preparation', summary: 'Retrieve relevant purchase documents when preparing a theft report, insurance claim, or recovery case.'},
    ],
    why: [
      'Your receipt should not disappear simply because you misplaced a piece of paper or changed email accounts.',
      'iSaveCloud helps turn ordinary purchase receipts into organized, accessible digital ownership records. From the moment you purchase a device to the day you need to prove ownership, your purchase documentation can remain connected to your device record.',
    ],
    closing: 'Buy it. Register it. Keep proof that it belongs to you.',
    cta: 'Protect Your Purchases',
  }),
  area({
    slug: 'recovery',
    menuDescription: 'Report, locate, and recover lost or stolen devices.',
    chips: ['Report Missing', 'Recovery Cases', 'Evidence'],
    overviewDescription: 'Prepare for missing-device incidents with ownership records, cases, and evidence.',
    overviewBullets: ['Report Missing Device', 'Manage Recovery Cases', 'Recovery Evidence & Reports'],
    image: '/feature-recovery.png',
    title: 'Recovery & Protection',
    icon: ShieldCheck,
    accent: 'from-[#14b8c4] to-[#16a34a]',
    description: 'Respond to lost or stolen devices.',
    headline: 'When Something Goes Missing, Every Detail Matters.',
    intro: 'Losing a smartphone, tablet, laptop, or other valuable device can be stressful. The situation becomes even more difficult when you cannot find your purchase receipt, device identification details, ownership records, or other important documentation.',
    more: [
      'iSaveCloud provides a centralized recovery and protection environment to help you organize the information needed when a device is missing, lost, or stolen. With registered device records, associated purchase receipts, recovery documentation, and supported protection tools, you can take more organized steps when responding to a missing-device incident.',
      'From reporting a missing device to maintaining recovery evidence, iSaveCloud helps bring important information and recovery activities together.',
    ],
    itemsTitle: 'What you can do with Recovery & Protection',
    items: [
      {label: 'Report a Missing Device', slug: 'report-missing-device', key: true, summary: 'Initiate a missing-device report and record relevant incident details.'},
      {label: 'Create Recovery Cases', slug: 'recovery-cases', key: true, summary: 'Open and manage recovery cases associated with registered devices.'},
      {label: 'Device Identification', slug: 'device-identification', summary: 'Retrieve available device identifiers, model information, serial numbers, and ownership documentation.'},
      {label: 'Locate Supported Devices', slug: 'locate-devices', summary: 'Access available location information when the device, operating system, permissions, and integrations support it.'},
      {label: 'Remote Lock & Lost Mode', slug: 'remote-lock-lost-mode', summary: 'Initiate supported protective commands for eligible devices.'},
      {label: 'Trusted Contacts', slug: 'trusted-contacts', summary: 'Maintain designated contacts who may assist with appropriate recovery communications.'},
      {label: 'Evidence Collection', slug: 'evidence-collection', summary: 'Organize purchase receipts, device photographs, ownership records, incident information, and other supporting documents.'},
      {label: 'Recovery Timeline', slug: 'recovery-timeline', summary: 'Maintain an organized history of recovery-related activities and case updates.'},
      {label: 'Evidence Export', slug: 'evidence-export', summary: 'Generate or export available recovery documentation for personal records, insurers, or authorized reporting purposes.'},
      {label: 'Case Management', slug: 'case-management', summary: 'Review recovery status, update case information, and maintain relevant records.'},
    ],
    why: [
      'Organized documentation can make it easier to communicate with retailers, mobile carriers, insurance providers, law enforcement, or other authorized parties. iSaveCloud helps you prepare and retrieve relevant information without searching through multiple devices, email accounts, and paper folders.',
      'You cannot always prevent a device from being lost or stolen, but you can prepare for the possibility. By keeping your device information, purchase receipts, and supporting documentation organized in advance, you can respond more efficiently when something goes wrong.',
    ],
    closing: 'Be prepared before it happens. Know what to do when it does.',
    cta: 'Protect Your Devices Today',
  }),
  area({
    slug: 'identity-vault',
    menuDescription: 'Protect important personal and ownership records.',
    chips: ['Identity Vault', 'Documents', 'Ownership'],
    overviewDescription: 'Keep your important personal documents, identity records, and ownership information organized.',
    overviewBullets: ['Identity Vault', 'Personal & Ownership Documents', 'Secure Evidence Storage'],
    image: '/feature-identity-vault.png',
    title: 'Digital Identity & Vault',
    icon: FolderLock,
    accent: 'from-[#6d4bff] to-[#35c4ff]',
    description: 'Protect important personal records.',
    headline: 'Your Important Documents. One Protected Digital Home.',
    intro: 'Your identity documents, personal records, ownership documents, and sensitive information are important parts of your everyday life. However, these records are often scattered across email accounts, smartphones, computers, physical folders, and different cloud services.',
    more: [
      'iSaveCloud provides a centralized digital vault where you can organize and protect important personal documents and supporting records. Keep your essential digital information together, manage access through available security controls, and retrieve the documents you need from supported devices.',
      'Whether you are preserving identification documents, device ownership records, warranties, or other important personal files, iSaveCloud helps you maintain a more organized digital life.',
    ],
    itemsTitle: 'What you can do with Digital Identity & Vault',
    items: [
      {label: 'Identity Document Storage', slug: 'identity-document-storage', key: true, summary: 'Organize supported identity-related documents and personal records.'},
      {label: 'Personal Document Management', slug: 'personal-documents', summary: 'Store important documents, certificates, and other personal files.'},
      {label: 'Device Ownership Documents', slug: 'ownership-documents', key: true, summary: 'Keep purchase records, proof-of-ownership documents, and associated device information together.'},
      {label: 'Warranty & Service Records', slug: 'warranty-service-records', summary: 'Preserve warranties, service documentation, and related records.'},
      {label: 'Secure Evidence Storage', slug: 'secure-evidence', summary: 'Organize important supporting documents, photographs, and other evidence.'},
      {label: 'Document Organization', slug: 'document-organization', summary: 'Categorize, search, and retrieve your records through a structured document library.'},
      {label: 'Controlled Access', slug: 'controlled-access', summary: 'Apply available account and document access controls to help protect sensitive information.'},
      {label: 'Digital Record Management', slug: 'digital-record-management', summary: 'Maintain an organized collection of important records over time.'},
    ],
    why: [
      'Important documents should not be difficult to find when you need them. Instead of relying on multiple folders, devices, or disconnected storage locations, iSaveCloud gives you one convenient environment for managing your essential digital records.',
      'Your personal information deserves organization, accessibility, and responsible protection.',
    ],
    closing: 'One vault. Important records. Greater peace of mind.',
    cta: 'Create Your Digital Vault',
  }),
  area({
    slug: 'security',
    menuDescription: 'Strong security and privacy for your data and devices.',
    chips: ['Encryption', '2FA', 'Access Controls', 'Audit Logs'],
    overviewDescription: 'Protect your account and digital information with encryption, authentication, and access controls.',
    overviewBullets: ['Encryption', 'Two-Factor Authentication (2FA)', 'Access Controls & Audit Logs'],
    image: '/feature-security.png',
    title: 'Security & Privacy',
    icon: Lock,
    accent: 'from-[#19e3b1] to-[#6d4bff]',
    description: 'Protect accounts, files and devices.',
    headline: 'Your Privacy Is Not an Extra Feature. It Is a Priority.',
    intro: 'Your files, personal documents, purchase receipts, device information, and identity records deserve strong protection. At iSaveCloud, security and privacy are fundamental considerations in how your digital information is stored, accessed, and managed.',
    more: [
      'Our security approach is designed around protecting user accounts, controlling access, safeguarding stored information, and helping users maintain visibility over account activity.',
      'Whether you are storing personal photographs, business documents, device records, or sensitive ownership information, iSaveCloud aims to provide a secure environment where you remain in control of your digital assets.',
    ],
    itemsTitle: 'Our Security & Privacy approach',
    items: [
      {label: 'Data Encryption', slug: 'data-encryption', key: true, summary: 'Protect information using appropriate encryption technologies during transmission and storage.'},
      {label: 'End-to-End Encryption', slug: 'end-to-end-encryption', summary: 'Support end-to-end encryption for eligible services where implemented, ensuring protected information remains accessible only to authorized parties.'},
      {label: 'Two-Factor Authentication (2FA)', slug: 'two-factor-authentication', key: true, summary: 'Add an additional verification step to help prevent unauthorized account access.'},
      {label: 'Secure Authentication', slug: 'secure-authentication', summary: 'Apply account authentication and session-management controls to protect user access.'},
      {label: 'Access Controls', slug: 'access-controls', summary: 'Manage access to accounts, devices, documents, and supported sharing activities.'},
      {label: 'Device Security', slug: 'device-security', summary: 'Maintain supported device-level access and protection controls.'},
      {label: 'Security Monitoring', slug: 'security-monitoring', summary: 'Monitor relevant account and system activity for suspicious or potentially unauthorized behavior.'},
      {label: 'Activity & Audit Logs', slug: 'activity-and-audit-logs', summary: 'Maintain appropriate records of account activity and important security-related actions.'},
      {label: 'Secure File Sharing', slug: 'secure-file-sharing', summary: 'Provide controlled sharing options, including permissions and expiration settings where supported.'},
      {label: 'Privacy Management', slug: 'privacy-management', summary: 'Give users visibility and control over available account, privacy, and data-management settings.'},
    ],
    why: [
      'We believe users should understand how their information is protected and how it is accessed. iSaveCloud is designed to make security understandable, accessible, and integrated into the everyday management of your digital assets.',
      'Because protecting your digital life starts with protecting your information.',
    ],
    closing: 'Your information. Your account. Your control.',
    cta: 'Experience Secure Cloud Protection',
  }),
];

export const getFeatureArea = (slug: string) => FEATURE_AREAS.find(item => item.slug === slug);

/** Copy for /features ("Explore All Features"). */
export const FEATURES_OVERVIEW = {
  headline: 'Everything You Need to Store, Protect, Manage, and Recover What Matters.',
  intro: [
    'iSaveCloud brings together cloud storage, device protection, electronic receipts, digital identity management, and recovery capabilities in one connected digital asset protection platform.',
    'Instead of using separate services to store files, maintain device records, preserve purchase receipts, and organize important documents, iSaveCloud helps you manage these activities through one centralized account. Whether you are an individual protecting personal devices, a family organizing valuable digital assets, or an organization managing multiple devices and records, iSaveCloud provides a unified environment designed to support your needs.',
  ],
  tagline: 'One platform. Six essential capabilities.',
  whyTitle: 'Why bring everything together with iSaveCloud?',
  why: [
    {title: 'Centralized Management', text: 'Manage your digital files, devices, receipts, and documents from one account.'},
    {title: 'Greater Organization', text: 'Keep important information structured and easier to retrieve.'},
    {title: 'Improved Preparedness', text: 'Maintain ownership records and supporting documents before an emergency occurs.'},
    {title: 'Connected Protection', text: 'Associate devices with receipts, documents, and recovery information.'},
    {title: 'Flexible Access', text: 'Use supported web, mobile, and desktop experiences.'},
    {title: 'Scalable Plans', text: 'Choose a subscription based on your storage, device, and feature requirements.'},
  ],
  closingTitle: 'Start protecting what matters.',
  closing: 'Your digital assets represent more than files and devices. They represent your memories, purchases, personal information, work, and valuable records. iSaveCloud helps you bring these assets together, protect them, and manage them with greater confidence.',
  closingLine: 'Your files. Your devices. Your ownership. Your control. Always secure.',
  cta: 'Get Started Free',
};
