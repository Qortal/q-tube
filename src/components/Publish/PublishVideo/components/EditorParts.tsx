// The header with a close button and the "Discard changes?" question shared by the classic
// upload, Edit video and playlist editors (see editorLayout.ts for the layout rules).
import CloseIcon from '@mui/icons-material/Close';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
} from '@mui/material';
import { styled } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { PHONE_SHEET } from './editorLayout.ts';

const HeaderRow = styled(Box)(({ theme }) => ({
  position: 'sticky',
  // -1px (and 1px more padding) so no line of the scrolled form shows above it on fractional
  // pixel ratios.
  top: '-1px',
  zIndex: 3,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  padding: '16px 0 8px',
  backgroundColor: 'inherit',
  borderBottom: `1px solid ${theme.palette.divider}`,
  '& > .MuiTypography-root': { minWidth: 0 },
  [PHONE_SHEET]: {
    padding: 'calc(5px + env(safe-area-inset-top, 0px)) 0 4px',
    '& > .MuiTypography-root': { fontSize: '20px', lineHeight: 1.25 },
  },
}));

/** Title row that stays at the top of the editor while the form scrolls. */
export function EditorHeader({ children }: { children: ReactNode }) {
  return <HeaderRow>{children}</HeaderRow>;
}

export function EditorCloseButton({
  onClick,
  label = 'Close',
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <IconButton
      aria-label={label}
      title={label}
      onClick={onClick}
      sx={{
        color: 'text.primary',
        width: 44,
        height: 44,
        marginRight: '-8px',
        flexShrink: 0,
      }}
    >
      <CloseIcon />
    </IconButton>
  );
}

export function DiscardChangesDialog({
  open,
  onKeep,
  onDiscard,
  message = 'Your changes have not been published and will be lost.',
}: {
  open: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  message?: string;
}) {
  return (
    <Dialog
      open={open}
      onClose={onKeep}
      aria-labelledby="discard-changes-title"
      aria-describedby="discard-changes-text"
    >
      <DialogTitle id="discard-changes-title">Discard changes?</DialogTitle>
      <DialogContent>
        <DialogContentText id="discard-changes-text">
          {message}
        </DialogContentText>
      </DialogContent>
      <DialogActions
        disableSpacing
        sx={{ padding: '0 24px 16px', gap: '8px', flexWrap: 'wrap' }}
      >
        <Button variant="contained" onClick={onKeep} autoFocus>
          Keep editing
        </Button>
        <Button variant="contained" color="error" onClick={onDiscard}>
          Discard
        </Button>
      </DialogActions>
    </Dialog>
  );
}
