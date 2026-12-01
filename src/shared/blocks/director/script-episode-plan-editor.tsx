'use client';

import type { ScriptParsedEpisode } from '@/shared/contracts/director-script';

/** The reviewed order is the order saved in the series document. */
export function ScriptEpisodePlanEditor({
  episode,
  onChange,
}: {
  episode: ScriptParsedEpisode;
  onChange: (episode: ScriptParsedEpisode) => void;
}) {
  const move = (index: number, by: number) => {
    const beats = [...episode.sceneBeats];
    const destination = index + by;
    if (destination < 0 || destination >= beats.length) return;
    [beats[index], beats[destination]] = [beats[destination]!, beats[index]!];
    onChange({ ...episode, sceneBeats: beats });
  };
  const fieldClass =
    'w-full resize-y rounded-[8px] border border-white/10 bg-[#090a0a] px-[8px] py-[6px] text-[12px] leading-[18px] text-white outline-none focus:border-[#fb23c2]';
  return (
    <details className="w-full border-t border-white/10 pt-[6px] text-[12px] text-[#b0b4ba]">
      <summary className="cursor-pointer text-white">
        Review EP{episode.index} plot
      </summary>
      <div className="mt-[8px] flex flex-col gap-[8px]">
        <label className="flex flex-col gap-[4px]">
          <span>Synopsis</span>
          <textarea
            aria-label={`EP${episode.index} synopsis`}
            rows={3}
            maxLength={1000}
            value={episode.synopsis}
            onChange={(event) =>
              onChange({ ...episode, synopsis: event.target.value })
            }
            className={fieldClass}
          />
        </label>
        <p>Scene order · {episode.sceneBeats.length}/12</p>
        <ol className="flex flex-col gap-[8px]">
          {episode.sceneBeats.map((beat, index) => (
            <li key={index} className="flex flex-col gap-[4px]">
              <textarea
                aria-label={`EP${episode.index} scene ${index + 1}`}
                rows={3}
                maxLength={300}
                value={beat}
                onChange={(event) =>
                  onChange({
                    ...episode,
                    sceneBeats: episode.sceneBeats.map((value, at) =>
                      at === index ? event.target.value : value
                    ),
                  })
                }
                className={fieldClass}
              />
              <div className="flex gap-[10px] text-[11px]">
                <button
                  type="button"
                  aria-label={`Move EP${episode.index} scene ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className="disabled:opacity-30"
                >
                  Move up
                </button>
                <button
                  type="button"
                  aria-label={`Move EP${episode.index} scene ${index + 1} down`}
                  disabled={index === episode.sceneBeats.length - 1}
                  onClick={() => move(index, 1)}
                  className="disabled:opacity-30"
                >
                  Move down
                </button>
                <button
                  type="button"
                  aria-label={`Remove EP${episode.index} scene ${index + 1}`}
                  onClick={() =>
                    onChange({
                      ...episode,
                      sceneBeats: episode.sceneBeats.filter(
                        (_, at) => at !== index
                      ),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ol>
        <button
          type="button"
          disabled={episode.sceneBeats.length >= 12}
          onClick={() =>
            onChange({ ...episode, sceneBeats: [...episode.sceneBeats, ''] })
          }
          className="w-fit text-white underline disabled:opacity-30"
        >
          Add EP{episode.index} scene
        </button>
        <p className="text-[11px] leading-[16px]">
          Describe the action, dialogue and what changes in each scene. These
          edits update the episode plan; edit the full script above to change
          the original dialogue.
        </p>
      </div>
    </details>
  );
}
