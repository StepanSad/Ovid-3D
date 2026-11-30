// «Що нового» — одноразовий аркуш після оновлення, у стилі довідки клавіш: зміни ліворуч, сцена праворуч.
import React, { useMemo } from 'react';
import { useI18n } from '../../i18n';
import { ShowcaseSheet, useDemoTexts, type ShowcaseGroup } from '../shortcuts/ShowcaseSheet';
import { WHATS_NEW, WHATS_NEW_VERSION } from './whatsNew';

interface WhatsNewDialogProps {
  open: boolean;
  /** Стабільна функція (useCallback) */
  onClose: () => void;
}

export function WhatsNewDialog({ open, onClose }: WhatsNewDialogProps) {
  const { t } = useI18n();
  const w = t.whatsNew;
  const texts = useDemoTexts();

  const groups: ShowcaseGroup[] = useMemo(
    () =>
      WHATS_NEW.map((group) => ({
        id: group.id,
        label: w.groups[group.id],
        items: group.items.map((item) => ({
          id: item.id,
          lead: <span className={`wn-badge wn-badge--${group.id}`}>{group.id === 'new' ? w.badgeNew : w.badgeFixed}</span>,
          title: w.items[item.id].title,
          desc: w.items[item.id].desc,
          demo: item.demo,
        })),
      })),
    [w]
  );

  if (!open) return null;
  return (
    <ShowcaseSheet
      titleId="whats-new-title"
      formNo={w.formNo}
      formKind={w.formKind(WHATS_NEW_VERSION)}
      note={w.note}
      hint={w.hint}
      closeLabel={w.gotIt}
      groups={groups}
      texts={texts}
      onClose={onClose}
    />
  );
}

export default WhatsNewDialog;
