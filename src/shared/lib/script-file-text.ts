/**
 * 剧本文件 → 纯文本(D2,纯浏览器端,不上传原件):
 * txt/md 直读;docx 用 mammoth;pdf 用 pdfjs 抽文字层;老式 .doc(Word 97-2003)
 * 读 CFB 容器里 WordDocument 流的 piece table。扫描版 PDF 没有文字层,返回空串。
 */
export async function readScriptFileText(file: File): Promise<string | null> {
  const name = file.name.toLowerCase();
  if (/\.(txt|md|markdown)$/.test(name) || file.type.startsWith('text/')) {
    return file.text();
  }
  if (name.endsWith('.docx')) {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({
      arrayBuffer: await file.arrayBuffer(),
    });
    return result.value;
  }
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    return readPdfText(new Uint8Array(await file.arrayBuffer()));
  }
  if (name.endsWith('.doc') || file.type === 'application/msword') {
    return readWord97Text(new Uint8Array(await file.arrayBuffer()));
  }
  return null;
}

async function readPdfText(data: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // 主线程跑 worker 代码(剧本体量小),免去单独托管 worker 脚本。
  const g = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error worker 构建产物不带类型声明
  g.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const pages: string[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      let line = '';
      const lines: string[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      if (line) lines.push(line);
      pages.push(lines.join('\n'));
    }
  } finally {
    await task.destroy();
  }
  return pages.join('\n\n').trim();
}

/**
 * Word 97 二进制:FIB 给出 Clx 在表流(0Table/1Table)的位置,Clx 的 PlcPcd 列出
 * 每段文字的 CP 区间与在 WordDocument 流中的偏移;fCompressed 段是 cp1252 单字节,
 * 否则 UTF-16LE。
 */
export async function readWord97Text(data: Uint8Array): Promise<string | null> {
  const CFB = await import('cfb');
  const container = CFB.read(data, { type: 'buffer' });
  const stream = (name: string) => {
    const entry = CFB.find(container, name);
    return entry?.content
      ? Uint8Array.from(entry.content as ArrayLike<number>)
      : null;
  };
  const word = stream('WordDocument');
  if (!word || word.length < 0x1aa) return null;
  const wv = new DataView(word.buffer, word.byteOffset, word.byteLength);
  const table = stream(wv.getUint16(0x0a, true) & 0x0200 ? '1Table' : '0Table');
  if (!table) return null;
  const fcClx = wv.getUint32(0x01a2, true);
  const lcbClx = wv.getUint32(0x01a6, true);
  if (!lcbClx || fcClx + lcbClx > table.length) return null;
  const tv = new DataView(table.buffer, table.byteOffset, table.byteLength);
  let pos = fcClx;
  const end = fcClx + lcbClx;
  while (pos < end && table[pos] === 0x01) {
    pos += 3 + tv.getUint16(pos + 1, true);
  }
  if (table[pos] !== 0x02) return null;
  const lcb = tv.getUint32(pos + 1, true);
  const plc = pos + 5;
  const count = (lcb - 4) / 12;
  if (!Number.isInteger(count) || count < 1) return null;
  const cp1252 = new TextDecoder('windows-1252');
  const utf16 = new TextDecoder('utf-16le');
  let text = '';
  for (let i = 0; i < count; i++) {
    const cpStart = tv.getUint32(plc + i * 4, true);
    const cpEnd = tv.getUint32(plc + (i + 1) * 4, true);
    const fcRaw = tv.getUint32(plc + (count + 1) * 4 + i * 8 + 2, true);
    const compressed = (fcRaw & 0x40000000) !== 0;
    const chars = cpEnd - cpStart;
    if (compressed) {
      const fc = (fcRaw & 0x3fffffff) / 2;
      text += cp1252.decode(word.subarray(fc, fc + chars));
    } else {
      text += utf16.decode(word.subarray(fcRaw, fcRaw + chars * 2));
    }
  }
  // 段落/单元格/分页等控制符归一成换行,域代码标记与其它控制字符去掉。
  return text
    .replace(/\x13[^\x13\x14\x15]*\x14/g, '')
    .replace(/\x13[^\x13\x15]*\x15/g, '')
    .replace(/[\r\x07\x0b\x0c]/g, '\n')
    .replace(/[\x00-\x08\x0e-\x1f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
