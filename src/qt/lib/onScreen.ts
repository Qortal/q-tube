// One observer for every count in the small lists (LikeCount.tsx, CommentCount.tsx): each is told
// when it comes on screen and when it leaves. A count that is not drawn (display: none) is never on
// screen, so nothing is looked up for it.
const watchers = new WeakMap<Element, (on: boolean) => void>();
let io: IntersectionObserver | null = null;

/** Tells `cb` whether `el` is on screen, until the returned function is called. */
export function watchOnScreen(el: Element, cb: (on: boolean) => void): () => void {
  io ??= new IntersectionObserver((entries) => {
    for (const e of entries) watchers.get(e.target)?.(e.isIntersecting);
  });
  watchers.set(el, cb);
  io.observe(el);
  return () => {
    io?.unobserve(el);
    watchers.delete(el);
  };
}
