// A playlist's own actions: Save (on this device, as the original app saves playlists) and Copy link
// for everyone; Edit and Delete for its owner. Used on playlist cards and in the playlist header.
import clsx from 'clsx';
import { Bookmark, BookmarkCheck, Copy, MoreVertical, PenLine, Trash2 } from 'lucide-react';
import { copyAndSay } from '../../lib/clipboard';
import { deletePlaylistFlow, useSession } from '../../lib/queries';
import { isMine } from '../../lib/service';
import { toast } from '../../lib/store';
import { Button, IconButton, Menu, MenuItem } from '../ui';
import { openPlaylistEditor, playlistLink, useSavedPlaylist, type PlaylistRef } from './actions';
import '../../styles/playlist.css';

/** "Save" / "Saved" for a playlist (the playlist header). */
export function SavePlaylistButton({ p, size = 'sm' }: { p: PlaylistRef; size?: 'sm' | 'md' }) {
  const s = useSavedPlaylist(p);
  return (
    <Button size={size} icon={s.saved ? <BookmarkCheck /> : <Bookmark />} className={clsx('pl-save', s.saved && 'on')} disabled={s.busy} onClick={s.toggle} data-tip={s.saved ? 'Remove from Saved' : 'Save this playlist'}>
      {s.saved ? 'Saved' : 'Save'}
    </Button>
  );
}

/** The ⋯ menu of a playlist card. Clicks stay in the menu (the card around it is a link). */
export function PlaylistCardMenu({ p, className }: { p: PlaylistRef; className?: string }) {
  const session = useSession();
  const own = Boolean(session) && isMine(p.name);
  const s = useSavedPlaylist(p);
  const keep = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <span className={clsx('plc-menu', className)} onClick={keep} onPointerDown={(e) => e.stopPropagation()}>
      <Menu
        trigger={(open) => (
          <IconButton label="Playlist actions" size="sm" onClick={open}>
            <MoreVertical />
          </IconButton>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={s.saved ? <BookmarkCheck /> : <Bookmark />}
              onClick={() => {
                close();
                s.toggle();
              }}
            >
              {s.saved ? 'Remove from Saved' : 'Save playlist'}
            </MenuItem>
            <MenuItem
              icon={<Copy />}
              onClick={() => {
                close();
                copyAndSay(playlistLink(p), () => toast.success('Playlist link copied', 'Paste it in Q-Chat, a Q-App or a message.'));
              }}
            >
              Copy link
            </MenuItem>
            {own && (
              <>
                <div className="menu-sep" />
                <MenuItem
                  icon={<PenLine />}
                  onClick={() => {
                    close();
                    openPlaylistEditor({ mode: 'edit', name: p.name, identifier: p.identifier });
                  }}
                >
                  Edit playlist
                </MenuItem>
                <MenuItem
                  icon={<Trash2 />}
                  danger
                  onClick={() => {
                    close();
                    void deletePlaylistFlow(p);
                  }}
                >
                  Delete playlist
                </MenuItem>
              </>
            )}
          </>
        )}
      </Menu>
    </span>
  );
}
