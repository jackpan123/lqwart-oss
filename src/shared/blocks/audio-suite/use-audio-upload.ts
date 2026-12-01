'use client';

/**
 * 源音频直传 —— Voice Clone(音色样本)与 Voice Changer(待改人声)两面。
 *
 * ## 为什么必须真传
 *
 * 这两面 2026-08-17 之前只做 `URL.createObjectURL` 本地预览:那时音频没有
 * capability,本地 URL 不可能被提交出去,所以「只预览」是诚实的。现在两面接了
 * 真端点,`audio_url` 必须是**供应商能拉到的公网地址** —— fal 在它自己的机器上
 * 去 GET 这个串,一个 `blob:` 开头的 URL 在那边什么都不是。
 *
 * 走 `/api/storage/upload-media`(与视频那 11 个面同一条):它按 md5 去重,
 * 认全部常见音频 MIME(mp3/wav/m4a/aac/ogg/flac/weba),上限 100MB。
 */
import { useState } from 'react';

import { useAppContext } from '@/shared/contexts/app';

/* 英文 —— 整站 UI 是英文,这句原来是中文,直接印在英文面板上。 */
const UPLOAD_ERROR_COPY =
  "Upload failed — try a different file, or again in a moment.";

export function useAudioUpload() {
  const { user, setIsShowSignModal } = useAppContext();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  /**
   * 传一个文件,回它的公网 URL;失败回 null 并把**后端给的人话**填进
   * uploadError(体积/类型被拒时那句话比一条通用文案有用得多)。
   */
  const upload = async (file: File | null | undefined): Promise<string | null> => {
    if (!file) return null;
    if (!user) {
      setIsShowSignModal(true);
      return null;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/storage/upload-media', {
        method: 'POST',
        body: form,
      });
      const payload = (await res.json()) as {
        data?: { url?: string };
        message?: string;
      };
      const url = payload.data?.url;
      if (!url) {
        setUploadError(payload.message || UPLOAD_ERROR_COPY);
        return null;
      }
      return url;
    } catch {
      setUploadError(UPLOAD_ERROR_COPY);
      return null;
    } finally {
      setUploading(false);
    }
  };

  return { upload, uploading, uploadError, setUploadError };
}
