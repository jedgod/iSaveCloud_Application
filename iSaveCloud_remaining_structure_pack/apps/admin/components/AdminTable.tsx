export function AdminTable({ columns, rows }: { columns: string[]; rows: Array<Record<string, any>> }) {
  return <div className="card"><table className="table"><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{columns.map(c=><td key={c}>{r[c] ?? '-'}</td>)}</tr>)}</tbody></table></div>;
}
