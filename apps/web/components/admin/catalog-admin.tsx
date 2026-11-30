'use client';

// IDRIMS R8.4: device catalog management inside the protected admin shell. Staged images are previewed here so a second staff member can see
// exactly what they approve. Licence fields are an assertion by the uploader, not proof of legal rights, and the screen says so.
import {useEffect, useState} from 'react';
import type {ComponentProps, ReactNode} from 'react';

// The admin workspace is a light surface: the shared dark Card/Input/Button tokens made this page unreadable there, so it uses plain light elements.
const LIGHT_FIELD = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500';
const LIGHT_BUTTON = 'justify-self-start rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50';
const Card = ({children}: {children: ReactNode}) => <section className="rounded-xl border border-slate-200 bg-white text-slate-900 shadow-sm">{children}</section>;
const CardHeader = ({children}: {children: ReactNode}) => <div className="px-6 pt-5">{children}</div>;
const CardTitle = ({children}: {children: ReactNode}) => <h2 className="text-lg font-semibold text-slate-900">{children}</h2>;
const CardContent = ({children}: {children: ReactNode}) => <div className="p-6 pt-4">{children}</div>;
const FieldInput = (props: ComponentProps<'input'>) => <input {...props} className={LIGHT_FIELD} />;
const ActionButton = ({type = 'submit', ...props}: ComponentProps<'button'>) => <button type={type} {...props} className={LIGHT_BUTTON} />;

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
      <h1 className="text-2xl font-bold text-slate-900">Device Catalog Management</h1>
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
            <FieldInput name="manufacturer" placeholder="Manufacturer" required />
            <FieldInput name="model" placeholder="Model" required />
            <select name="category" aria-label="Category" className={LIGHT_FIELD}>{['android', 'iphone', 'tablet', 'laptop', 'desktop', 'unknown'].map(x => <option key={x}>{x}</option>)}</select>
            <FieldInput name="aliases" placeholder="Model aliases (for example the model number), comma separated" />
            <ActionButton disabled={busy}>Create model</ActionButton>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Licensed image ingestion</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-slate-600">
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
            <select name="model" required aria-label="Model" className={LIGHT_FIELD}>{data.models.map(m => <option key={m.id} value={m.id}>{m.manufacturer} {m.model}</option>)}</select>
            <FieldInput name="image" type="file" accept="image/png,image/jpeg,image/webp" required />
            <FieldInput name="color" placeholder="Colour this image shows (optional)" />
            <FieldInput name="source" placeholder="Source" required />
            <FieldInput name="license" placeholder="Licence" required />
            <FieldInput name="reference" placeholder="Licence evidence reference" required />
            <label className="flex items-center gap-2 text-sm text-slate-700"><input name="rights" type="checkbox" required /> I confirm I have the right to use this image</label>
            <ActionButton disabled={busy}>Stage image</ActionButton>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Image approvals</CardTitle></CardHeader>
        <CardContent>
          {data.images.map(i => (
            <div key={i.id} className="flex items-center justify-between gap-3 border-b border-slate-200 py-2">
              <span className="flex min-w-0 items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/staff/device-catalog/images/${i.id}/preview`} alt="Staged catalog image preview" className="h-14 w-14 shrink-0 rounded border object-contain" />
                <span className="min-w-0 truncate text-sm">
                  {data.models.find(m => String(m.id) === String(i.model_id))?.model ?? `Model ${i.model_id}`}{i.color ? ` (${i.color})` : ''} · {i.license} · {i.approved ? 'Approved' : 'Pending approval'}
                </span>
              </span>
              <ActionButton type="button" disabled={busy} onClick={() => post(`/api/staff/device-catalog/images/${i.id}/approval`, {approved: !i.approved})}>{i.approved ? 'Revoke' : 'Approve'}</ActionButton>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Unrecognized model reports</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-2 text-sm text-slate-600">Each count is the number of registration reports for that model, not the number of distinct devices. Serial numbers and IMEIs are never recorded here.</p>
          {data.unrecognized.map(u => <div key={u.manufacturer + u.identifier + u.category}>{u.manufacturer} {u.identifier} ({u.category}): {u.hits} registration report(s)</div>)}
        </CardContent>
      </Card>
    </div>
  );
}
