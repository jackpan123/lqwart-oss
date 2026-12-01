/**
 * Read-only Director example projects for /suite/director/example/[slug].
 *
 * An example is a finished project replayed in the editor: the production chat
 * on the left and the board/timeline in read-only mode. The open-source build
 * ships no examples; a deployment can register its own seeds here, using the
 * DirectorBoard / DirectorClip contract shapes.
 */
import type { DirectorBoard, DirectorClip } from '@/shared/contracts/director';

/**
 * Transcript items replayed in the example shell's left column. They render with
 * the same agent-chat message cards as a live session.
 */
export type DirectorExampleChatItem =
  | { type: 'user'; text: string; collapsible?: boolean }
  | { type: 'assistant'; text: string }
  | { type: 'step'; title: string }
  /** Long document card (e.g. a script), collapsed by default, rendered as markdown. */
  | { type: 'doc'; title?: string; body: string }
  /** Question-and-answer replay, shown as one user message. */
  | { type: 'qa'; items: Array<{ q: string; a: string }> }
  | { type: 'images'; label: string; keys: string[]; model?: string }
  | {
      type: 'audio';
      label: string;
      mediaKey: string;
      duration: string;
      model?: string;
    }
  | { type: 'video'; title: string; videoKey: string; posterKey: string };

export interface DirectorExampleSeed {
  slug: string;
  title: string;
  board: DirectorBoard;
  clips: DirectorClip[];
  transcript: DirectorExampleChatItem[];
}

/** Registered examples, keyed by slug. */
export const DIRECTOR_EXAMPLES: Record<string, DirectorExampleSeed> = {};
