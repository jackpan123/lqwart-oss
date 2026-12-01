import taxonomy from '@/shared/data/director/actor-taxonomy.json';
import actors from '@/shared/data/director/public-actors.json';

export type PublicActorOutfit = {
  id: string;
  name: string;
  images: {
    portrait: string;
    threeView?: string;
    expressionSheet?: string;
    fullBody?: string;
    headshot?: string;
    [key: string]: string | undefined;
  };
};
export type PublicActor = {
  id: string;
  name: string;
  names: Record<string, string>;
  taxonomy: Record<string, string[]>;
  voicePreview?: string | null;
  outfits: PublicActorOutfit[];
};
export const PUBLIC_ACTORS: readonly PublicActor[] = actors;
export const ACTOR_TAXONOMY = taxonomy;
export function filterPublicActors(
  query: string,
  filters: Record<string, string[]>
) {
  const term = query.trim().toLocaleLowerCase();
  return PUBLIC_ACTORS.filter(
    (actor) =>
      Object.values(actor.names).some((name) =>
        name.toLocaleLowerCase().includes(term)
      ) &&
      Object.entries(filters).every(
        ([key, values]) =>
          !values.length ||
          values.some((value) => actor.taxonomy[key]?.includes(value))
      )
  );
}
export function publicActorSelection(actorId: string, outfitId: string) {
  const actor = PUBLIC_ACTORS.find((a) => a.id === actorId);
  const outfit = actor?.outfits.find((o) => o.id === outfitId);
  if (!actor || !outfit) return null;
  const refs = [
    'portrait',
    'threeView',
    'expressionSheet',
    'fullBody',
    'headshot',
  ]
    .map((k) => outfit.images[k])
    .filter((url): url is string => !!url);
  return { actor, outfit, refs };
}
