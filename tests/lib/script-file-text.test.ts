import * as CFB from 'cfb';
import { describe, expect, it } from 'vitest';

import { readScriptFileText } from '@/shared/lib/script-file-text';

/** 剧本上传解析(D2):pdf 文字层、Word 97 piece table、不支持格式。 */

function minimalPdf(lines: string[]): Uint8Array {
  const stream = [
    'BT /F1 12 Tf 14 TL 72 720 Td',
    ...lines.map((l) => `(${l}) Tj T*`),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

/** 两段 piece:一段 cp1252 压缩、一段 UTF-16LE(中文)。 */
function minimalWord97(ascii: string, chinese: string): Uint8Array {
  const word = new Uint8Array(0x400 + ascii.length + chinese.length * 2);
  const wv = new DataView(word.buffer);
  wv.setUint16(0x0a, 0x0200, true); // fWhichTblStm → 1Table
  const asciiAt = 0x400;
  word.set(new TextEncoder().encode(ascii), asciiAt);
  const zhAt = asciiAt + ascii.length;
  for (let i = 0; i < chinese.length; i++) {
    wv.setUint16(zhAt + i * 2, chinese.charCodeAt(i), true);
  }
  const cps = [0, ascii.length, ascii.length + chinese.length];
  const plc = new Uint8Array(cps.length * 4 + 2 * 8);
  const pv = new DataView(plc.buffer);
  cps.forEach((cp, i) => pv.setUint32(i * 4, cp, true));
  pv.setUint32(cps.length * 4 + 2, (asciiAt * 2) | 0x40000000, true);
  pv.setUint32(cps.length * 4 + 8 + 2, zhAt, true);
  const clx = new Uint8Array(5 + plc.length);
  clx[0] = 0x02;
  new DataView(clx.buffer).setUint32(1, plc.length, true);
  clx.set(plc, 5);
  const table = new Uint8Array(16 + clx.length);
  table.set(clx, 16);
  wv.setUint32(0x01a2, 16, true);
  wv.setUint32(0x01a6, clx.length, true);
  const container = CFB.utils.cfb_new();
  CFB.utils.cfb_add(container, '/WordDocument', word);
  CFB.utils.cfb_add(container, '/1Table', table);
  return Uint8Array.from(
    CFB.write(container, { type: 'buffer' }) as ArrayLike<number>
  );
}

const file = (bytes: Uint8Array | string, name: string) =>
  new File([bytes as BlobPart], name);

describe('readScriptFileText', () => {
  it('extracts the text layer of a pdf', async () => {
    const text = await readScriptFileText(
      file(minimalPdf(['EP1 Rainy night', 'The cat waits.']), 'script.pdf')
    );
    expect(text).toContain('EP1 Rainy night');
    expect(text).toContain('The cat waits.');
  });

  it('reads compressed and unicode pieces of a Word 97 .doc', async () => {
    const text = await readScriptFileText(
      file(minimalWord97('EP1\r', '雨夜，橘猫蹲在屋檐下。\r'), 'script.doc')
    );
    expect(text).toBe('EP1\n雨夜，橘猫蹲在屋檐下。');
  });

  it('reads plain text and rejects unknown formats', async () => {
    expect(await readScriptFileText(file('第一集', 'a.txt'))).toBe('第一集');
    expect(await readScriptFileText(file('x', 'a.key'))).toBeNull();
  });
});
