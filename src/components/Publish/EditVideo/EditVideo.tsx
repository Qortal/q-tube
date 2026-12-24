import {
  Box,
  CircularProgress,
  Modal,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import Compressor from 'compressorjs';
import { useAtom, useSetAtom } from 'jotai';
import { showError, useAuth, useGlobal, usePublish } from 'qapp-core';
import React, { useEffect, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { QTUBE_VIDEO_BASE } from '../../../constants/Identifiers.ts';
import {
  fontSizeMedium,
  maxSize,
  titleFormatter,
  videoMaxSize,
} from '../../../constants/Misc.ts';
import { useMediaInfo } from '../../../hooks/useMediaInfo.tsx';
import {
  AltertObject,
  setNotificationAtom,
} from '../../../state/global/notifications.ts';
import { editVideoAtom } from '../../../state/publish/video.ts';
import { GenreField } from '../../../qt/components/GenreField.tsx';
import { genreForWrite } from '../../../qt/lib/categories.ts';
import {
  filedFrom,
  genresKey,
  headerCodes,
  kindOf,
  qdnDescription,
  type Filed,
} from '../../../qt/lib/genres.ts';
import { objectToBase64 } from '../../../utils/PublishFormatter.ts';
import {
  getFileExtension,
  getFileName,
  processFilename,
} from '../../../utils/stringFunctions.ts';
import { FrameExtractor } from '../../common/FrameExtractor/FrameExtractor.tsx';
import ImageUploader from '../../common/ImageUploader.tsx';
import { TextEditor } from '../../common/TextEditor/TextEditor.tsx';
import { extractTextFromHTML } from '../../common/TextEditor/utils.ts';

import { toBase64 } from '../PublishVideo/useVideoPublishingWorkflow.tsx';
import {
  VideoFilenameDisplay,
  VideoDurationDisplay,
} from '../PublishVideo/components/VideoFormElements.tsx';
import {
  DiscardChangesDialog,
  EditorCloseButton,
  EditorHeader,
} from '../PublishVideo/components/EditorParts.tsx';
import {
  editorFooterSx,
  editorSheetSx,
  useCloseGuard,
} from '../PublishVideo/components/editorLayout.ts';

import {
  AddCoverImageButton,
  AddLogoIcon,
  CoverImagePreview,
  CrowdfundActionButton,
  CrowdfundActionButtonRow,
  CustomInputField,
  LogoPreviewRow,
  ModalBody,
  NewCrowdfundTitle,
  TimesIcon,
} from './EditVideo-styles.tsx';

export const EditVideo = () => {
  const theme = useTheme();
  const setNotification = useSetAtom(setNotificationAtom);
  const setEditVideo = useSetAtom(editVideoAtom);
  const { name: username, address: userAddress } = useAuth();
  const { lists } = useGlobal();
  const [editVideoProperties] = useAtom(editVideoAtom);

  const publishFromLibrary = usePublish();

  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [coverImage, setCoverImage] = useState<string>('');
  const [file, setFile] = useState<null | File>(null);
  const [filed, setFiled] = useState<Filed>({});
  const [imageExtracts, setImageExtracts] = useState<any>([]);
  const [videoProcessingProgress, setVideoProcessingProgress] =
    useState<number>(0);
  const [framesExtractedCount, setFramesExtractedCount] = useState<number[]>([
    0, 0, 0, 0,
  ]);
  const [videoDurations, setVideoDurations] = useState<number[]>([
    editVideoProperties?.duration || 0,
  ]);
  // Set by the user's own edits only (not by loading the video), so closing asks first.
  const [touched, setTouched] = useState(false);
  // The replacement file's frame size, once the browser has read it (for its quality).
  const [fileDims, setFileDims] = useState<{ width: number; height: number } | null>(null);
  const { isHEVC } = useMediaInfo();

  useEffect(() => {
    // Handle undefined duration by displaying as 0
    const duration =
      editVideoProperties?.duration !== undefined
        ? editVideoProperties.duration
        : 0;
    setVideoDurations([Math.floor(duration)]);
  }, [editVideoProperties?.duration]);

  // Calculate video processing progress
  useEffect(() => {
    if (!file && !editVideoProperties?.videoReference) {
      setVideoProcessingProgress(0);
      return;
    }

    const totalPoints = 5; // 4 frames + 1 duration
    let completedPoints = 0;

    // Count successful frame extractions (non-empty strings)
    const successfulFrames = imageExtracts.filter(
      (extract) => extract && extract.length > 0
    ).length;
    completedPoints += successfulFrames;

    // Add duration point if duration is available
    if (videoDurations[0] > 0) {
      completedPoints += 1;
    }

    const progress = Math.floor((completedPoints / totalPoints) * 100);
    setVideoProcessingProgress(progress);
  }, [
    imageExtracts,
    videoDurations,
    file,
    editVideoProperties?.videoReference,
  ]);

  const { getRootProps, getInputProps } = useDropzone({
    accept: {
      'video/*': [],
    },
    maxFiles: 1,
    maxSize,
    onDrop: async (acceptedFiles, rejectedFiles) => {
      const firstFile = acceptedFiles[0];

      const notSupportedCodec = await isHEVC(firstFile);

      const isMKV = getFileExtension(firstFile) === 'mkv';
      const isUnsupportedFile = notSupportedCodec || isMKV;

      if (isUnsupportedFile) {
        if (notSupportedCodec)
          showError(`${firstFile.name} uses the unsupported encoding: HEVC`);
        if (isMKV)
          showError(
            `${firstFile.name} uses the unsupported file container: MKV`
          );
      } else {
        setFile(firstFile);
        setFileDims(null);
        setTouched(true);
        // Reset progress when a new file is selected
        setVideoProcessingProgress(0);
        setFramesExtractedCount([0, 0, 0, 0]);
        setImageExtracts([]);
        // Update title based on filename (same as PublishVideo)
        const fileName = getFileName(firstFile?.name || '');
        const filteredTitle = fileName.replace(titleFormatter, '');
        // Its title stays: it is the same video with another file.
        setTitle((t) => t.trim() || filteredTitle || '');
        // Auto-refresh duration when a new file is selected
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.onloadedmetadata = () => {
          setVideoDurations([Math.floor(video.duration)]);
          if (video.videoWidth > 0 && video.videoHeight > 0)
            setFileDims({ width: video.videoWidth, height: video.videoHeight });
          URL.revokeObjectURL(video.src);
        };
        video.src = URL.createObjectURL(firstFile);
      }

      let errorString: null | string = null;

      rejectedFiles.forEach(({ file, errors }) => {
        errors.forEach((error) => {
          if (error.code === 'file-too-large') {
            errorString = `File must be under ${videoMaxSize}MB`;
          }
          console.error(`Error with file ${file.name}: ${error.message}`);
        });
      });
      if (errorString) {
        const notificationObj: AltertObject = {
          msg: errorString,
          alertType: 'error',
        };
        setNotification(notificationObj);
      }
    },
  });

  useEffect(() => {
    if (editVideoProperties) {
      setTitle(editVideoProperties?.title || '');
      if (editVideoProperties?.htmlDescription) {
        setDescription(editVideoProperties?.htmlDescription);
      } else if (editVideoProperties?.fullDescription) {
        const paragraph = `<p>${editVideoProperties?.fullDescription}</p>`;
        setDescription(paragraph);
      }
      setCoverImage(editVideoProperties?.videoImage || '');

      setFiled(filedFrom(editVideoProperties));
    }
  }, [editVideoProperties]);

  const onClose = () => {
    setEditVideo(null);
    setFile(null);
    setTitle('');
    setImageExtracts([]);
    setDescription('');
    setCoverImage('');
    setVideoProcessingProgress(0);
    setFramesExtractedCount([0, 0, 0, 0]);
    setVideoDurations([0]);
    setFiled({});
    setFileDims(null);
    setTouched(false);
  };
  const { requestClose, modalProps, discardDialog } = useCloseGuard(
    onClose,
    touched
  );

  async function publishQDNResource() {
    try {
      if (!username) throw new Error('A name is required to publish');
      if (!title) throw new Error('Please enter a title');
      if (!coverImage) throw new Error('Please select cover image');
      if (filed.category == null) throw new Error('Please select a category');
      if (!editVideoProperties) return;
      if (!userAddress) throw new Error('Unable to locate user address');

      // A new file's length is still being read (an old one may never have had it).
      if (file && videoDurations[0] === 0) {
        showError('Video duration is still loading');
        return;
      }
      let errorMsg = '';
      let name = '';
      if (username) {
        name = username;
      }
      if (!name) {
        errorMsg =
          'Cannot publish without access to your name. Please authenticate.';
      }

      if (editVideoProperties?.user !== username) {
        errorMsg = "Cannot publish another user's resource";
      }

      if (errorMsg) {
        const notificationObj: AltertObject = {
          msg: errorMsg,
          alertType: 'error',
        };
        setNotification(notificationObj);
        return;
      }
      const listOfPublishes: any[] = [];
      // Written as classic Q-Tube and LinQ know it (116 → 199, 216 → 299), with the exact genres.
      const filing = {
        category: filed.category,
        subcategory: genreForWrite(filed.subcategory) ?? '',
        ...genresKey(filed.genres),
      };

      const fullDescription = extractTextFromHTML(description);
      let fileExtension = 'mp4';
      const fileExtensionSplit = file?.name?.split('.');
      if (fileExtensionSplit && fileExtensionSplit?.length > 1) {
        fileExtension = fileExtensionSplit?.pop() || 'mp4';
      }

      const filename = title;
      const alphanumericString = processFilename(filename);

      // Every key of the listing stays (year, quality, watchNext, Subscreen's and unknown keys);
      // only the window's own fields change. id/user/created/updated are the editor's, not the listing's.
      /* eslint-disable @typescript-eslint/no-unused-vars */
      const {
        id: _id,
        user: _user,
        created: _c,
        updated: _u,
        genres: _g,
        ...base
      } = editVideoProperties;
      /* eslint-enable @typescript-eslint/no-unused-vars */
      const videoObject: any = {
        ...base,
        title,
        htmlDescription: description,
        fullDescription,
        videoImage: coverImage,
        videoReference: base.videoReference,
        extracts: file ? imageExtracts : base.extracts,
        commentsId: base.commentsId,
        ...filing,
        code: base.code,
        videoType: file?.type || base.videoType || 'video/mp4',
        filename: `${alphanumericString.trim()}.${fileExtension}`,
        fileSize: file?.size || base.fileSize || 0,
        duration: videoDurations[0] || base.duration || 0,
      };
      if (file) {
        // These described the old file. The new file's quality comes from its frame size.
        for (const key of [
          'quality',
          'videoWidth',
          'videoHeight',
          'width',
          'height',
          'resolution',
          'videoCodec',
        ])
          delete videoObject[key];
        if (fileDims) {
          const { qualityFromDimensions } = await import(
            '../../../qt/lib/subscreen/utils/media.ts'
          );
          const quality = qualityFromDimensions(
            fileDims.width,
            fileDims.height
          );
          if (quality) videoObject.quality = quality;
        }
      }
      // The QDN description is plain text (the header and the first 150 characters).
      const metadescription = qdnDescription(
        `${headerCodes(filing)}code:${base.code ?? ''}`,
        fullDescription.slice(0, 150)
      );

      // Description is obtained from raw data
      const requestBodyJson: any = {
        action: 'PUBLISH_QDN_RESOURCE',
        name: username,
        service: 'DOCUMENT',
        data64: await objectToBase64(videoObject),
        title: title.slice(0, 50),
        description: metadescription,
        identifier: editVideoProperties.id,
        tag1: QTUBE_VIDEO_BASE,
        filename: `video_metadata.json`,
      };
      listOfPublishes.push(requestBodyJson);

      if (file && editVideoProperties.videoReference?.identifier) {
        const requestBodyVideo: any = {
          action: 'PUBLISH_QDN_RESOURCE',
          name: username,
          service: 'VIDEO',
          file,
          title: title.slice(0, 50),
          description: metadescription,
          identifier: editVideoProperties.videoReference?.identifier,
          tag1: QTUBE_VIDEO_BASE,
          filename: file.name,
        };
        listOfPublishes.push(requestBodyVideo);
      }

      await publishFromLibrary.publishMultipleResources(listOfPublishes);

      lists.updateNewResources([
        {
          data: videoObject,
          qortalMetadata: {
            identifier: editVideoProperties.id,
            service: 'DOCUMENT',
            name: username,
            size: 100,
            updated: Date.now(),
            metadata: {
              title: title.slice(0, 50),
              description: metadescription,
              tags: [QTUBE_VIDEO_BASE],
            },
            created: editVideoProperties?.created,
          },
        },
      ]);
      const notificationObj: AltertObject = {
        msg: 'Video updated',
        alertType: 'success',
      };
      setNotification(notificationObj);

      onClose();
    } catch (error: any) {
      const isError = error instanceof Error;
      const message = isError ? error?.message : 'Failed to publish update';
      const notificationObj: AltertObject = {
        msg: message,
        alertType: 'error',
      };
      setNotification(notificationObj);
      throw new Error('Failed to publish update');
    }
  }

  const onFramesExtracted = async (imgs) => {
    try {
      const imagesExtracts: string[] = [];

      for (const img of imgs) {
        try {
          let compressedFile;
          const image = img;
          await new Promise<void>((resolve) => {
            new Compressor(image, {
              quality: 0.8,
              maxWidth: 750,
              mimeType: 'image/webp',
              success(result) {
                const file = new File([result], 'name', {
                  type: 'image/webp',
                });
                compressedFile = file;
                resolve();
              },
              error(error) {
                console.error(error);
              },
            });
          });
          if (!compressedFile) continue;
          const result = await toBase64(compressedFile);

          if (result && typeof result === 'string') {
            imagesExtracts.push(result);
          }
        } catch (error) {
          console.error(error);
        }
      }

      setImageExtracts(imagesExtracts);
    } catch (error) {
      console.error(error);
    }
  };
  return (
    <>
      <Modal
        open={!!editVideoProperties}
        {...modalProps}
        aria-labelledby="modal-title"
        aria-describedby="modal-description"
      >
        <ModalBody
          sx={[
            { maxHeight: '98vh', backgroundColor: 'background.paper' },
            editorSheetSx,
          ]}
        >
          <EditorHeader>
            <NewCrowdfundTitle id="modal-title">
              Update Video properties
            </NewCrowdfundTitle>
            <EditorCloseButton onClick={requestClose} />
          </EditorHeader>
          <>
            <Tooltip
              title="Cannot add files while videos are processing"
              arrow
              disableHoverListener={
                videoProcessingProgress <= 0 || videoProcessingProgress >= 100
              }
              slotProps={{
                tooltip: {
                  sx: {
                    fontSize: fontSizeMedium,
                  },
                },
              }}
            >
              <Box
                {...getRootProps()}
                sx={{
                  border: '1px dashed gray',
                  padding: 2,
                  textAlign: 'center',
                  marginBottom: 2,
                  cursor: 'pointer',
                  opacity:
                    videoProcessingProgress > 0 && videoProcessingProgress < 100
                      ? 0.5
                      : 1,
                }}
              >
                <input
                  {...getInputProps()}
                  disabled={
                    videoProcessingProgress > 0 && videoProcessingProgress < 100
                  }
                />
                <Typography>Click to update video file - optional</Typography>
              </Box>
            </Tooltip>
            <Box sx={{ width: '100%', marginBottom: 2 }}>
              <Typography
                component="label"
                htmlFor="edit-video-categories"
                sx={{ display: 'block', marginBottom: 1 }}
              >
                {kindOf(filed.category) === 'video' ? 'Categories' : 'Genres'}
              </Typography>
              <GenreField
                id="edit-video-categories"
                value={filed}
                kinds
                inPlace
                required
                onChange={(next) => {
                  setFiled(next);
                  setTouched(true);
                }}
              />
            </Box>
            {(file || editVideoProperties?.videoReference) && (
              <FrameExtractor
                videoFile={file || undefined}
                fileReference={
                  file
                    ? undefined
                    : {
                        name: editVideoProperties?.videoReference?.name,
                        service: editVideoProperties?.videoReference?.service,
                        identifier:
                          editVideoProperties?.videoReference?.identifier,
                      }
                }
                onFramesExtracted={(imgs) => onFramesExtracted(imgs)}
                onFrameProgress={(frameIndex, frameCount) => {
                  setFramesExtractedCount((prev) => {
                    const newCount = [...prev];
                    newCount[frameIndex] = frameCount;
                    return newCount;
                  });
                }}
                videoDurations={videoDurations}
                setVideoDurations={setVideoDurations}
                index={0}
                shouldProcess={true}
              />
            )}
            <React.Fragment>
              {!coverImage ? (
                <ImageUploader
                  onPick={(img: string) => {
                    setCoverImage(img);
                    setTouched(true);
                  }}
                >
                  <AddCoverImageButton variant="contained">
                    Add Cover Image
                    <AddLogoIcon
                      sx={{
                        height: '25px',
                        width: 'auto',
                      }}
                    ></AddLogoIcon>
                  </AddCoverImageButton>
                </ImageUploader>
              ) : (
                <LogoPreviewRow>
                  <CoverImagePreview src={coverImage} alt="logo" />
                  <TimesIcon
                    color={theme.palette.text.primary}
                    onClickFunc={() => {
                      setCoverImage('');
                      setTouched(true);
                    }}
                    height={'32'}
                    width={'32'}
                  ></TimesIcon>
                </LogoPreviewRow>
              )}
              <CustomInputField
                name="title"
                label="Title of video"
                variant="filled"
                value={title}
                onChange={(e) => {
                  const value = e.target.value;
                  const formattedValue = value.replace(titleFormatter, '');
                  setTitle(formattedValue);
                  setTouched(true);
                }}
                inputProps={{ maxLength: 180 }}
                required
              />
              {/* Show filename when EditVideo opens or when file is updated */}
              <VideoFilenameDisplay
                filename={
                  file
                    ? file.name
                    : editVideoProperties?.filename || 'No file selected'
                }
                fileExtension={
                  file
                    ? file.name.includes('.')
                      ? ''
                      : `.${file.type.split('/')[1]}`
                    : ''
                }
              />
              {/* Show duration display when EditVideo opens or when file is updated */}
              <VideoDurationDisplay duration={videoDurations[0]} />
              <Typography
                sx={{
                  fontSize: '18px',
                }}
              >
                Description of video
              </Typography>
              <TextEditor
                inlineContent={description}
                setInlineContent={(
                  value: string,
                  _delta: unknown,
                  source: string
                ) => {
                  setDescription(value);
                  // The editor also reports its own clean-up of the loaded text; only typing counts.
                  if (source === 'user') setTouched(true);
                }}
              />
            </React.Fragment>
          </>

          <CrowdfundActionButtonRow sx={editorFooterSx}>
            <CrowdfundActionButton
              onClick={() => {
                requestClose();
              }}
              variant="contained"
              color="error"
            >
              Cancel
            </CrowdfundActionButton>
            <Box
              sx={{
                display: 'flex',
                gap: '20px',
                alignItems: 'center',
              }}
            >
              <CrowdfundActionButton
                variant="contained"
                onClick={() => {
                  publishQDNResource();
                }}
                disabled={!!file && videoProcessingProgress < 100}
              >
                {!!file &&
                videoProcessingProgress > 0 &&
                videoProcessingProgress < 100
                  ? `Video Processing ${videoProcessingProgress}%`
                  : 'Publish'}
              </CrowdfundActionButton>
            </Box>
          </CrowdfundActionButtonRow>
        </ModalBody>
      </Modal>
      <DiscardChangesDialog
        {...discardDialog}
        message="Your changes to this video have not been published and will be lost."
      />
    </>
  );
};
