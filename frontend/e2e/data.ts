/** Mã dữ liệu kiểm thử theo hậu tố run (xem docs/KICH_BAN_KIEM_THU_E2E.md mục 0.3). */
export function codes(run: string) {
  const r = run;
  return {
    unitC: `C${r}`, unitH: `H${r}`,
    whA: `KA${r}`, whB: `KB${r}`,
    channel: `KENH${r}`, carrier: `GHN${r}`, expenseCat: `CP${r}`, dept: `PB${r}`,
    brand: `Thương hiệu E2E ${r}`, customerType: `Khách sỉ ${r}`,
    cat: `DM${r}`, catChild: `DMC${r}`,
    sp1: `SP1${r}`, sku1d: `SP1D${r}`, sku1x: `SP1X${r}`,
    sp2: `SP2${r}`, sku2: `SP2L${r}`,
    sp3: `SP3${r}`, sku3: `SP3S${r}`,
    kh1: `KH1${r}`, kh2: `KH2${r}`, ncc1: `NCC1${r}`, ncc2: `NCC2${r}`, collector: `DVVC${r}`,
    phone: (n: number) => `09${String(parseInt(r, 36) % 100000).padStart(5, '0')}${String(n).padStart(3, '0')}`,
    cashTM: `TM${r}`, cashNH: `NH${r}`,
    priceList: `BG${r}`,
    lot: `L${r}`,
  };
}
