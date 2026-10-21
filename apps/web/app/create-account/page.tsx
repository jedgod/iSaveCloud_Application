import {redirect} from 'next/navigation';

// Registration lives at /register so web and mobile share one flow
// (same fields, validation and payload via @isavecloud/shared).
export default function CreateAccountPage() {
  redirect('/register');
}
