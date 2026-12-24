// Layout and closing rules shared by the classic upload, Edit video and playlist editors, so they
// can be used on phones: a full-screen sheet with its own scroll, a header and a button bar that
// stay in view, and a question before changes that were not published are thrown away.
import type { Theme } from '@mui/material/styles';
import type { SystemStyleObject } from '@mui/system';
import { useState, type KeyboardEvent } from 'react';

/** Phones held upright (narrow) or sideways (short) get the editor as a full-screen sheet. */
export const PHONE_SHEET = '@media (max-width: 760px), (max-height: 500px)';

/**
 * Goes last in the sx of an editor's ModalBody (sx={[editorOwnSx, editorSheetSx]}) so its phone
 * rules win over the editor's own size rules. The header and the button bar carry the top and
 * bottom padding, so both can stick to the edges of the scrolling body.
 */
export const editorSheetSx: SystemStyleObject<Theme> = {
  paddingTop: 0,
  paddingBottom: 0,
  // The body scrolls; its parts keep their height instead of being squeezed.
  '& > *': { flexShrink: 0 },
  // The description editor's text box is 100% tall under its toolbar, so its last lines ran out
  // of the editor (under the button bar); it takes the height of its text instead.
  '& .ql-container': { height: 'auto' },
  [PHONE_SHEET]: {
    top: 0,
    left: 0,
    transform: 'none',
    width: '100%',
    maxWidth: 'none',
    height: '100%',
    maxHeight: 'none',
    borderRadius: 0,
    boxShadow: 'none',
    boxSizing: 'border-box',
    paddingLeft: '16px',
    paddingRight: '16px',
    gap: '14px',
    overscrollBehavior: 'contain',
    // A thin scrollbar: the desktop one takes 16px of a phone's width.
    '&::-webkit-scrollbar': { width: '6px' },
    '&::-webkit-scrollbar-thumb': { border: 0 },
  },
};

/** The Cancel / Publish row: stays at the bottom of the sheet while the form scrolls. */
export const editorFooterSx: SystemStyleObject<Theme> = {
  position: 'sticky',
  // -1px (and 1px more padding) so no line of the form shows below it on fractional pixel ratios.
  bottom: '-1px',
  zIndex: 3,
  marginTop: 'auto',
  gap: '12px',
  padding: '10px 0 16px',
  backgroundColor: 'inherit',
  borderTop: '1px solid',
  borderColor: 'divider',
  [PHONE_SHEET]: {
    padding: '8px 0 calc(9px + env(safe-area-inset-bottom, 0px))',
  },
};

/** Category and sub-category pickers: side by side, stacked on phones. */
export const categoryRowSx: SystemStyleObject<Theme> = {
  display: 'flex',
  flexDirection: { xs: 'column', sm: 'row' },
  alignItems: { xs: 'stretch', sm: 'center' },
  gap: { xs: 0, sm: '20px' },
};

// Escape keydowns that start on a closed dropdown of the description editor's toolbar. Quill
// claims every Escape there (preventDefault) even when nothing is open, so these still close.
const closedPickerEscapes = new WeakSet<Event>();

/**
 * Closing an editor: right away when nothing was changed, otherwise after "Discard changes?".
 * requestClose suits the close button and Cancel; modalProps go to the editor's
 * <Modal {...modalProps}> (Escape, a tap beside the form); discardDialog goes to
 * <DiscardChangesDialog {...discardDialog} />.
 */
export function useCloseGuard(close: () => void, dirty: boolean) {
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else close();
  };
  const modalProps = {
    // An Escape that an open part of the form used for itself (a toolbar dropdown of the
    // description editor, its link box) closes only that part, not the editor.
    onClose: (
      event: { defaultPrevented?: boolean; nativeEvent?: Event },
      reason: 'backdropClick' | 'escapeKeyDown'
    ) => {
      const native = event.nativeEvent;
      const handled = event.defaultPrevented || native?.defaultPrevented;
      if (
        reason === 'escapeKeyDown' &&
        handled &&
        !(native && closedPickerEscapes.has(native))
      )
        return;
      requestClose();
    },
    // Runs before Quill sees the key, while the dropdown still shows whether it is open.
    onKeyDownCapture: (event: KeyboardEvent<HTMLElement>) => {
      const target = event.target as Element;
      if (
        event.key === 'Escape' &&
        target.closest?.('.ql-picker:not(.ql-expanded)')
      )
        closedPickerEscapes.add(event.nativeEvent);
    },
  };
  const discardDialog = {
    open: asking,
    onKeep: () => setAsking(false),
    onDiscard: () => {
      setAsking(false);
      close();
    },
  };
  return { requestClose, modalProps, discardDialog };
}
