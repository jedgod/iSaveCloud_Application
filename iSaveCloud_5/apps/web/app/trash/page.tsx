import { Shell, PageTitle, Card } from "@/components/shell";
export default function Trash(){return <Shell><PageTitle title="Trash / Recovery" subtitle="Restore deleted files before permanent cleanup."/><Card>No deleted files returned yet. Wire this page to GET /files/trash and POST /files/:id/restore.</Card></Shell>}
