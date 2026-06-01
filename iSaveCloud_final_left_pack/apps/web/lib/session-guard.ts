import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

export function requireWebSession() {
  const token = cookies().get('isavecloud_access_token')?.value;
  if (!token) redirect('/login');
  return token;
}
