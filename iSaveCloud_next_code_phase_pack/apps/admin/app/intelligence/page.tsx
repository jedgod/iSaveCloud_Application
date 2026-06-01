export default function AdminIntelligencePage() {
  const rows = [
    { name: 'OCR Queue', value: 'Running' },
    { name: 'Semantic Index', value: 'Healthy' },
    { name: 'Duplicate Detection', value: 'Enabled' },
    { name: 'Smart Tags', value: 'Enabled' },
  ];

  return (
    <main className="p-8">
      <h1 className="text-3xl font-bold">AI Intelligence Operations</h1>
      <div className="grid md:grid-cols-2 gap-4 mt-6">
        {rows.map((row) => (
          <section key={row.name} className="border rounded-2xl p-5">
            <h2 className="font-semibold">{row.name}</h2>
            <p className="text-2xl font-bold mt-2">{row.value}</p>
          </section>
        ))}
      </div>
    </main>
  );
}
