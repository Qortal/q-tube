// What the app asks the node (lists, texts, small pictures) goes without cookies, which a node has
// no use for. The browser then opens a connection of its own for it, apart from the one its videos
// come over: a video that waits, half loaded, can hold up everything else on its connection.

/** The node wants them after all (one behind a sign-in of its own): from then on they go along. */
let plain = true;
let tried = false;

const refused = (r: Response) => r.status === 401 || r.status === 403;

export async function nodeFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  if (!plain) return fetch(path, init);
  const res = await fetch(path, { ...init, credentials: 'omit' });
  if (tried || !refused(res)) return res;
  const again = await fetch(path, init);
  if (refused(again)) tried = true;
  else plain = false;
  return again;
}
