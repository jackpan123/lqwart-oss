/**
 * 音频时长嗅探(纯字节,无依赖)——资产卡右下角那行 `0:05` 的来源。
 *
 * ## 为什么不能沿用 job.input 里的 duration
 *
 * `persistAsyncOutput` 原本写的是 `ctx.durationSeconds * 1000`,那是**用户点
 * Generate 时填的秒数**。音频五面里只有 Create Sound Effects 有这个控件,而且
 * 它默认是 Auto(不下发,让端点自己定长度);voice-over / music / voice-clone /
 * voice-changer 压根没有时长输入。结果就是绝大多数音频卡的 duration_ms 是
 *
 * 时长这件事只有**产物自己**知道:一段旁白多长取决于台词多少字、语速多少,
 * 不是提交时能算出来的数。所以从字节里读。
 *
 * ## 实现范围
 *
 * - **WAV**(48kHz;Lyria 2 时代的产物容器,迁移 0035 起 Create Music 改出 MP3,
 *   但历史资产仍是 WAV,这一支不能删):RIFF 头里 `fmt ` 的字节率与 `data` 的长度
 *   一除即得,精确无歧义。
 * - **MP3**(ElevenLabs 三条端点的产物):优先读 Xing/Info 的帧计数(VBR 也准),
 *   没有就按首帧的 CBR 码率估——ElevenLabs 默认输出 `mp3_44100_128`,是 CBR,
 *   这条路同样准。
 *
 * 认不出的容器(ogg/opus/m4a…)一律回 `null` —— 与 `readImageDimensions` 同一
 * 哲学:**永不抛、拿不到就留 NULL**,绝不猜一个数字填进去。卡上显示 `—` 是
 * 「不知道」,显示一个错的秒数是「说谎」。
 */

/** ID3v2 标签长度(含头)。没有标签回 0。 */
function id3v2Size(buf: Uint8Array): number {
  if (buf.length < 10) return 0;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return 0; // 'ID3'
  // size 是 4 个 syncsafe 字节(每字节只用低 7 位)。
  const size =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);
  const footer = (buf[5] & 0x10) !== 0 ? 10 : 0;
  return 10 + size + footer;
}

const MPEG1_L3_BITRATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const MPEG2_L3_BITRATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000, 0], // MPEG1
  2: [22050, 24000, 16000, 0], // MPEG2
  0: [11025, 12000, 8000, 0], // MPEG2.5
};

/** WAV:`fmt ` 的 byteRate 与 `data` 的 chunk 长度。 */
function wavDurationMs(buf: Uint8Array): number | null {
  if (buf.length < 44) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // 'RIFF' … 'WAVE'
  if (view.getUint32(0, false) !== 0x52494646) return null;
  if (view.getUint32(8, false) !== 0x57415645) return null;

  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= buf.length) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    if (id === 0x666d7420 && offset + 8 + 16 <= buf.length) {
      // 'fmt ' —— byteRate 在 chunk 内偏移 8
      byteRate = view.getUint32(offset + 8 + 8, true);
    } else if (id === 0x64617461) {
      // 'data'
      if (byteRate <= 0) return null;
      // chunk 声明的长度可能大于实际(截断的文件),取二者小值。
      const dataBytes = Math.min(size, buf.length - (offset + 8));
      return Math.round((dataBytes / byteRate) * 1000);
    }
    // chunk 是偶数对齐的:奇数长度后面补一个填充字节。
    offset += 8 + size + (size % 2);
  }
  return null;
}

/** MP3:首个同步帧 → Xing 帧计数,退而求其次按 CBR 码率估。 */
function mp3DurationMs(buf: Uint8Array): number | null {
  const start = id3v2Size(buf);
  // 找首个同步字。只在开头一小段里找 —— 再往后就不是「首帧」而是垃圾数据了。
  let i = start;
  const limit = Math.min(buf.length - 4, start + 65536);
  while (i < limit) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) break;
    i += 1;
  }
  if (i >= limit) return null;

  const versionBits = (buf[i + 1] >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
  const layerBits = (buf[i + 1] >> 1) & 0x03; // 1 = Layer III
  if (layerBits !== 1) return null;
  if (versionBits === 1) return null; // reserved

  const rates = SAMPLE_RATES[versionBits];
  if (!rates) return null;
  const sampleRate = rates[(buf[i + 2] >> 2) & 0x03];
  if (!sampleRate) return null;

  const bitrateIndex = (buf[i + 2] >> 4) & 0x0f;
  const bitrateKbps =
    versionBits === 3
      ? MPEG1_L3_BITRATES[bitrateIndex]
      : MPEG2_L3_BITRATES[bitrateIndex];

  const samplesPerFrame = versionBits === 3 ? 1152 : 576;
  const channelMode = (buf[i + 3] >> 6) & 0x03; // 3 = mono
  const mono = channelMode === 3;

  /*
   * Xing / Info 头:位置 = 帧头 + side info。带帧计数时**优先用它** ——
   * VBR 文件按码率估会错得离谱,而 ElevenLabs 之外的端点未必是 CBR。
   */
  const sideInfo =
    versionBits === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const tagAt = i + 4 + sideInfo;
  if (tagAt + 12 <= buf.length) {
    const tag = String.fromCharCode(
      buf[tagAt],
      buf[tagAt + 1],
      buf[tagAt + 2],
      buf[tagAt + 3]
    );
    if (tag === 'Xing' || tag === 'Info') {
      const flags =
        (buf[tagAt + 4] << 24) |
        (buf[tagAt + 5] << 16) |
        (buf[tagAt + 6] << 8) |
        buf[tagAt + 7];
      if ((flags & 0x01) !== 0) {
        const frames =
          (buf[tagAt + 8] << 24) |
          (buf[tagAt + 9] << 16) |
          (buf[tagAt + 10] << 8) |
          buf[tagAt + 11];
        if (frames > 0) {
          return Math.round((frames * samplesPerFrame * 1000) / sampleRate);
        }
      }
    }
  }

  if (!bitrateKbps) return null;
  // CBR 估:剩余字节 × 8 ÷ 码率。
  const audioBytes = buf.length - i;
  return Math.round((audioBytes * 8) / bitrateKbps);
}

/**
 * 产物字节 → 时长(毫秒)。认不出回 null,**永不抛**。
 *
 * `contentType` 只用来挑解析器;拿不准时两个都试一遍(供应商 CDN 给的
 * content-type 不一定可信 —— 那正是 isOpaqueContentType 存在的理由)。
 */
export function readAudioDurationMs(
  bytes: ArrayBuffer | Uint8Array,
  contentType?: string
): number | null {
  try {
    const buf =
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (buf.length < 16) return null;

    const type = (contentType ?? '').toLowerCase();
    if (type.includes('wav')) return wavDurationMs(buf);
    if (type.includes('mpeg') || type.includes('mp3'))
      return mp3DurationMs(buf);

    // 类型不可信/缺失:按魔数各试一次。
    return wavDurationMs(buf) ?? mp3DurationMs(buf);
  } catch {
    return null;
  }
}
