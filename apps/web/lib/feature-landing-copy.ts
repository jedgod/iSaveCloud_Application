// Section copy for the per-feature landing pages (/features/[slug]). Descriptions, capability lists and CTAs
// come from feature-areas.ts; this file holds the headings and short blurbs that frame them.
export type LandingCopy = {
  exploreLabel: string;
  cardsTitle: [string, string];
  cardsSub: string;
  midTitle: [string, string];
  midBullets: [string, string, string];
  stepsTitle: [string, string];
  steps: {title: string; text: string}[];
  bannerTitle: string;
  bannerText: string;
};

export const LANDING_COPY: Record<string, LandingCopy> = {
  'cloud-storage': {
    exploreLabel: 'Storage Features',
    cardsTitle: ['Everything You Need to', 'Manage Your Files'],
    cardsSub: 'Powerful and easy-to-use tools to keep your digital files organized, protected, and accessible.',
    midTitle: ['Your Files,', 'Organized Around You'],
    midBullets: ['All your files in one place', 'Access from your phone, tablet, or computer', 'Simple, organized, and easy to manage'],
    stepsTitle: ['How', 'Cloud Storage'],
    steps: [],
    bannerTitle: 'Give Your Files a Secure Home',
    bannerText: 'Bring your important digital files together with iSaveCloud.',
  },
  'device-protection': {
    exploreLabel: 'Device Features',
    cardsTitle: ['Everything You Need to', 'Protect Your Devices'],
    cardsSub: 'Register, identify, monitor and manage every supported device from one account.',
    midTitle: ['Your Devices,', 'Known and Under Control'],
    midBullets: ['Every registered device in one inventory', 'Identifiers kept with proof of ownership', 'Supported protection tools one click away'],
    stepsTitle: ['How', 'Device Protection'],
    steps: [
      {title: 'Register Your Device', text: 'Add your smartphone, tablet, laptop or computer and its identifying details.'},
      {title: 'Attach Proof of Ownership', text: 'Link receipts, ownership documents and warranty information.'},
      {title: 'Monitor & Protect', text: 'Review status and use supported location, lock and lost-mode tools when needed.'},
    ],
    bannerTitle: 'Know What You Own',
    bannerText: 'Register your devices and stay in control with iSaveCloud.',
  },
  'electronic-receipts': {
    exploreLabel: 'Receipt Features',
    cardsTitle: ['Everything You Need to', 'Keep Proof of Purchase'],
    cardsSub: 'Turn paper and electronic receipts into organized, searchable ownership records.',
    midTitle: ['Two Ways to', 'Add Your Receipts'],
    midBullets: ['Photograph or upload paper receipts', 'Import electronic receipts from online purchases', 'Connect each receipt to its device'],
    stepsTitle: ['How', 'Electronic Receipts'],
    steps: [
      {title: 'Add Your Receipt', text: 'Upload a photo, PDF or digital receipt; scanning can fill in details for you to review.'},
      {title: 'Link It to a Device', text: 'Associate the receipt with the registered device it belongs to.'},
      {title: 'Keep It Ready', text: 'Search and retrieve purchase records for warranty, insurance or recovery.'},
    ],
    bannerTitle: 'Keep Proof That It Belongs to You',
    bannerText: 'Buy it. Register it. Protect your purchases with iSaveCloud.',
  },
  recovery: {
    exploreLabel: 'Recovery Features',
    cardsTitle: ['Everything You Need to', 'Respond With Confidence'],
    cardsSub: 'Organized records, cases and evidence so you can act quickly when a device goes missing.',
    midTitle: ['Be Prepared', 'Before It Happens'],
    midBullets: ['Ownership records already on file', 'One place for cases, contacts and evidence', 'Documents ready for insurers or authorities'],
    stepsTitle: ['How', 'Recovery & Protection'],
    steps: [
      {title: 'Report the Device', text: 'Record that a device is missing and capture the incident details.'},
      {title: 'Gather Your Evidence', text: 'Pull together receipts, identifiers, photographs and supporting records.'},
      {title: 'Track the Case', text: 'Follow updates on a timeline and export documentation when you need it.'},
    ],
    bannerTitle: 'Know What to Do When It Does',
    bannerText: 'Protect your devices today with iSaveCloud.',
  },
  'identity-vault': {
    exploreLabel: 'Vault Features',
    cardsTitle: ['Everything You Need to', 'Protect Your Records'],
    cardsSub: 'A structured, protected home for your most important personal and ownership documents.',
    midTitle: ['One Vault,', 'Important Records'],
    midBullets: ['Identity, ownership and warranty records together', 'Categorize, search and retrieve quickly', 'Access controls help protect sensitive files'],
    stepsTitle: ['How', 'the Digital Vault'],
    steps: [
      {title: 'Add Your Documents', text: 'Store identity records, certificates, ownership papers and evidence.'},
      {title: 'Organize Your Records', text: 'Categorize and label documents in a structured library.'},
      {title: 'Retrieve When Needed', text: 'Find what you need from supported devices, with access controls in place.'},
    ],
    bannerTitle: 'Create Your Digital Vault',
    bannerText: 'One protected home for the records that matter.',
  },
  security: {
    exploreLabel: 'Security Features',
    cardsTitle: ['Security and Privacy', 'Built Around You'],
    cardsSub: 'Encryption, authentication and access controls that keep you in charge of your information.',
    midTitle: ['Your Information.', 'Your Control.'],
    midBullets: ['Protection for data in transit and at rest', 'A second verification step with 2FA', 'Activity and audit logs for visibility'],
    stepsTitle: ['How', 'Protection'],
    steps: [
      {title: 'Secure Your Account', text: 'Sign in with strong authentication and turn on two-factor verification.'},
      {title: 'Control Access', text: 'Decide who can reach your accounts, devices, documents and shared files.'},
      {title: 'Stay Informed', text: 'Review activity and audit logs, and manage your privacy settings.'},
    ],
    bannerTitle: 'Security You Can Understand',
    bannerText: 'Experience secure cloud protection with iSaveCloud.',
  },
};
