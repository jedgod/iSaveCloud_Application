# iSaveCloud Auth Pages Pack

Drop these files into your Next.js `apps/web` project.

Included:

* `apps/web/app/login/page.tsx` — premium iSaveCloud sign-in page
* `apps/web/app/register/page.tsx` — focused account registration page
* `apps/web/app/create-account/page.tsx` — same implementation exported for your existing route
* `apps/web/lib/auth-client.ts` — browser-safe auth helpers and demo API fallback

Purpose language is aligned to iSaveCloud: secure cloud intelligence, device protection, encrypted vault, theft recovery, backup, location, and multi-cloud file security.

Expected stack:

* Next.js App Router
* React
* Tailwind CSS
* `lucide-react`

Install icons if missing:

```bash
npm install lucide-react
```

Optional API routes to wire later:

* `POST /api/auth/login`
* `POST /api/auth/register`
* `POST /api/auth/passkey/login`
* `POST /api/auth/biometric/session`

