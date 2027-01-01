import type { Block, Company, Layout, PaperSize, PrintData } from './layout';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const VAR = /\{([a-z0-9_]+)\}/g;

/** Thay biến vào chữ của mẫu. Thoát ký tự HTML ở cả mẫu lẫn dữ liệu; `**` chỉ có tác dụng ở chữ của mẫu. */
function fill(text: string, vars: Record<string, string>): string {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(VAR, (raw, key: string) => (key in vars ? esc(vars[key]) : raw))
    .replace(/\r?\n/g, '<br>');
}

/** Có biến và mọi biến đều trống. */
function isBlank(text: string, vars: Record<string, string>): boolean {
  const keys = [...text.matchAll(VAR)].map((m) => m[1]);
  return keys.length > 0 && keys.every((k) => k in vars && !vars[k].trim());
}

/** Cột căn phải (số) và căn giữa; cột khác căn trái. */
const RIGHT = new Set(['so_luong', 'don_gia', 'chiet_khau', 'thue_suat', 'tien_thue', 'thanh_tien']);
const CENTER = new Set(['stt', 'dvt']);
const cellClass = (key: string) => (RIGHT.has(key) ? ' class="r"' : CENTER.has(key) ? ' class="c"' : '');

function renderBlock(b: Block, data: PrintData, company: Company | undefined): string {
  const { vars, lines } = data;
  switch (b.type) {
    case 'company': {
      const info = [
        `<b>${esc(company?.name || 'Miho')}</b>`,
        b.show_address && company?.address && `Địa chỉ: ${esc(company.address)}`,
        b.show_tax_code && company?.tax_code && `Mã số thuế: ${esc(company.tax_code)}`,
        b.show_phone && company?.phone && `Điện thoại: ${esc(company.phone)}`,
        b.show_email && company?.email && `Email: ${esc(company.email)}`,
      ].filter(Boolean).join('<br>');
      const logo = b.show_logo && company?.logo_url
        ? `<img src="${esc(company.logo_url)}" alt="" style="height:${Number(b.logo_height)}mm;max-width:60mm;object-fit:contain">` : '';
      return `<div class="company">${logo}<div class="info">${info}</div>${b.right_text ? `<div class="c">${fill(b.right_text, vars)}</div>` : ''}</div>`;
    }
    case 'text': {
      if (b.hide_empty && isBlank(b.text, vars)) return '';
      const css = `text-align:${b.align};${b.size ? `font-size:${Number(b.size)}px;` : ''}${b.bold ? 'font-weight:bold;' : ''}${b.italic ? 'font-style:italic;' : ''}`;
      return `<div class="text" style="${css}">${fill(b.text, vars)}</div>`;
    }
    case 'fields': {
      const items = b.items.filter((i) => !(i.hide_empty && isBlank(i.value, vars)));
      const cells = items.map((i) => `<div${i.full || b.columns === 1 ? ' class="full"' : ''}>${i.label ? `${fill(i.label, vars)}: ` : ''}${fill(i.value, vars)}</div>`);
      return cells.length ? `<div class="fields">${cells.join('')}</div>` : '';
    }
    case 'lines': {
      const detail = (l: Record<string, string>) => (b.show_detail && l.chi_tiet ? `<div class="s">${esc(l.chi_tiet).replace(/\n/g, '<br>')}</div>` : '');
      if (b.style === 'bill') {
        const rows = lines.map((l) => `<tr><td colspan="2">${esc(l.ten_hang)}${detail(l)}</td></tr>
          <tr><td>${esc(l.so_luong)} ${esc(l.dvt)} x ${esc(l.don_gia)}</td><td class="r">${esc(l.thanh_tien)}</td></tr>`).join('');
        return `<table class="bill"><tbody>${rows}</tbody></table>`;
      }
      const cols = b.columns.filter((c) => c.visible);
      if (!cols.length) return '';
      const head = cols.map((c) => `<th>${esc(c.label)}</th>`).join('');
      const rows = lines.map((l) => `<tr>${cols.map((c) => `<td${cellClass(c.key)}>${esc(l[c.key])}${c.key === 'ten_hang' ? detail(l) : ''}</td>`).join('')}</tr>`).join('');
      return `<table class="lines"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    case 'totals': {
      // Giá trị trống là người in không có quyền xem (vd giá vốn): bỏ dòng.
      const rows = b.rows.filter((r) => r.visible && vars[r.key])
        .map((r) => `<tr${r.bold ? ' class="b"' : ''}><td>${esc(r.label)}</td><td class="r">${esc(vars[r.key])}</td></tr>`).join('');
      return rows ? `<table class="totals"><tbody>${rows}</tbody></table>` : '';
    }
    case 'sign': {
      const items = b.items.map((i) => `<div><b>${fill(i.title, vars)}</b>${i.note ? `<br><i>${fill(i.note, vars)}</i>` : ''}
        <div style="height:${Number(b.space)}mm"></div>${fill(i.name, vars)}</div>`).join('');
      return items ? `<div class="sign">${items}</div>` : '';
    }
    case 'divider':
      return '<hr>';
  }
}

/** Trang HTML hoàn chỉnh của chứng từ; `autoPrint` mở hộp thoại in khi tải xong (kể cả logo). */
export function renderDocument(
  layout: Layout, paper: PaperSize, data: PrintData, company: Company | undefined, autoPrint: boolean,
): string {
  const k80 = paper === 'K80';
  const margin = Number(layout.margin);
  const page = k80
    ? `@page{size:80mm auto;margin:${margin}mm}body{width:${80 - margin * 2}mm}`
    : `@page{size:${paper} ${layout.orientation === 'landscape' ? 'landscape' : 'portrait'};margin:${margin}mm}`;
  const body = layout.blocks.filter((b) => b.visible).map((b) => renderBlock(b, data, company)).join('\n');
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(data.title)}</title><style>
    ${page}
    *{box-sizing:border-box}
    body{margin:0;color:#000;background:#fff;font-family:${layout.font === 'serif' ? "'Times New Roman',serif" : 'Arial,sans-serif'};font-size:${Number(layout.font_size)}px;line-height:1.4}
    .r{text-align:right}.c{text-align:center}.b{font-weight:bold}.s{font-size:.85em;font-style:italic}
    .company{display:flex;gap:4mm;align-items:flex-start;margin-bottom:2mm}.company .info{flex:1}
    .text{margin:1mm 0}.fields{display:grid;grid-template-columns:1fr 1fr;gap:1mm 6mm;margin:2mm 0}.fields .full{grid-column:1/-1}
    table{border-collapse:collapse;width:100%}.lines{margin-top:3mm}.lines th,.lines td{border:1px solid #666;padding:1mm 1.5mm;vertical-align:top}
    .lines th{background:#f0f0f0}thead{display:table-header-group}tr,.sign{break-inside:avoid}
    .totals{width:${k80 ? '100%' : '50%'};margin:2mm 0 2mm auto}.totals td,.bill td{padding:.5mm 0;vertical-align:top}
    .sign{display:flex;justify-content:space-around;gap:4mm;margin-top:6mm;text-align:center}.sign>div{flex:1}
    hr{border:none;border-top:1px dashed #666;margin:2mm 0}
    @media screen{body{padding:${margin}mm}}
    </style></head><body>${body}${autoPrint ? '<script>window.onload=()=>window.print()</script>' : ''}</body></html>`;
}
