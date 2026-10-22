'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Calendar, ChevronRight, Clock, CloudUpload, CreditCard, FileText, Folder, Monitor, Pencil, Search, Share2, ShieldCheck, ThumbsDown, ThumbsUp, User} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../../admin/users/users.module.css';
import s from './kb.module.css';

type Article = {id: string; title: string; category: string; summary: string; readMinutes: number; views: number; updatedAt: string; updatedBy: string | null; helpful: number | null; votes: number};
type Detail = Article & {body: string; myVote: boolean | null};
type Pending = {id: string; articleId: string | null; title: string; category: string; body: string; note: string | null; ownerId: string; author: string; createdAt: string};
type Overview = {
  categories: {name: string; count: number}[];
  featured: Article | null;
  popular: Article[];
  recent: Article[];
  articles: Article[];
  mine: {id: string; title: string; status: string; createdAt: string}[];
  pending: Pending[];
  admin: boolean;
  me: string;
};
const ICONS: Record<string, typeof User> = {'Account Access': User, 'Storage & Sync': CloudUpload, 'Sharing & Recovery': Share2, 'Billing & Plans': CreditCard, 'Security & Privacy': ShieldCheck, 'Mobile & Desktop': Monitor};
const day = (value: string) => new Date(value).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {method, headers: body === undefined ? undefined : {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fknowledge');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

export default function KnowledgeBasePage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('relevant');
  const [open, setOpen] = useState<Detail | null>(null);
  const [suggest, setSuggest] = useState<{article: Article | null; body: string} | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tableRef = useRef<HTMLElement>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(async () => {
    try {
      setData(await api('kb'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load articles.');
    }
  }, []);
  useEffect(() => {
    void load();
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
    const key = (event: KeyboardEvent) => event.key === 'Escape' && (setOpen(null), setSuggest(null));
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [load]);

  async function read(id: string) {
    try {
      setOpen(await api(`kb/${encodeURIComponent(id)}`));
      void load();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to open the article.');
    }
  }
  async function vote(helpful: boolean) {
    if (!open) return;
    try {
      await api(`kb/${encodeURIComponent(open.id)}/feedback`, 'POST', {helpful});
      setOpen(await api(`kb/${encodeURIComponent(open.id)}`));
      notify('Thanks for the feedback.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to save feedback.');
    }
  }
  async function submitSuggestion(form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      await api('kb-suggestions', 'POST', {articleId: suggest?.article?.id, title: String(form.get('title') || '').trim(), category: String(form.get('category') || ''), body: String(form.get('body') || '').trim(), note: String(form.get('note') || '').trim() || undefined});
      setSuggest(null);
      notify('Suggestion sent. It is published only after an editor reviews it.');
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to send the suggestion.');
    } finally {
      setBusy(false);
    }
  }
  async function decide(item: Pending, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api(`kb-suggestions/${encodeURIComponent(item.id)}/decision`, 'POST', {decision});
      notify(decision === 'APPROVED' ? 'Suggestion published.' : 'Suggestion rejected.');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }

  const needle = query.trim().toLowerCase();
  let list = (data?.articles ?? []).filter(item => (!category || item.category === category) && (!needle || `${item.title} ${item.summary} ${item.category}`.toLowerCase().includes(needle)));
  if (sort === 'updated') list = [...list].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  else if (sort === 'helpful') list = [...list].sort((a, b) => (b.helpful ?? -1) - (a.helpful ?? -1));
  else if (sort === 'relevant') list = [...list].sort((a, b) => b.views - a.views || +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const rows = needle || category || showAll ? list : list.slice(0, 8);
  const featured = data?.featured;
  const helpfulText = (item: Article) => (item.helpful == null ? 'No votes yet' : `${item.helpful}% helpful`);

  return (
    <StaffShell active="knowledge" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} alerts={data?.pending.length ?? 0} onBell={() => notify(data?.pending.length ? `${data.pending.length} suggestion${data.pending.length === 1 ? '' : 's'} awaiting editor review.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}><div><h1>Knowledge Base</h1><p>Find approved guidance for customer support</p></div></div>
        {error ? <div className={u.error} role="alert">{error} <button className={u.link} onClick={() => void load()}>Retry</button></div> : null}

        <div className={s.searchRow}>
          <label className={s.searchBox}><Search size={18} /><input aria-label="Search articles" placeholder="Search help articles, procedures, and troubleshooting…" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button className={`${u.btn} ${u.primary}`} style={{height: 44}} onClick={() => { setFormError(''); setSuggest({article: null, body: ''}); }}><Pencil size={16} /> Suggest Article</button>
          <button className={u.btn} style={{height: 44}} onClick={() => { setCategory(''); tableRef.current?.scrollIntoView({behavior: 'smooth'}); }}><Folder size={16} /> Browse Categories</button>
        </div>

        <div className={s.layout}>
          <div className={s.stack}>
            {featured ? (
              <button className={`${u.card} ${s.featured}`} onClick={() => void read(featured.id)} aria-label={`Open ${featured.title}`}>
                <span className={s.art}><CloudUpload size={64} /></span>
                <span style={{flex: 1}}>
                  <span className={s.tagF}>FEATURED ARTICLE</span>
                  <h3>{featured.title}</h3>
                  <p>{featured.summary}</p>
                  <span className={s.meta}><span><Calendar size={15} /> Updated {day(featured.updatedAt)}</span><span><Clock size={15} /> {featured.readMinutes} min read</span></span>
                </span>
                <ChevronRight size={20} color="#71819b" />
              </button>
            ) : null}

            <section>
              <h2 style={{margin: '0 0 10px', fontSize: 18}}>Browse by Category</h2>
              <div className={s.cats}>
                {(data?.categories ?? []).map(item => { const I = ICONS[item.name] ?? FileText; return (
                  <button key={item.name} className={`${u.card} ${s.cat}`} aria-pressed={category === item.name} onClick={() => { setCategory(category === item.name ? '' : item.name); tableRef.current?.scrollIntoView({behavior: 'smooth'}); }}>
                    <I size={30} color="#2a5db8" /><span>{item.name}</span><small>{item.count} article{item.count === 1 ? '' : 's'}</small>
                  </button>
                ); })}
              </div>
            </section>

            <section ref={tableRef} className={`${u.card} ${s.panel}`} aria-label="All articles">
              <div className={s.head}>
                <h2>All Articles{category ? ` · ${category}` : ''}</h2>
                {category ? <button className={s.linkBtn} onClick={() => setCategory('')}>Clear filter</button> : null}
                <span className={s.muted}>Sort by</span>
                <select className={s.control} aria-label="Sort articles" value={sort} onChange={event => setSort(event.target.value)}>
                  <option value="relevant">Most Relevant</option><option value="updated">Recently Updated</option><option value="helpful">Most Helpful</option>
                </select>
              </div>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th>Title</th><th>Category</th><th>Audience</th><th>Last Updated</th><th>Helpful</th><th>Status</th></tr></thead>
                  <tbody>
                    {rows.map(item => (
                      <tr key={item.id}>
                        <td><button className={s.linkBtn} onClick={() => void read(item.id)}><FileText size={15} style={{marginRight: 8, verticalAlign: '-3px', color: '#71819b'}} />{item.title}</button></td>
                        <td>{item.category}</td><td>Staff</td><td>{day(item.updatedAt)}</td>
                        <td><ThumbsUp size={14} style={{verticalAlign: '-2px', marginRight: 6}} />{item.helpful == null ? '—' : `${item.helpful}%`}</td>
                        <td><span className={`${s.pill} ${s.pGreen}`}>Approved</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data && !rows.length ? <div className={u.empty}>No articles match.</div> : null}
              </div>
              {!needle && !category && list.length > 8 ? <p style={{margin: '10px 0 0'}}><button className={s.linkBtn} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `View all ${list.length} articles`}</button></p> : null}
            </section>

            {data?.admin && data.pending.length ? (
              <section className={`${u.card} ${s.panel}`} aria-label="Suggestions awaiting review">
                <h2>Suggestions awaiting editor review</h2>
                <div className={s.pending}>
                  {data.pending.map(item => (
                    <div key={item.id}>
                      <span><b>{item.title}</b><br /><small className={s.muted}>{item.articleId ? 'Edit to an existing article' : 'New article'} · {item.category} · by {item.author}{item.note ? ` · ${item.note}` : ''}</small></span>
                      <button className={s.smallBtn} onClick={() => setOpen({id: item.id, title: item.title, category: item.category, summary: '', readMinutes: 0, views: 0, updatedAt: item.createdAt, updatedBy: item.author, helpful: null, votes: 0, body: item.body, myVote: null})}>Read</button>
                      <button className={s.smallBtn} disabled={item.ownerId === data.me} title={item.ownerId === data.me ? 'Another editor must review your suggestion' : undefined} onClick={() => void decide(item, 'APPROVED')}>Publish</button>
                      <button className={s.smallBtn} disabled={item.ownerId === data.me} onClick={() => void decide(item, 'REJECTED')}>Reject</button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          <aside className={s.stack} aria-label="Highlights">
            <section className={`${u.card} ${s.panel} ${s.side}`}>
              <h2>Popular Articles</h2>
              <ol className={s.list}>
                {(data?.popular ?? []).map((item, index) => (
                  <li key={item.id}><span className={s.rank}>{index + 1}</span><span><button className={s.linkBtn} onClick={() => void read(item.id)}>{item.title}</button><small>{helpfulText(item)} · {item.readMinutes} min read</small></span></li>
                ))}
              </ol>
            </section>
            <section className={`${u.card} ${s.panel} ${s.side}`}>
              <h2>Recently Updated</h2>
              <ul className={s.list}>
                {(data?.recent ?? []).map(item => (
                  <li key={item.id}><FileText size={20} color="#71819b" /><span><button className={s.linkBtn} onClick={() => void read(item.id)}>{item.title}</button><small>{item.category} · {day(item.updatedAt)}</small></span></li>
                ))}
              </ul>
            </section>
            <section className={`${u.card} ${s.panel} ${s.suggest}`}>
              <h2 style={{fontSize: 15}}><Pencil size={16} style={{marginRight: 8, verticalAlign: '-2px'}} />Suggest an Edit</h2>
              <p>See something that needs updating? Staff can suggest edits or new articles. All changes require editor review before publication.</p>
              <button className={u.btn} onClick={() => { setFormError(''); setSuggest({article: null, body: ''}); }}>Suggest Article</button>
              {data?.mine.length ? <p style={{marginTop: 12, fontSize: 12}}>Your suggestions: {data.mine.map(item => `${item.title} (${item.status.toLowerCase()})`).join(', ')}</p> : null}
            </section>
          </aside>
        </div>
      </div>

      {toast ? <div className={u.toast} role="status">{toast}</div> : null}
      {open ? (
        <div className={u.scrim} onClick={() => setOpen(null)}>
          <div className={u.dialog} style={{width: 'min(640px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            <h2 id="dialog-title">{open.title}</h2>
            <p>{open.category}{open.readMinutes ? ` · ${open.readMinutes} min read` : ''} · updated {day(open.updatedAt)}{open.updatedBy ? ` by ${open.updatedBy}` : ''}</p>
            <div className={s.article}>{open.body}</div>
            {open.readMinutes ? (
              <div className={s.vote}>
                <span className={s.muted}>Was this helpful?</span>
                <button className={u.btn} aria-pressed={open.myVote === true} onClick={() => void vote(true)}><ThumbsUp size={14} /> Yes</button>
                <button className={u.btn} aria-pressed={open.myVote === false} onClick={() => void vote(false)}><ThumbsDown size={14} /> No</button>
                <span className={s.muted}>{helpfulText(open)}</span>
              </div>
            ) : null}
            <div className={u.dialogActions}>
              {open.readMinutes ? <button className={u.btn} onClick={() => { const a = open; setOpen(null); setFormError(''); setSuggest({article: a, body: a.body}); }}><Pencil size={14} /> Suggest edit</button> : null}
              <button className={`${u.btn} ${u.primary}`} onClick={() => setOpen(null)} autoFocus>Close</button>
            </div>
          </div>
        </div>
      ) : null}
      {suggest && data ? (
        <div className={u.scrim} onClick={() => !busy && setSuggest(null)}>
          <div className={u.dialog} style={{width: 'min(640px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            <form className={s.form} onSubmit={event => { event.preventDefault(); void submitSuggestion(new FormData(event.currentTarget)); }}>
              <h2 id="dialog-title" style={{margin: 0}}>{suggest.article ? 'Suggest an edit' : 'Suggest an article'}</h2>
              <p style={{margin: 0}}>An editor reviews every suggestion before anything is published. Do not include customer data.</p>
              <label>Title<input className={s.control} name="title" maxLength={160} defaultValue={suggest.article?.title} autoFocus /></label>
              <label>Category<select className={s.control} name="category" defaultValue={suggest.article?.category ?? data.categories[0]?.name}>{data.categories.map(item => <option key={item.name}>{item.name}</option>)}</select></label>
              <label>Article text<textarea className={s.textarea} name="body" maxLength={8000} defaultValue={suggest.body} /></label>
              <label>Note for the editor (optional)<input className={s.control} name="note" maxLength={500} /></label>
              {formError ? <div className={u.error} role="alert">{formError}</div> : null}
              <div className={u.dialogActions}>
                <button type="button" className={u.btn} disabled={busy} onClick={() => setSuggest(null)}>Cancel</button>
                <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>{busy ? 'Sending…' : 'Send for review'}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
