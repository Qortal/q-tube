import { useEffect, useState } from 'react';
import { setQuery, useIsShown, useRoute } from './router';

/**
 * A page's own search field, kept in its address (`?find=`): Back from a video shows the same
 * search. `find` follows `text` a moment after the last key.
 */
export function useFind(): { text: string; setText: (text: string) => void; find: string } {
  const find = useRoute().query.get('find') ?? '';
  const [text, setText] = useState(find);
  const [seen, setSeen] = useState(find);
  const [sent, setSent] = useState(find);
  // The address changed from elsewhere (Back, a link to the page): the field follows. What the
  // field sent itself never overwrites what was typed since.
  if (seen !== find) {
    setSeen(find);
    if (find !== sent) {
      setText(find);
      setSent(find);
    }
  }
  // Kept under a video, or while one opens, the address is the video's.
  const shown = useIsShown();
  useEffect(() => {
    const words = text.trim();
    if (!shown || words === find) return;
    const at = location.pathname;
    const t = window.setTimeout(() => {
      if (location.pathname !== at) return;
      setSent(words);
      setQuery({ find: words || null });
    }, 350);
    return () => clearTimeout(t);
  }, [find, shown, text]);
  return { text, setText, find };
}
