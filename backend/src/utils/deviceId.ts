export function generateDeviceId(): string {
  const serial = Math.floor(100000 + Math.random() * 900000);
  const year = new Date().getFullYear().toString().slice(-2);
  return `ISC-D-${serial}-${year}`;
}
