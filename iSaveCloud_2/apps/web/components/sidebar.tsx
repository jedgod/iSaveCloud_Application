import Link from 'next/link';
const links=['dashboard','files','vault','devices','sharing','backup','billing','settings'];
export default function Sidebar(){return <aside className="nav"><h2>iSaveCloud</h2><p className="muted">User Portal</p>{links.map(l=><Link key={l} href={`/${l}`}>{l[0].toUpperCase()+l.slice(1)}</Link>)}</aside>}
