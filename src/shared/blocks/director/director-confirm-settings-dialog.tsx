'use client';

/**
 * 不再提醒的项目(图片/音频/视频三开关)+ 自动确认冷静期(等待 10 秒)+
 * 高积分强制确认阈值。设置按项目落库(GET/PUT
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Switch } from '@/shared/components/ui/switch';

import { useDirectorStudioT } from './director-studio-i18n';

export interface DirectorConfirmSettings {
  skipImage: boolean;
  skipAudio: boolean;
  skipVideo: boolean;
  cooldownEnabled: boolean;
  thresholdCredits: number;
}

const SKIP_ROWS = [
  { key: 'skipImage', copy: 'image' },
  { key: 'skipAudio', copy: 'audio' },
  { key: 'skipVideo', copy: 'video' },
] as const;

function SettingRow({
  title,
  hint,
  checked,
  onChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 px-3.5 py-3">
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-[#edeef0]">
          {title}
        </span>
        <span className="block text-[12px] text-[#8a9095]">{hint}</span>
      </span>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        aria-label={title}
        className="data-[state=checked]:bg-[#fb23c2]"
      />
    </label>
  );
}

export function DirectorConfirmSettingsDialog({
  storyId,
  open,
  onOpenChange,
}: {
  storyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useDirectorStudioT();
  const [settings, setSettings] = useState<DirectorConfirmSettings | null>(
    null
  );
  const [threshold, setThreshold] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSettings(null);
    fetch(`/api/director/stories/${storyId}/agent/confirm-settings`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((body: { data?: DirectorConfirmSettings }) => {
        if (cancelled || !body.data) return;
        setSettings(body.data);
        setThreshold(String(body.data.thresholdCredits));
      })
      .catch(() => {
        if (!cancelled) toast.error(t('confirmSettings.loadFailed'));
      });
    return () => {
      cancelled = true;
    };
  }, [open, storyId]);

  const save = async () => {
    if (!settings || saving) return;
    const thresholdCredits = Number(threshold);
    if (!Number.isInteger(thresholdCredits) || thresholdCredits < 0) {
      toast.error(t('confirmSettings.invalidThreshold'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(
        `/api/director/stories/${storyId}/agent/confirm-settings`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...settings, thresholdCredits }),
        }
      );
      if (!res.ok) throw new Error(String(res.status));
      onOpenChange(false);
    } catch {
      toast.error(t('confirmSettings.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const update = (patch: Partial<DirectorConfirmSettings>) =>
    setSettings((current) => (current ? { ...current, ...patch } : current));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100vw-32px)] max-w-[520px] gap-0 rounded-[20px] border-white/10 bg-[#1a1b1c] p-0 text-white sm:max-w-[520px]"
      >
        <div className="border-b border-white/10 px-5 pt-5 pb-4">
          <DialogTitle className="text-[16px] font-semibold text-[#edeef0]">
            {t('confirmSettings.title')}
          </DialogTitle>
          <p className="m-0 mt-1 text-[13px] text-[#8a9095]">
            {t('confirmSettings.subtitle')}
          </p>
        </div>
        {settings ? (
          <div className="space-y-5 px-5 py-4">
            <section>
              <h4 className="m-0 mb-2 text-[13px] font-semibold text-[#edeef0]">
                {t('confirmSettings.skipSection')}
              </h4>
              <div className="divide-y divide-white/10 rounded-[12px] border border-white/10">
                {SKIP_ROWS.map((row) => (
                  <SettingRow
                    key={row.key}
                    title={t(`confirmSettings.${row.copy}Title`)}
                    hint={t(`confirmSettings.${row.copy}Hint`)}
                    checked={settings[row.key]}
                    onChange={(value) => update({ [row.key]: value })}
                  />
                ))}
              </div>
            </section>
            <section>
              <h4 className="m-0 mb-2 text-[13px] font-semibold text-[#edeef0]">
                {t('confirmSettings.cooldownSection')}
              </h4>
              <div className="rounded-[12px] border border-white/10">
                <SettingRow
                  title={t('confirmSettings.cooldownTitle')}
                  hint={t('confirmSettings.cooldownHint')}
                  checked={settings.cooldownEnabled}
                  onChange={(value) => update({ cooldownEnabled: value })}
                />
              </div>
            </section>
            <section className="flex items-center justify-between gap-4">
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-[#edeef0]">
                  {t('confirmSettings.thresholdTitle')}
                </span>
                <span className="block text-[12px] text-[#8a9095]">
                  {t('confirmSettings.thresholdHint')}
                </span>
              </span>
              <span className="flex h-9 w-40 shrink-0 items-center rounded-[10px] border border-white/10 bg-black/20 px-3">
                <input
                  aria-label={t('confirmSettings.thresholdTitle')}
                  inputMode="numeric"
                  value={threshold}
                  onChange={(event) =>
                    setThreshold(event.target.value.replace(/[^\d]/g, ''))
                  }
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#edeef0] outline-none"
                />
                <span className="text-[12px] text-[#8a9095]">
                  {t('confirmSettings.unit')}
                </span>
              </span>
            </section>
          </div>
        ) : (
          <div className="px-5 py-10 text-center text-[13px] text-[#8a9095]">
            {t('confirmSettings.loading')}
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 rounded-full bg-white/10 px-4 text-[13px] text-[#edeef0] hover:bg-white/15"
          >
            {t('confirmSettings.cancel')}
          </button>
          <button
            type="button"
            disabled={!settings || saving}
            onClick={save}
            className="h-9 rounded-full bg-[#fb23c2] px-5 text-[13px] font-semibold text-white hover:brightness-110 disabled:opacity-50"
          >
            {t('confirmSettings.save')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
