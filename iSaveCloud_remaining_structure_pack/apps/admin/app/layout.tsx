import './globals.css';
import Link from 'next/link';

const links = [
  ['Dashboard','/dashboard'], ['Users','/users'], ['Files','/files'], ['Storage','/storage'],
  ['Billing','/billing'], ['Audit Logs','/audit-logs'], ['Security','/security-events'], ['Abuse','/abuse'], ['Settings','/settings']
];

export default function Layout({children}:{children:React.ReactNode}){
  return <html lang="en"><body><div className="shell"><aside className="side"><div className="brand">iSaveCloud Admin</div><nav className="nav">{links.map(([l,h])=><Link key={h} href={h}>{l}</Link>)}</nav></aside><main className="main">{children}</main></div></body></html>;
}
