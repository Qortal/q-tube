import { useEffect, useRef } from 'react';
import VideoLibraryIcon from '@mui/icons-material/VideoLibrary';
import { Modal, useTheme } from '@mui/material';
import { useSetAtom } from 'jotai';
import { useAuth } from 'qapp-core';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { menuIconSize } from '../../../constants/Misc.ts';
import { setNotificationAtom } from '../../../state/global/notifications.ts';
import { AddVideoToPlaylistForm } from './components/3-AddVideoToPlaylistForm.tsx';

// Import components
import { PublishVideoInitializer } from './components/1-PublishVideoInitializer.tsx';
import { VideoFileDataForm } from './components/2-VideoFileDataForm.tsx';
import { VideoFormActionButtons } from './components/4-VideoFormActionButtons.tsx';
import { VideoReferenceDataForm } from './components/2-VideoReferenceDataForm.tsx';
import {
  DiscardChangesDialog,
  EditorCloseButton,
  EditorHeader,
} from './components/EditorParts.tsx';
import { editorSheetSx, useCloseGuard } from './components/editorLayout.ts';

import {
  ModalBody,
  NewCrowdfundTitle,
  StyledButton,
} from './PublishVideo-styles.tsx';

import { PublishVideoProvider } from './PublishVideoContext.tsx';
import { useVideoPublishingWorkflow } from './useVideoPublishingWorkflow.tsx';

interface PublishVideoProps {
  afterClose?: () => void;
  /** Open the publish window right away (no menu button). */
  autoOpen?: boolean;
}

export const PublishVideo = ({ afterClose, autoOpen }: PublishVideoProps) => {
  const { t } = useTranslation(['core', 'category']);
  const theme = useTheme();
  const setNotification = useSetAtom(setNotificationAtom);
  const { name: username } = useAuth();

  // Initialize the consolidated video publishing workflow
  const workflow = useVideoPublishingWorkflow(setNotification, afterClose);
  const isEditing = false;
  const opened = useRef(false);
  useEffect(() => {
    if (autoOpen && !opened.current) {
      opened.current = true;
      workflow.openModal();
    }
  }, [autoOpen, workflow]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (workflow.isOpen) wasOpen.current = true;
    else if (autoOpen && wasOpen.current) {
      wasOpen.current = false;
      afterClose?.();
    }
  }, [workflow.isOpen, autoOpen, afterClose]);
  // A video file or a QDN video was picked, or the playlist step was reached: closing asks first.
  const dirty =
    workflow.files.length > 0 ||
    !workflow.isQortalLinkEmpty ||
    workflow.step !== 'videos';
  const { requestClose, modalProps, discardDialog } = useCloseGuard(
    workflow.onClose,
    dirty
  );
  return (
    <>
      {username && !autoOpen && (
        <>
          {isEditing ? null : (
            <StyledButton
              sx={{
                width: '100%',
                justifyContent: 'flex-start',
              }}
              color="primary"
              startIcon={
                <VideoLibraryIcon
                  sx={{
                    color: '#FF0033',
                    width: menuIconSize,
                    height: menuIconSize,
                  }}
                />
              }
              onClick={workflow.openModal}
            >
              {t('core:publish.video', {
                postProcess: 'capitalizeFirstChar',
              })}
            </StyledButton>
          )}
        </>
      )}

      <Modal
        open={workflow.isOpen}
        {...modalProps}
        aria-labelledby="modal-title"
        aria-describedby="modal-description"
      >
        <ModalBody
          sx={[
            {
              width: '100%',
              backgroundColor: 'background.paper',
            },
            editorSheetSx,
          ]}
        >
          <EditorHeader>
            {isEditing ? (
              <NewCrowdfundTitle id="modal-title">
                {t('core:publish.update_video', {
                  postProcess: 'capitalizeEachFirstChar',
                })}
              </NewCrowdfundTitle>
            ) : (
              <NewCrowdfundTitle id="modal-title">
                {t('core:publish.publish_videos', {
                  postProcess: 'capitalizeEachFirstChar',
                })}
              </NewCrowdfundTitle>
            )}
            <EditorCloseButton
              onClick={requestClose}
              label={t('core:action.close', {
                postProcess: 'capitalizeFirstChar',
              })}
            />
          </EditorHeader>

          {/* Cancel asks first too when something would be lost. */}
          <PublishVideoProvider value={{ ...workflow, onClose: requestClose }}>
            {workflow.step === 'videos' && (
              <>
                <PublishVideoInitializer />
                {(workflow.files.length > 0 ||
                  (workflow.publishMethod === 'qortal' &&
                    workflow.videoReference)) && (
                  <>
                    {workflow.publishMethod === 'files' && (
                      <VideoFileDataForm />
                    )}
                    {workflow.publishMethod === 'qortal' && (
                      <VideoReferenceDataForm />
                    )}
                  </>
                )}
              </>
            )}
            {workflow.step === 'playlist' && <AddVideoToPlaylistForm />}
            <VideoFormActionButtons />
          </PublishVideoProvider>
        </ModalBody>
      </Modal>
      <DiscardChangesDialog
        {...discardDialog}
        message="The videos you picked have not been published and will be dropped."
      />
    </>
  );
};
