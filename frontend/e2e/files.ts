import { crc32, deflateSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { expect, type Locator, type Page } from '@playwright/test';

/** File dùng để tải lên trong test, sinh tại chỗ (không commit file nhị phân). */

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** Ảnh PNG 32×32 RGB hợp lệ (API giải mã, chuyển WebP, tạo thumbnail được). */
export function pngFile(name = 'e2e.png', size = 32) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = 220; raw[o + 1] = (x * 8) & 255; raw[o + 2] = (y * 8) & 255;
    }
  }
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  return { name, mimeType: 'image/png', buffer };
}

/** File lớn hơn giới hạn 10 MB. */
export function hugeFile(name = 'qua-lon.png') {
  const buf = Buffer.alloc(11 * 1024 * 1024, 0);
  pngFile().buffer.copy(buf);
  return { name, mimeType: 'image/png', buffer: buf };
}

/** Workbook 1 sheet "Dữ liệu": dòng 1 là tiêu đề (API so khớp không phân biệt dấu, hoa thường, dấu *). */
export async function xlsxFile(name: string, headers: string[], rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer };
}

/** Bấm nút tải file như người dùng rồi chọn file trong hộp thoại chọn file. */
export async function chooseFile(page: Page, trigger: Locator, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles(file);
}

/** Bấm nút tải xuống, kiểm tra có file về với tên đúng đuôi. */
export async function expectDownload(page: Page, trigger: Locator, ext: RegExp) {
  const dl = page.waitForEvent('download');
  await trigger.click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(ext);
  return d;
}
