'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DIRECTOR_EPISODE_NOTE_MAX,
  type DirectorEpisodeNotesPatchInput,
  type DirectorStory,
} from '@/shared/contracts/director';
import type { ScriptParsedEpisode } from '@/shared/contracts/director-script';

export function DirectorEpisodePlan({
  episode,
}: {
  episode: ScriptParsedEpisode;
}) {
  return (
    <div className="flex flex-col gap-[10px] text-[13px] leading-[20px] text-[#b0b4ba]">
      {episode.synopsis ? <p>{episode.synopsis}</p> : null}
      {episode.sceneBeats.length > 0 ? (
        <ol className="list-decimal space-y-[6px] pl-[20px]">
          {episode.sceneBeats.map((beat, index) => (
            <li key={index}>{beat}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

type Envelope = {
  success: boolean;
  data?: DirectorStory;
  error?: { code?: string; message?: string };
};

/** Keep a stable draft during progress polling; guard against concurrent AI edits. */
export function DirectorEpisodeReview({
  story,
  planned,
  onSaved,
  onClose,
}: {
  story: DirectorStory;
  planned?: ScriptParsedEpisode;
  onSaved: (story: DirectorStory) => void;
  onClose: () => void;
}) {
  const [baseline, setBaseline] = useState(story);
  const [recap, setRecap] = useState(story.recapText ?? '');
  const [cliffhanger, setCliffhanger] = useState(story.cliffhangerText ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const recapValue = recap.trim() || null;
  const cliffhangerValue = cliffhanger.trim() || null;
  const dirty =
    recapValue !== baseline.recapText ||
    cliffhangerValue !== baseline.cliffhangerText;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const patch: DirectorEpisodeNotesPatchInput = {
        expectedNotes: {
          recapText: baseline.recapText,
          cliffhangerText: baseline.cliffhangerText,
        },
        ...(recapValue !== baseline.recapText ? { recapText: recapValue } : {}),
        ...(cliffhangerValue !== baseline.cliffhangerText
          ? { cliffhangerText: cliffhangerValue }
          : {}),
      };
      const res = await fetch(`/api/director/stories/${story.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const payload = (await res.json()) as Envelope;
      if (!payload.success || !payload.data) {
        setConflict(payload.error?.code === 'conflict');
        throw new Error(
          payload.error?.message ?? "Couldn't save episode notes."
        );
      }
      onSaved(payload.data);
      toast.success('Episode continuity saved');
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't save episode notes."
      );
    } finally {
      setSaving(false);
    }
  };

  const reloadNotes = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/director/stories/${story.id}`, {
        cache: 'no-store',
      });
      const payload = (await res.json()) as Envelope;
      if (!payload.success || !payload.data)
        throw new Error("Couldn't reload episode notes.");
      setBaseline(payload.data);
      setRecap(payload.data.recapText ?? '');
      setCliffhanger(payload.data.cliffhangerText ?? '');
      onSaved(payload.data);
      setError('');
      setConflict(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't reload episode notes."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[85dvh] overflow-y-auto rounded-[16px] border-[#d6e1ff1f] bg-[#101112] p-[20px] text-white sm:max-w-[640px]"
        onPointerDownOutside={(event) => {
          if (dirty || saving) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <DialogTitle className="pr-[20px] text-[18px] leading-[26px]">
          EP{story.episodeNo} · {story.title}
        </DialogTitle>
        <DialogDescription className="text-[13px] leading-[20px] text-[#b0b4ba]">
          Review the script plan and record what actually happened. New episodes
          inherit these notes; the director also reads them for episodes already
          created.
        </DialogDescription>
        {planned ? (
          <section className="rounded-[12px] border border-white/10 p-[12px]">
            <h3 className="mb-[8px] text-[13px] font-semibold">Script plan</h3>
            <DirectorEpisodePlan episode={planned} />
          </section>
        ) : null}
        {(
          [
            {
              label: 'Episode recap',
              value: recap,
              set: setRecap,
              hint: 'What happened in this episode? Keep only events that appear in the finished cut.',
            },
            {
              label: 'Ending cliffhanger',
              value: cliffhanger,
              set: setCliffhanger,
              hint: 'What question, reveal or unfinished action should the next episode open with?',
            },
          ] as const
        ).map(({ label, value, set, hint }) => (
          <label key={label} className="flex flex-col gap-[6px] text-[13px]">
            <span className="font-semibold">{label}</span>
            <textarea
              value={value}
              onChange={(event) => set(event.target.value)}
              rows={3}
              disabled={saving}
              maxLength={DIRECTOR_EPISODE_NOTE_MAX}
              placeholder={hint}
              className="w-full resize-y rounded-[12px] border border-white/10 bg-[#090a0a] px-[12px] py-[10px] leading-[20px] text-white outline-none placeholder:text-[#8a9095] focus:border-[#fb23c2]"
            />
            <span className="text-right text-[11px] text-[#8b8d98]">
              {value.length}/{DIRECTOR_EPISODE_NOTE_MAX}
            </span>
          </label>
        ))}
        {error ? (
          <p role="alert" className="text-[13px] text-[#ff9d9d]">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-[8px]">
          {conflict ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void reloadNotes()}
              className="mr-auto text-[13px] text-white underline disabled:opacity-50"
            >
              Reload saved notes
            </button>
          ) : null}
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-[32px] rounded-full border border-white/20 px-[14px] text-[13px] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !dirty || conflict}
            onClick={() => void save()}
            className="flex h-[32px] items-center gap-[6px] rounded-full bg-white px-[14px] text-[13px] font-semibold text-black disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-[14px] animate-spin" /> : null}
            {saving ? 'Saving…' : 'Save continuity'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
