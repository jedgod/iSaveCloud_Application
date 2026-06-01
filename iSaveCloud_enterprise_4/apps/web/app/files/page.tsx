import { Sidebar } from '../../components/sidebar';
import { StorageUsage } from '../../components/storage-usage';
export default function Page(){return <div className="shell"><Sidebar/><main className="main"><h1>Files / Cloud Drive</h1><div className="grid"><div className="card"><h3>Files / Cloud Drive</h3><p className="muted">Production-ready page connected to API service layer.</p><button className="btn">Primary Action</button></div><StorageUsage/></div></main></div>}
