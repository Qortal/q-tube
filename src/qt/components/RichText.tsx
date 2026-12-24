import { useQuery } from '@tanstack/react-query';
import { appKindLabel, appOfAddress } from '../lib/appLinks.ts';
import { mentionsIn } from '../lib/commentTree.ts';
import { linkify } from '../lib/format';
import { seekActive } from '../lib/playerBus';
import { channelPath, Link } from '../lib/router';
import { nameData } from '../lib/service';
import '../styles/name-hints.css';
import { Avatar } from './ui';
import { openWebLink, WebLink } from './WebLink';

/** Handles looked up in one text at most; the rest stay words. */
const LOOKED_UP = 20;

/** An "@handle" that may be of another site: a link only when a Qortal name is called that. */
function MaybeName({ name }: { name: string }) {
  const { data } = useQuery({
    queryKey: ['name-there', name.toLowerCase()],
    queryFn: async () => (await nameData(name))?.name ?? null,
    staleTime: Infinity,
    retry: false,
  });
  return data ? <Link to={channelPath(data)}>@{name}</Link> : `@${name}`;
}

/** `@name` and `@{name with spaces}` lead to the channel. */
function Mentions({ text, sure }: { text: string; sure: boolean }) {
  const found = mentionsIn(text);
  if (!found.length) return text;
  return [
    ...found.flatMap((m, i) => {
      const from = i ? found[i - 1].at + found[i - 1].length : 0;
      return [
        text.slice(from, m.at),
        sure ? (
          <Link key={m.at} to={channelPath(m.name)}>
            @{m.name}
          </Link>
        ) : i < LOOKED_UP ? (
          <MaybeName key={m.at} name={m.name} />
        ) : (
          text.slice(m.at, m.at + m.length)
        ),
      ];
    }),
    text.slice(found[found.length - 1].at + found[found.length - 1].length),
  ];
}

/** A Q-App or website, by its name and picture. */
function AppChip({
  url,
  app,
}: {
  url: string;
  app: NonNullable<ReturnType<typeof appOfAddress>>;
}) {
  const label = appKindLabel(app.kind);
  return (
    <a
      href={url}
      rel="noopener noreferrer nofollow"
      className="app-chip"
      title={`Open ${app.name} (${label})`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openWebLink(url);
      }}
    >
      <Avatar name={app.name} size={18} ring={false} />
      <span className="truncate">{app.name}</span>
    </a>
  );
}

/**
 * Description / comment text. Links open (qortal://) or copy (web), a Q-App or website shows by its
 * name, timestamps jump the video there (`elsewhere`: the text is not about the video that plays, so
 * they do not). `mentions`: "@name" leads to the channel; `known`: only where there is such a name.
 */
export function RichText({
  text,
  mentions,
  elsewhere,
}: {
  text: string;
  mentions?: boolean | 'known';
  elsewhere?: boolean;
}) {
  return (
    <>
      {linkify(text).map((part, i) => {
        if (part.href) {
          const app = appOfAddress(part.href);
          return app ? (
            <AppChip key={i} url={part.href} app={app} />
          ) : (
            <WebLink key={i} href={part.href} text={part.text} />
          );
        }
        if (part.seconds != null && !elsewhere)
          return (
            <button
              key={i}
              type="button"
              className="ts-link"
              onClick={(e) => {
                e.stopPropagation();
                if (!seekActive(part.seconds!)) e.currentTarget.blur();
              }}
            >
              {part.text}
            </button>
          );
        return (
          <span key={i}>
            {mentions ? (
              <Mentions text={part.text} sure={mentions !== 'known'} />
            ) : (
              part.text
            )}
          </span>
        );
      })}
    </>
  );
}
