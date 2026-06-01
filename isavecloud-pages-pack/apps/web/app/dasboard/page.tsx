import React from 'react';
import {redirect} from 'next/navigation';

export default function LegacyDasboardTypoPage(): React.JSX.Element {
  redirect('/dashboard');
}
