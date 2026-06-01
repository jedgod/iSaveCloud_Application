# iSaveCloud Web Pages Pack

Drop the `apps/web/app/*` folders into your iSaveCloud monorepo.

## Included pages

- `apps/web/app/page.tsx` — real landing/dashboard entry page
- `apps/web/app/dashboard/page.tsx` — command center dashboard
- `apps/web/app/dasboard/page.tsx` — typo-safe redirect to `/dashboard`
- `apps/web/app/devices/page.tsx` — device registry, lost mode simulation, IMEI/serial inventory
- `apps/web/app/files/page.tsx` — secure files library and upload queue simulation
- `apps/web/app/backup/page.tsx` — backup policies and restore points
- `apps/web/app/billing/page.tsx` — plans, usage, invoices, plan switch simulation
- `apps/web/app/sharing/page.tsx` — secure sharing workflow and active shares
- `apps/web/app/vault/page.tsx` — sensitive record vault with protected reveal simulation
- `apps/web/app/settings/page.tsx` — profile, security, notifications, compliance posture

## Assumptions

These pages use your existing `ProtectedRoute` at:

```ts
import {ProtectedRoute} from '../../components/protected-route';
```

The home page uses the imports you already started with:

```ts
import {APP_NAME} from '@isavecloud/shared';
import {createCardTitle} from '@isavecloud/ui';
```

## Notes

The interactive actions are frontend-safe simulations. Connect them to your backend endpoints later, such as:

- `POST /api/devices`
- `PATCH /api/devices/:id/lost-mode`
- `POST /api/files/upload-session`
- `POST /api/backups/run`
- `POST /api/shares`
- `POST /api/vault/reveal-session`
- `PATCH /api/account/settings`
- `POST /api/billing/checkout-session`
