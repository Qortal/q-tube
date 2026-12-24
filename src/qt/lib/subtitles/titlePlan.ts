// The subtitle files of a movie or a series, added to its publish plan: sent after the last
// listings, for the videos that count. The plan is changed in place (publishTitle.ts keeps
// what it replaced under the plan itself), from its first state each time it is reviewed.
import { plannedRequests, type TitlePlan } from '../publishTitle';
import { resourceKey, type PublishResource } from '../publishVideo';
import { draftsFor, type SubDraft } from './drafts';
import { inSendOrder, subtitleResource, tooLargeForPublicNode } from './publish';

type Base = Pick<TitlePlan, 'final' | 'resources' | 'labels' | 'resourceCount' | 'confirmations' | 'feeQort' | 'tooBig' | 'listingRequests'>;
const bases = new WeakMap<TitlePlan, Base>();

/** Puts the picked subtitle files of the plan's videos into it (none: the plan as it was made). */
export async function addSubtitles(plan: TitlePlan, drafts: readonly SubDraft[], name: string, publicNode: boolean): Promise<void> {
  const base: Base = bases.get(plan) ?? {
    final: plan.final,
    resources: plan.resources,
    labels: plan.labels,
    resourceCount: plan.resourceCount,
    confirmations: plan.confirmations,
    feeQort: plan.feeQort,
    tooBig: plan.tooBig,
    listingRequests: plan.listingRequests,
  };
  bases.set(plan, base);
  Object.assign(plan, base);
  const videos = plan.windows.flatMap((w) => w.files.flat()).filter((r) => r.service === 'VIDEO' && r.file);
  const labels: Record<string, string> = { ...base.labels };
  const tooBig = [...base.tooBig];
  const tracks: { video: string; resource: PublishResource }[] = [];
  for (const v of videos)
    for (const d of inSendOrder(draftsFor(v.file!, drafts))) {
      const resource = await subtitleResource(d, { name, video: { name: v.name, identifier: v.identifier } });
      if (publicNode && tooLargeForPublicNode(resource)) tooBig.push(`${d.sourceName} is too large for a public node (about 330 KB of text at most).`);
      labels[resourceKey(resource)] = videos.length > 1 ? `Subtitles: ${resource.title} for ${v.file!.name}` : `Subtitles: ${resource.title}`;
      tracks.push({ video: resourceKey(v), resource });
    }
  if (!tracks.length) return;
  const groupsFor = (landed: Set<string>) => tracks.filter((t) => landed.has(t.video)).map((t) => [t.resource]);
  const unit = base.resourceCount ? base.feeQort / base.resourceCount : 0.01;
  plan.final = (landed, missing) => [...base.final(landed, missing), ...groupsFor(landed)];
  // How many more requests the plan takes with them.
  const more = plannedRequests(plan).requests.length - base.confirmations;
  plan.resources = [...(base.resources ?? []), ...tracks.map((t) => t.resource)];
  plan.labels = labels;
  plan.tooBig = tooBig;
  plan.resourceCount = base.resourceCount + tracks.length;
  plan.feeQort = Math.round((base.feeQort + tracks.length * unit) * 1e8) / 1e8;
  plan.confirmations = base.confirmations + more;
  if (plan.twoSteps) plan.listingRequests = (base.listingRequests ?? 0) + more;
}
