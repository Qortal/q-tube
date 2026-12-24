// A category field: a list with each category's icon (the browser's own drop-down list shows only
// text, so Qortal's logo was missing in it). A popover on computers, a sheet from the bottom on
// phones, like the name switch.
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { CategoryIcon } from './CategoryIcon';
import { NamePopover } from './NameSwitch';
import { Modal } from './ui';
import '../styles/names.css';

interface Item {
  /** null: no category. */
  id: number | null;
  name: string;
}
interface Props {
  id?: string;
  value: number | null;
  onChange(id: number | null): void;
  options: readonly { id: number; name: string }[];
  /** The row for no category; without it a choice can be changed, not taken back. */
  none?: string;
  /** In the field while none is chosen, when that is no row of the list. */
  placeholder?: string;
  required?: boolean;
  /** Not filled in right; `describedBy` is the message about it. */
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
}

/** Letters typed this close together look for one word. */
const TYPE_MS = 1000;

export function CategorySelect({ id, value, onChange, options, none, placeholder, required, invalid, describedBy, disabled }: Props) {
  const own = useId();
  const [open, setOpen] = useState<'popover' | 'sheet' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items: Item[] = none === undefined ? [...options] : [{ id: null, name: none }, ...options];
  const picked = items.find((o) => o.id === value);
  const show = () => setOpen(matchMedia('(max-width: 760px)').matches ? 'sheet' : 'popover');
  const close = (refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  };
  const list = open && (
    <CategoryList
      id={`${own}-list`}
      items={items}
      value={value}
      sheet={open === 'sheet'}
      onPick={(next) => {
        close();
        if (next !== value) onChange(next);
      }}
      onClose={close}
    />
  );
  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={Boolean(open)}
        aria-controls={open ? `${own}-list` : undefined}
        aria-required={required}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        data-pub-invalid={invalid ? 'true' : undefined}
        className={clsx('select cat-select', invalid && 'invalid', !picked && 'empty')}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          show();
        }}
      >
        {picked?.id != null && <CategoryIcon id={picked.id} />}
        <span className="truncate">{picked?.name ?? placeholder ?? 'Choose a category'}</span>
      </button>
      {open === 'sheet' ? (
        <Modal open onClose={() => close()} title="Category">
          {list}
        </Modal>
      ) : (
        open && (
          <NamePopover anchor={trigger} onClose={close}>
            {list}
          </NamePopover>
        )
      )}
    </>
  );
}

function CategoryList({ id, items, value, sheet, onPick, onClose }: { id: string; items: Item[]; value: number | null; sheet: boolean; onPick: (id: number | null) => void; onClose: () => void }) {
  const [active, setActive] = useState(() => Math.max(0, items.findIndex((o) => o.id === value)));
  const box = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: -TYPE_MS });

  useEffect(() => {
    const raf = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, []);
  // The active row stays in view.
  useEffect(() => {
    // (Newer browsers give a promise back: that must not become the effect's clean-up.)
    void box.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    const to = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + 8, PageUp: active - 8, Home: 0, End: items.length }[e.key];
    if (to !== undefined) setActive(Math.max(0, Math.min(items.length - 1, to)));
    else if (e.key === 'Enter' || (e.key === ' ' && e.timeStamp - typed.current.at >= TYPE_MS)) onPick(items[active].id);
    else if (e.key === 'Escape' || e.key === 'Tab') onClose();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Its first letters go to a category; the same letter again to the next one with it.
      const text = (e.timeStamp - typed.current.at < TYPE_MS ? typed.current.text : '') + e.key.toLowerCase();
      typed.current = { text, at: e.timeStamp };
      const same = [...text].every((c) => c === text[0]);
      const word = same ? text[0] : text;
      const from = same ? active + 1 : active;
      const hit = [...items.keys()].map((i) => (from + i) % items.length).find((i) => items[i].name.toLowerCase().startsWith(word));
      if (hit !== undefined) setActive(hit);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className={clsx('nameswitch-panel', sheet && 'sheet')}>
      <div ref={box} id={id} className="nameswitch-list" role="listbox" aria-label="Category" tabIndex={0} aria-activedescendant={`${id}-${active}`} onKeyDown={onKey}>
        {items.map((o, i) => (
          <div
            key={o.id ?? 'none'}
            id={`${id}-${i}`}
            role="option"
            aria-selected={o.id === value}
            className={clsx('nameswitch-row cat-row', i === active && 'active', o.id === value && 'current')}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={() => onPick(o.id)}
          >
            <span className="cat-row-ico">{o.id != null && <CategoryIcon id={o.id} />}</span>
            <span className="grow truncate">{o.name}</span>
            {o.id === value && <Check className="nameswitch-check" />}
          </div>
        ))}
      </div>
    </div>
  );
}
