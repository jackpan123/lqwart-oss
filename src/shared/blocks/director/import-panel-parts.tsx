'use client';

import { Upload } from 'lucide-react';

/**
 * rgba(214,225,255,.12)、shadow `0 9px 64px rgba(0,0,0,0.45)`。
 *
 * 尺寸**不在**这里:图像是 `h-[80vh] w-[min(860px,calc(100vw-64px))]`(居中弹层),
 * 音频是 400×700 的定位浮层。调用方自己在前面拼尺寸类,拼出来的整串要与各自
 */
export const IMPORT_PANEL_SKIN =
  'overflow-hidden rounded-[20px] border border-[#d6e1ff]/[0.12] bg-[#1b1d1f] shadow-[0px_9px_64px_0px_rgba(0,0,0,0.45)]';

/**
 * (34 = 32 + 上下各 1px 边框)、bg rgba(211,237,248,.11)、border 1px
 * rgba(214,225,255,.02);钮 h32 `px-[10px] py-[8px] rounded-[100px]`,文字
 * 12px/16;激活 bg 白 + rgb(17,17,19) + 600,未激活 rgb(176,180,186) + **500**。
 *
 *   图像 = Creations / Uploads / Favorites,默认 Creations;
 *   音频 = Uploads / Creations / Favorites,默认 **Uploads**。
 * 别顺手在这里写死一份。
 */
export function ImportTabPills<T extends string>({
  tabs,
  value,
  onChange,
  testIdPrefix,
  labelFor,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (tab: T) => void;
  /** 每颗钮的 `data-testid` 前缀,拼成 `{prefix}-{小写页签名}`。 */
  testIdPrefix: string;
  labelFor?: (tab: T) => string;
}) {
  return (
    <div className="flex items-center gap-[2px] rounded-[100px] border border-[#d6e1ff]/[0.02] bg-[#d3edf8]/[0.11]">
      {tabs.map((entry) => {
        const active = value === entry;
        return (
          <button
            key={entry}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(entry)}
            data-testid={`${testIdPrefix}-${entry.toLowerCase()}`}
            className={`flex cursor-pointer items-center justify-center rounded-[100px] px-[10px] py-[8px] transition-colors ${
              active
                ? 'bg-white font-semibold text-[#111113]'
                : 'font-medium text-[#b0b4ba] hover:text-white'
            }`}
          >
            <p className="text-[12px] leading-[16px] whitespace-nowrap">
              {labelFor?.(entry) ?? entry}
            </p>
          </button>
        );
      })}
    </div>
  );
}

/**
 * @xl:grid-cols-5 @2xl:grid-cols-6 gap-[4px] items-start w-full min-w-0`。
 * 容器查询锚在**内容宽**那一层,不锚在滚动视口上(图像面 826 → 六列 134.33,
 * 音频面 374 → 三列 122)。
 */
export function ImportGridFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="@container w-full min-w-0">
      <div className="grid w-full min-w-0 grid-cols-3 items-start gap-[4px] @md:grid-cols-4 @xl:grid-cols-5 @2xl:grid-cols-6">
        {children}
      </div>
    </div>
  );
}

/**
 * 图像面 `Upload Videos`、音频面 `Upload Audio`)。
 *
 *   `col-span-2 h-full w-full min-w-0`
 *   └ `relative h-full w-full`
 *     ├ 空覆盖层 `absolute inset-0 pointer-events-none z-10 rounded-[12px]`
 *     └ `<button flex flex-col items-center w-full h-full>`
 *       └ `basis-0 grow min-h-px min-w-px flex flex-col gap-[12px] items-center
 *          justify-center overflow-hidden px-[10px] py-[10px] rounded-[12px]`
 *          bg rgba(221,234,248,.08)
 *         ├ 圆环 38×38 `p-[10px] rounded-[80px]` border 1px rgba(211,237,248,.11)
 *         │  bg rgba(216,244,246,.04) + 三层 inset 高光(少一条圆环就塌)
 *         └ `<p>` 12/16 semibold tracking .05px rgb(176,180,186) 单行省略
 *
 * 高度靠 `h-full` 跟着行走(行高由同排的方卡定):别改成 `aspect-[2/1]`,
 * 这里沿用本仓的 /.12。
 */
export function ImportUploadTile({
  label,
  disabled,
  onClick,
  testId,
}: {
  /** 磁贴文案(上传中由调用方换成 `Uploading…`)。 */
  label: string;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <div className="col-span-2 h-full w-full min-w-0">
      <div className="relative h-full w-full">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 rounded-[12px]"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          data-testid={testId}
          className="flex h-full w-full cursor-pointer flex-col items-center transition-colors disabled:cursor-default disabled:opacity-60"
        >
          <div className="flex min-h-px w-full min-w-px grow basis-0 flex-col items-center justify-center gap-[12px] overflow-hidden rounded-[12px] bg-[#ddeaf8]/[0.08] px-[10px] py-[10px] transition-colors hover:bg-[#ddeaf8]/[0.12]">
            <span className="relative flex shrink-0 items-center justify-center rounded-[80px] border border-[#d3edf8]/[0.11] bg-[#d8f4f6]/[0.04] p-[10px] text-[#696e77]">
              <Upload size={16} />
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_-2px_8px_0px_rgba(217,237,255,0.25),inset_0px_2px_6px_0px_rgba(217,237,255,0.25),inset_0px_-4px_12px_0px_rgba(217,237,255,0.25)]"
              />
            </span>
            <p className="w-full overflow-hidden text-center text-[12px] leading-[16px] font-semibold tracking-[0.05px] text-nowrap text-ellipsis text-[#b0b4ba]">
              {label}
            </p>
          </div>
        </button>
      </div>
    </div>
  );
}
