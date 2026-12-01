import { useEffect } from 'react';

/**
 * 预览用的字体按需注入 —— 一次把五十款全 `<link>` 进来会拖垮首屏,而这一层
 * 只有打开时才需要。同一款只注入一次(id 去重)。
 *
 * 2026-09-09 从 kit-dialogs.tsx 抽出来:`Add Brand Kit` 弹框(工具面参考图区)
 * 的 Typography 卡也要按字体本身排 `Aa`,不能为此把整个 kit-dialogs 拉进包。
 */
export function useGoogleFontPreview(families: readonly string[]) {
  useEffect(() => {
    const added: HTMLLinkElement[] = [];
    for (const family of families) {
      const id = `bkfont-${family.replace(/\s+/g, '-').toLowerCase()}`;
      if (document.getElementById(id)) continue;
      const link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(
        family
      ).replace(/%20/g, '+')}&display=swap`;
      document.head.appendChild(link);
      added.push(link);
    }
    // 不在卸载时移除:同一款字体下次打开还要用,反复插拔会让预览闪一下白。
    return () => void added;
  }, [families]);
}
