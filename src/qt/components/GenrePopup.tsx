// The list of genres (GenrePicker.tsx) as a button opens it: a popover at the button on computers, a
// sheet from the bottom on phones.
import { useState, type ReactNode, type RefObject } from 'react';
import { NamePopover } from './NameSwitch';
import { Button, Modal } from './ui';
import '../styles/genres.css';

export function GenrePopup({
  anchor,
  title,
  onClose,
  children,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  title: string;
  /** `refocus`: false when a tap elsewhere closed it. */
  onClose: (refocus?: boolean) => void;
  /** `focus`: its search has the focus from the start. */
  children: (focus: boolean) => ReactNode;
}) {
  const [sheet] = useState(() => matchMedia('(max-width: 760px)').matches);
  return sheet ? (
    <Modal
      open
      pickOnly
      onClose={() => onClose()}
      title={title}
      footer={
        <Button variant="primary" onClick={() => onClose()}>
          Done
        </Button>
      }
    >
      {children(false)}
    </Modal>
  ) : (
    <NamePopover anchor={anchor} onClose={onClose} className="genre-pop">
      {children(true)}
    </NamePopover>
  );
}
