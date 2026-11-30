// Довідка «Клавіші й жести» (F1 або «?» на полиці): перелік дій із клавішами й наочна сцена обраної дії.
import React, { useMemo } from 'react';
import { useI18n } from '../../i18n';
import { guideKeys, useControls } from '../../controls/controls';
import { SHORTCUT_GROUPS, keysFor, type KeyCap } from './shortcutList';
import { MouseIcon } from './ShortcutDemos';
import { ShowcaseSheet, useDemoTexts, type ShowcaseGroup } from './ShowcaseSheet';
import { markKey } from './keyText';

interface ShortcutsDialogProps {
  open: boolean;
  /** Стабільна функція (useCallback) */
  onClose: () => void;
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const { t } = useI18n();
  const s = t.shortcuts;
  const texts = useDemoTexts();
  const controls = useControls();

  const groups: ShowcaseGroup[] = useMemo(() => {
    // клавіші в описах — «ковпачками» (KeyText), а не словами курсивом
    const keys = guideKeys(controls, s.keySpace, s.unassigned, markKey);
    const renderCaps = (combos: KeyCap[][]) =>
      combos.map((combo, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="sc-or">{s.or}</span>}
          <span className="sc-combo">
            {combo.map((cap, j) => (
              <React.Fragment key={j}>
                {j > 0 && <span className="sc-plus">+</span>}
                {'key' in cap ? (
                  <kbd className="sc-key">{cap.key === 'Space' ? s.keySpace : cap.key}</kbd>
                ) : (
                  <span className="sc-mouse">
                    <MouseIcon wheel={cap.mouse === 'wheel' || cap.mouse === 'wheelClick'} />
                    {texts.mouse[cap.mouse]}
                  </span>
                )}
              </React.Fragment>
            ))}
          </span>
        </React.Fragment>
      ));
    return SHORTCUT_GROUPS.map((group) => ({
      id: group.id,
      label: s.groups[group.id],
      items: group.items.map((item) => {
        const caps = keysFor(item, controls);
        const desc = s.items[item.id].desc;
        return {
          id: item.id,
          lead: caps.length > 0 ? renderCaps(caps) : <span className="sc-none">{s.unassigned}</span>,
          title: s.items[item.id].title,
          desc: typeof desc === 'function' ? desc(keys) : desc,
          demo: item.id,
        };
      }),
    }));
  }, [s, texts, controls]);

  if (!open) return null;
  return (
    <ShowcaseSheet
      titleId="shortcuts-title"
      formNo={s.formNo}
      formKind={s.formKind}
      hint={s.hint}
      closeLabel={t.common.close}
      groups={groups}
      texts={texts}
      onClose={onClose}
      closeKeys={['F1']}
    />
  );
}

export default ShortcutsDialog;
