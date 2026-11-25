'use client';

// IDRIMS R8.4: device catalog management inside the protected admin shell. Staged images are previewed here so a second staff member can see
// exactly what they approve. Licence fields are an assertion by the uploader, not proof of legal rights, and the screen says so.
import {useEffect, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';

type Model = {id: string; manufacturer: string; model: string};
type Catalog = {
  models: Model[];
  images: {id: string; model_id: string; color: string; asset_key: string; approved: boolean; license: string; source: string; license_reference: string; approved_by: string | null}[];
  unrecognized: {manufacturer: string; identifier: string; category: string; hits: string}[];
  legacyUnservable: number;
};
type Request = (path: string, init?: RequestInit) => Promise<Response>;

const MESSAGES: Record<number, string> = {
  400: 'The request was not valid. Check the fields and the image (PNG, JPEG or WebP up to 5 MB).',
  401: 'Sign in again to continue.',
  403: 'You do not have the catalog permission, or a recent MFA verification is needed.',
  404: 'That item no longer exists.',
  409: 'Refused: an image must be approved by a different staff member than the one who uploaded it, and models cannot be duplicated.',
  413: 'The image is too large.',
  422: 'The file was rejected by the security scan.',
  429: 'Too many requests. Try again in a minute.',
};

export function CatalogAdmin({request}: {request: Request}) {
  const [data, setData] = useState<Catalog>({models: [], images: [], unrecognized: [], legacyUnservable: 0});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await request('/api/staff/device-catalog');
    if (!response.ok) throw new Error(MESSAGES[response.status] || 'The catalog is unavailable.');
    setData(await response.json());
  }
  useEffect(() => {
    load().catch(e => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function post(path: string, body: unknown) {
    setBusy(true);
    setError('');
    try {
      const response = await request(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      if (!response.ok) throw new Error(MESSAGES[response.status] || 'The request could not be completed.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Device Catalog Management</h1>
      {error && <p role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {data.legacyUnservable > 0 && (
        <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {data.legacyUnservable} approved legacy image(s) have no stored file and are not shown to devices. Re-upload and approve them to restore them.
        </p>
      )}

      <Card>
        <CardHeader><CardTitle>Create model</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3" onSubmit={e => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void post('/api/staff/device-catalog/models', {manufacturer: f.get('manufacturer'), model: f.get('model'), category: f.get('category'), aliases: String(f.get('aliases') || '').split(',')});
          }}>
            <Input name="manufacturer" placeholder="Manufacturer" required />
            <Input name="model" placeholder="Model" required />
            <select name="category" aria-label="Category">{['android', 'iphone', 'tablet', 'laptop', 'desktop', 'unknown'].map(x => <option key={x}>{x}</option>)}</select>
            <Input name="aliases" placeholder="Model aliases (for example the model number), comma separated" />
            <Button disabled={busy}>Create model</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Licensed image ingestion</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-slate-400">
            Licence details are your assertion and are recorded with your name; they are not proof of legal rights. A different staff member must approve the image before any device sees it.
            Images are re-encoded to WebP and stripped of metadata. No manufacturer images are bundled with the product.
          </p>
          <form className="grid gap-3" onSubmit={async e => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const file = f.get('image');
            if (!(file instanceof File) || file.size > 5242880) { setError('Select an image up to 5 MB.'); return; }
            const bytes = new Uint8Array(await file.arrayBuffer());
            let raw = '';
            for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
            await post(`/api/staff/device-catalog/models/${f.get('model')}/images`, {base64: btoa(raw), color: f.get('color'), source: f.get('source'), license: f.get('license'), licenseReference: f.get('reference'), rightsConfirmed: f.get('rights') === 'on'});
          }}>
            <select name="model" required aria-label="Model">{data.models.map(m => <option key={m.id} value={m.id}>{m.manufacturer} {m.model}</option>)}</select>
            <Input name="image" type="file" accept="image/png,image/jpeg,image/webp" required />
            <Input name="color" placeholder="Colour this image shows (optional)" />
            <Input name="source" placeholder="Source" required />
            <Input name="license" placeholder="Licence" required />
            <Input name="reference" placeholder="Licence evidence reference" required />
            <label><input name="rights" type="checkbox" required /> I confirm I have the right to use this image</label>
            <Button disabled={busy}>Stage image</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Image approvals</CardTitle></CardHeader>
        <CardContent>
          {data.images.map(i => (
            <div key={i.id} className="flex items-center justify-between gap-3 border-b py-2">
              <span className="flex min-w-0 items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/staff/device-catalog/images/${i.id}/preview`} alt="Staged catalog image preview" className="h-14 w-14 shrink-0 rounded border object-contain" />
                <span className="min-w-0 truncate text-sm">
                  {data.models.find(m => String(m.id) === String(i.model_id))?.model ?? `Model ${i.model_id}`}{i.color ? ` (${i.color})` : ''} · {i.license} · {i.approved ? 'Approved' : 'Pending approval'}
                </span>
              </span>
              <Button disabled={busy} onClick={() => post(`/api/staff/device-catalog/images/${i.id}/approval`, {approved: !i.approved})}>{i.approved ? 'Revoke' : 'Approve'}</Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Unrecognized model reports</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-2 text-sm text-slate-400">Each count is the number of registration reports for that model, not the number of distinct devices. Serial numbers and IMEIs are never recorded here.</p>
          {data.unrecognized.map(u => <div key={u.manufacturer + u.identifier + u.category}>{u.manufacturer} {u.identifier} ({u.category}): {u.hits} registration report(s)</div>)}
        </CardContent>
      </Card>
    </div>
  );
}
