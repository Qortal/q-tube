// A text box in which people, Q-Apps and websites can be mentioned: "@" (typed, or by the button in
// its corner) opens the names to pick from. A name is written as Torq writes it (@name), an app or
// website as its qortal:// address, so the text reads the same in every app.
import clsx from 'clsx';
import { AtSign } from 'lucide-react';
import {
  useId,
  useRef,
  type RefObject,
  type TextareaHTMLAttributes,
} from 'react';
import { NameHints } from './NameHints';
import { useNameHints } from './useNameHints';

interface MentionBoxProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'value' | 'onChange' | 'onSelect'
> {
  value: string;
  onText: (text: string) => void;
  field?: RefObject<HTMLTextAreaElement | null>;
  /** People only, where an address would be read as it is. */
  peopleOnly?: boolean;
  /** Without the "@" in the corner. */
  plain?: boolean;
}

export function MentionBox({
  value,
  onText,
  field,
  peopleOnly = false,
  plain = false,
  className = 'textarea',
  onKeyDown,
  onBlur,
  ...rest
}: MentionBoxProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = field ?? own;
  const id = useId();
  const hints = useNameHints(
    ref,
    onText,
    rest.maxLength ?? Infinity,
    !peopleOnly
  );
  const still = Boolean(rest.disabled || rest.readOnly);
  const open = hints.open && !still;
  const withAt = !plain && !still;
  return (
    <span className={clsx('mention-box', withAt && 'with-at')} data-hints>
      <textarea
        {...rest}
        ref={ref}
        className={className}
        value={value}
        aria-autocomplete="list"
        aria-controls={open ? id : undefined}
        aria-activedescendant={
          open && hints.rows.length ? `${id}-${hints.index}` : undefined
        }
        onChange={(e) => {
          onText(e.target.value);
          hints.follow();
        }}
        onSelect={hints.follow}
        onKeyDown={(e) => {
          if (!hints.onKey(e)) onKeyDown?.(e);
        }}
        onBlur={(e) => {
          hints.close();
          onBlur?.(e);
        }}
      />
      {withAt && (
        <button
          type="button"
          className="mention-at"
          aria-label={
            peopleOnly ? 'Mention someone' : 'Mention a name, Q-App or website'
          }
          data-tip={
            peopleOnly ? 'Mention someone' : 'Mention a name, Q-App or website'
          }
          // The box keeps the cursor.
          onMouseDown={(e) => e.preventDefault()}
          onClick={hints.begin}
        >
          <AtSign aria-hidden />
        </button>
      )}
      {open && <NameHints hints={hints} field={ref} id={id} />}
    </span>
  );
}
