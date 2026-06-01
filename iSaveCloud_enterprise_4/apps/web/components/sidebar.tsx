const links=['Dashboard','Files','Vault','Devices','Sharing','Backup','Billing','Settings'];
export function Sidebar(){return <aside className="side"><h2>iSaveCloud</h2>{links.map(l=><a key={l} href={`/${l.toLowerCase()}`}>{l}</a>)}</aside>}
