'use client';

import {UserRound} from 'lucide-react';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {useI18n} from '@/components/i18n-provider';

export function TrustedContactsPanel({
  contacts,
  onNotify,
}: {
  contacts: any[];
  onNotify: () => void;
}) {
  const {t} = useI18n();
  return (
    <Card className="border-slate-800 bg-slate-900/80 text-white">
      <CardHeader>
        <CardTitle>{t('web.caseOverview.trustedContacts')}</CardTitle>
      </CardHeader>

      <CardContent className="space-y-3">
        {contacts.length === 0 ? (
          <p className="text-sm text-slate-400">{t('web.trustedContactsPanel.noTrustedContactsYet')}</p>
        ) : (
          contacts.map(contact => (
            <div key={contact.id} className="flex items-center gap-3">
              <UserRound className="h-5 w-5 text-slate-300" />
              <div className="flex-1">
                <p className="text-sm font-medium">{contact.name}</p>
                <p className="text-xs text-slate-500">
                  {contact.phone ?? contact.email}
                </p>
              </div>
              <Badge className="border-emerald-400/30 bg-emerald-950/80 text-emerald-300">
                {t('web.advanced.ready')}
              </Badge>
            </div>
          ))
        )}

        <Button
          onClick={onNotify}
          variant="outline"
          className="w-full border-slate-700 bg-slate-950/70 text-slate-100 hover:bg-slate-900">
          {t('web.caseOverview.notifyTrustedContacts')}
        </Button>
      </CardContent>
    </Card>
  );
}
