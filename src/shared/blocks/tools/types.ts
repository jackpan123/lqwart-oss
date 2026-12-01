export type ToolSection =
  | { kind: 'upload'; title: string; label: string; hint: string }
  | { kind: 'text'; title: string; placeholder: string }
  | { kind: 'community'; title: string };

export type ToolGroupKey = 'video' | 'image' | 'audio' | 'world' | 'character';

export type ToolConfig = {
  slug: string;
  label: string;
  group: ToolGroupKey;
  /** model selector card */
  model: string;
  sections: ToolSection[];
  /** which dock entry renders active; defaults to the group's surface */
  dockKey?: 'video' | 'image' | 'character' | 'world' | 'audio';
};
