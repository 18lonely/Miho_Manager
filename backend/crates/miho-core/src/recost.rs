//! Tính lại giá vốn khi ghi lùi ngày (thuần, không CSDL) cho một SKU: tua lớp giá và số dư giá trị về trước mốc
//! (bỏ tác động đang có của các phát sinh từ mốc), rồi phát lại các phát sinh đó theo thứ tự thời gian với đúng quy tắc
//! của engine kho (`stock.rs`). `stock::post_document` nạp dữ liệu, gọi `replay` và ghi kết quả.
//!
//! - Nhập (giá nhập), phiếu đảo phiếu nhập giữ nguyên giá trị; xuất tính lại theo phương pháp của kỳ.
//! - Xuất serial và trả NCC theo phiếu nhập gốc giữ đúng lớp giá đang lấy; xuất khác lấy lại FIFO theo ngày lớp (lô: trong lô).
//! - Khách trả hàng / phiếu đảo của dòng xuất được phát lại thì hoàn về lớp giá và giá vốn mới của dòng xuất đó.
//! - Số dư giá trị lúc mốc = hiện tại − tác động đã ghi của các phát sinh từ mốc (FIFO / bình quân di động xuất hết hàng
//!   lấy toàn bộ giá trị còn lại nên tua lại đúng; bình quân cuối kỳ xuất hết hàng đưa số dư về 0 không tua lại được
//!   phần lẻ do làm tròn).

use std::collections::{BTreeMap, BTreeSet, HashMap};

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;

use crate::inventory::{fifo_allocate, money, split_value, unit_cost, AvgState, CostMethod};

/// Lớp giá của SKU với số lượng còn lại hiện tại.
#[derive(Debug, Clone)]
pub struct Layer {
    pub id: u64,
    pub lot_id: Option<u64>,
    pub date: DateTime<Utc>,
    pub qty_in: Decimal,
    pub remaining: Decimal,
    pub unit_purchase: Decimal,
    pub unit_landed: Decimal,
}

/// Cách lấy lớp giá của dòng xuất.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pick {
    /// FIFO theo ngày lớp; `Some(lô)` thì chỉ lấy lớp của lô đó.
    Free(Option<u64>),
    /// Giữ đúng các lớp đang lấy (serial, trả NCC theo phiếu nhập gốc).
    Kept,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// Nhập tạo lớp giá `layer`.
    In { layer: u64 },
    /// Xuất; `layer_cost` = giá trị luôn theo lớp giá (trả NCC theo phiếu nhập gốc).
    Out { pick: Pick, layer_cost: bool },
    /// Khách trả hàng của dòng xuất `issue_line`; serial hoàn đúng lớp của serial.
    ReturnIn { issue_line: u64, serial: bool },
    /// Phiếu đảo của dòng xuất `orig_line`: hoàn mọi lớp dòng đó còn giữ.
    ReverseOut { orig_line: u64 },
    /// Phiếu đảo của dòng nhập: lấy lại cả lớp `layer`.
    ReverseIn { layer: u64 },
}

impl Kind {
    fn inbound(&self) -> bool {
        matches!(self, Kind::In { .. } | Kind::ReturnIn { .. } | Kind::ReverseOut { .. })
    }
}

/// Một phát sinh từ mốc, theo thứ tự thời gian.
#[derive(Debug, Clone)]
pub struct Event {
    pub line_id: u64,
    pub qty: Decimal,
    pub method: CostMethod,
    /// Đơn giá tạm tính (bình quân cuối kỳ của kỳ trước), nếu có.
    pub provisional: Option<Decimal>,
    /// Giá trị (giá mua, chi phí mua) đang ghi trên dòng.
    pub stored: (Decimal, Decimal),
    /// Tác động đang có lên lớp giá: (lớp, SL), âm = lấy ra, dương = hoàn vào.
    pub effect: Vec<(u64, Decimal)>,
    pub kind: Kind,
}

/// Giá vốn mới của một dòng.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LineCost {
    pub purchase: Decimal,
    pub landed: Decimal,
    /// Dòng xuất: các lớp lấy (lớp, SL, đơn giá mua, đơn giá chi phí mua) để ghi lại `cost_consumptions`.
    pub consumed: Option<Vec<(u64, Decimal, Decimal, Decimal)>>,
    /// Khách trả hàng của dòng xuất được phát lại: các lớp hoàn (ghi lại thành dòng tiêu thụ âm của dòng xuất).
    pub restored: Option<Vec<(u64, Decimal)>>,
}

impl LineCost {
    pub fn total(&self) -> Decimal {
        self.purchase + self.landed
    }
}

#[derive(Debug)]
pub struct Outcome {
    pub lines: HashMap<u64, LineCost>,
    /// SL còn lại cuối cùng của mọi lớp.
    pub remaining: BTreeMap<u64, Decimal>,
    pub avg: AvgState,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReplayError {
    /// Dòng không còn đủ hàng ở lớp giá cần lấy khi phát lại.
    Short(u64),
    /// Dữ liệu lớp giá không khớp (lớp tạo sau mốc đã bị lấy trước mốc...).
    Inconsistent(u64),
}

/// Gán các dòng tiêu thụ âm (lớp, SL dương, theo thứ tự ghi) của một dòng xuất cho các lần khách trả hàng
/// (dòng, SL, theo thứ tự ghi sổ): mỗi lần trả hoàn đúng SL của nó.
pub fn attribute_returns(rows: &[(u64, Decimal)], returns: &[(u64, Decimal)]) -> HashMap<u64, Vec<(u64, Decimal)>> {
    let mut out: HashMap<u64, Vec<(u64, Decimal)>> = HashMap::new();
    let mut rows = rows.iter().copied().peekable();
    let mut carry: Option<(u64, Decimal)> = None;
    for &(line, qty) in returns {
        let mut need = qty;
        while need > Decimal::ZERO {
            let Some((layer, q)) = carry.take().or_else(|| rows.next()) else { break };
            let take = q.min(need);
            out.entry(line).or_default().push((layer, take));
            need -= take;
            if q > take {
                carry = Some((layer, q - take));
            }
        }
    }
    out
}

fn add(map: &mut BTreeMap<u64, Decimal>, layer: u64, q: Decimal) {
    *map.entry(layer).or_default() += q;
}

/// Tua về mốc rồi phát lại `events`. `avg` là số dư giá trị hiện tại của SKU.
pub fn replay(layers: &[Layer], avg: AvgState, events: &[Event]) -> Result<Outcome, ReplayError> {
    let info: HashMap<u64, &Layer> = layers.iter().map(|l| (l.id, l)).collect();
    let mut remaining: BTreeMap<u64, Decimal> = layers.iter().map(|l| (l.id, l.remaining)).collect();

    // Tua lại.
    let mut state = avg;
    for e in events {
        for &(layer, q) in &e.effect {
            add(&mut remaining, layer, -q);
        }
        let sign = if e.kind.inbound() { -Decimal::ONE } else { Decimal::ONE };
        state.qty += sign * e.qty;
        state.purchase_value += sign * e.stored.0;
        state.landed_value += sign * e.stored.1;
    }
    let mut active: BTreeSet<u64> = remaining.keys().copied().collect();
    for e in events {
        if let Kind::In { layer } = e.kind {
            let ok = info.get(&layer).is_some_and(|l| remaining.get(&layer) == Some(&l.qty_in));
            if !ok {
                return Err(ReplayError::Inconsistent(e.line_id));
            }
            active.remove(&layer);
        }
    }

    // Phát lại.
    let mut lines: HashMap<u64, LineCost> = HashMap::new();
    let mut qty_of: HashMap<u64, Decimal> = HashMap::new();
    // Lớp còn giữ của các dòng xuất được phát lại (sau các lần khách trả).
    let mut held: HashMap<u64, BTreeMap<u64, Decimal>> = HashMap::new();
    for e in events {
        let short = ReplayError::Short(e.line_id);
        let cost = match &e.kind {
            Kind::In { layer } => {
                active.insert(*layer);
                state.receive(e.qty, e.stored.0, e.stored.1);
                LineCost { purchase: e.stored.0, landed: e.stored.1, ..Default::default() }
            }
            Kind::Out { pick, layer_cost } => {
                let alloc: Vec<(u64, Decimal)> = match pick {
                    Pick::Kept => e.effect.iter().map(|&(l, q)| (l, -q)).collect(),
                    Pick::Free(lot) => {
                        let mut cands: Vec<&Layer> = active
                            .iter()
                            .filter(|id| remaining[*id] > Decimal::ZERO)
                            .map(|id| info[id])
                            .filter(|l| lot.is_none() || l.lot_id == *lot)
                            .collect();
                        cands.sort_by_key(|l| (l.date, l.id));
                        let view: Vec<(u64, Decimal)> = cands.iter().map(|l| (l.id, remaining[&l.id])).collect();
                        fifo_allocate(&view, e.qty).ok_or(short)?
                    }
                };
                let (mut p, mut l) = (Decimal::ZERO, Decimal::ZERO);
                let mut rows = Vec::new();
                for &(layer, q) in &alloc {
                    if !active.contains(&layer) || remaining.get(&layer).is_none_or(|r| *r < q) {
                        return Err(ReplayError::Short(e.line_id));
                    }
                    add(&mut remaining, layer, -q);
                    let li = info[&layer];
                    p += q * li.unit_purchase;
                    l += q * li.unit_landed;
                    rows.push((layer, q, li.unit_purchase, li.unit_landed));
                }
                let fifo = (money(p), money(l));
                let (purchase, landed) = match e.method {
                    _ if *layer_cost => fifo,
                    // Như engine: xuất hết tồn SKU thì lấy toàn bộ giá trị còn lại, không sót phần lẻ của đơn giá lớp giá.
                    CostMethod::Fifo if e.qty >= state.qty => (state.purchase_value, state.landed_value),
                    CostMethod::Fifo => fifo,
                    CostMethod::AvgMoving => state.avg_value(e.qty),
                    CostMethod::AvgPeriod => {
                        let unit = e.provisional.unwrap_or_else(|| state.unit_cost());
                        split_value(money(unit * e.qty), state.purchase_value, state.landed_value)
                    }
                };
                state.issue(e.qty, purchase, landed);
                let mut kept = BTreeMap::new();
                for &(layer, q) in &alloc {
                    add(&mut kept, layer, q);
                }
                held.insert(e.line_id, kept);
                LineCost { purchase, landed, consumed: Some(rows), restored: None }
            }
            Kind::ReturnIn { issue_line, serial } => {
                let (restore, value, replayed) = match held.get_mut(issue_line) {
                    Some(open) => {
                        let restore = if *serial {
                            e.effect.clone()
                        } else {
                            // Như engine: hoàn từ lớp mới nhất của dòng xuất.
                            let view: Vec<(u64, Decimal)> = open.iter().rev().map(|(l, q)| (*l, *q)).collect();
                            fifo_allocate(&view, e.qty).ok_or(ReplayError::Short(e.line_id))?
                        };
                        for &(layer, q) in &restore {
                            let left = open.get(&layer).copied().unwrap_or_default();
                            if left < q {
                                return Err(ReplayError::Short(e.line_id));
                            }
                            open.insert(layer, left - q);
                        }
                        let src = &lines[issue_line];
                        let n = qty_of[issue_line];
                        let (up, ul) = (unit_cost(src.purchase, n), unit_cost(src.landed, n));
                        (restore, (money(up * e.qty), money(ul * e.qty)), true)
                    }
                    None => (e.effect.clone(), e.stored, false),
                };
                for &(layer, q) in &restore {
                    add(&mut remaining, layer, q);
                }
                state.receive(e.qty, value.0, value.1);
                LineCost { purchase: value.0, landed: value.1, consumed: None, restored: replayed.then_some(restore) }
            }
            Kind::ReverseOut { orig_line } => {
                let (restore, value): (Vec<(u64, Decimal)>, (Decimal, Decimal)) = match held.remove(orig_line) {
                    Some(open) => {
                        let src = &lines[orig_line];
                        let n = qty_of[orig_line];
                        let units = (unit_cost(src.purchase, n), unit_cost(src.landed, n));
                        let value = split_value(src.total(), units.0, units.1);
                        (open.into_iter().filter(|(_, q)| *q > Decimal::ZERO).collect(), value)
                    }
                    None => (e.effect.clone(), e.stored),
                };
                for &(layer, q) in &restore {
                    add(&mut remaining, layer, q);
                }
                state.receive(e.qty, value.0, value.1);
                LineCost { purchase: value.0, landed: value.1, ..Default::default() }
            }
            Kind::ReverseIn { layer } => {
                if !active.contains(layer) || remaining.get(layer).is_none_or(|r| *r < e.qty) {
                    return Err(ReplayError::Short(e.line_id));
                }
                add(&mut remaining, *layer, -e.qty);
                state.issue(e.qty, e.stored.0, e.stored.1);
                LineCost { purchase: e.stored.0, landed: e.stored.1, ..Default::default() }
            }
        };
        qty_of.insert(e.line_id, e.qty);
        lines.insert(e.line_id, cost);
    }
    Ok(Outcome { lines, remaining, avg: state })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn d(v: i64) -> Decimal {
        Decimal::from(v)
    }

    fn day(n: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, n, 3, 0, 0).unwrap()
    }

    fn layer(id: u64, date: u32, qty_in: i64, remaining: i64, unit: i64) -> Layer {
        Layer {
            id,
            lot_id: None,
            date: day(date),
            qty_in: d(qty_in),
            remaining: d(remaining),
            unit_purchase: d(unit),
            unit_landed: Decimal::ZERO,
        }
    }

    fn ev(line_id: u64, qty: i64, stored: i64, effect: Vec<(u64, i64)>, kind: Kind) -> Event {
        Event {
            line_id,
            qty: d(qty),
            method: CostMethod::Fifo,
            provisional: None,
            stored: (d(stored), Decimal::ZERO),
            effect: effect.into_iter().map(|(l, q)| (l, d(q))).collect(),
            kind,
        }
    }

    fn free() -> Kind {
        Kind::Out { pick: Pick::Free(None), layer_cost: false }
    }

    /// Nhập 10 × 100 (ngày 4), xuất 8 (ngày 5, lấy lớp đó → 800). Ghi lùi ngày 2: nhập 10 × 50.
    /// FIFO phát lại: lớp ngày 2 cũ hơn nên phiếu xuất ngày 5 lấy 8 × 50 = 400.
    #[test]
    fn backdated_receipt_moves_fifo() {
        let layers = vec![layer(1, 4, 10, 2, 100), layer(2, 2, 10, 10, 50)];
        let avg = AvgState { qty: d(12), purchase_value: d(700), landed_value: Decimal::ZERO };
        let events = vec![
            ev(20, 10, 500, vec![], Kind::In { layer: 2 }),
            ev(21, 10, 1000, vec![], Kind::In { layer: 1 }),
            ev(10, 8, 800, vec![(1, -8)], free()),
        ];
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&10].total(), d(400));
        assert_eq!(out.lines[&10].consumed, Some(vec![(2, d(8), d(50), Decimal::ZERO)]));
        assert_eq!(out.remaining[&1], d(10));
        assert_eq!(out.remaining[&2], d(2));
        assert_eq!(out.avg, AvgState { qty: d(12), purchase_value: d(1100), landed_value: Decimal::ZERO });
    }

    /// Nhập 10 × 100, 10 × 130; phiếu xuất ngày 5 lấy 8 từ lớp 1 (800). Ghi lùi ngày 3 phiếu xuất 5
    /// (đang lấy tạm 2 lớp 1 + 3 lớp 2): phát lại → phiếu lùi ngày lấy 5 × 100, phiếu ngày 5 lấy 5 × 100 + 3 × 130.
    #[test]
    fn backdated_issue_shifts_later_issue() {
        let layers = vec![layer(1, 1, 10, 0, 100), layer(2, 1, 10, 7, 130)];
        let avg = AvgState { qty: d(7), purchase_value: d(910), landed_value: Decimal::ZERO };
        let events = vec![ev(30, 5, 590, vec![(1, -2), (2, -3)], free()), ev(10, 8, 800, vec![(1, -8)], free())];
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&30].total(), d(500));
        assert_eq!(out.lines[&10].total(), d(890));
        assert_eq!(out.remaining[&2], d(7));
        assert_eq!(out.avg.value(), d(910));
    }

    /// FIFO xuất hết tồn: nhập 300 với giá trị 100.000 (đơn giá lớp làm tròn 333,3333), xuất cả 300 phải lấy đủ
    /// 100.000 theo số dư giá trị, không phải 300 × 333,3333 = 99.999,99 (sót 0,01 treo trên TK hàng tồn kho).
    #[test]
    fn fifo_issue_all_takes_remaining_value() {
        let unit = Decimal::new(3_333_333, 4);
        let layers = vec![Layer {
            id: 1,
            lot_id: None,
            date: day(1),
            qty_in: d(300),
            remaining: d(0),
            unit_purchase: unit,
            unit_landed: Decimal::ZERO,
        }];
        let events = vec![ev(10, 300, 100_000, vec![(1, -300)], free())];
        let out = replay(&layers, AvgState::default(), &events).unwrap();
        assert_eq!(out.lines[&10].purchase, d(100_000));
        assert_eq!(out.avg, AvgState::default());

        // Xuất một phần vẫn theo lớp giá.
        let layers = vec![Layer { remaining: d(100), ..layers[0].clone() }];
        let events = vec![ev(10, 200, 66_666, vec![(1, -200)], free())];
        let avg = AvgState { qty: d(100), purchase_value: d(33_334), landed_value: Decimal::ZERO };
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&10].purchase, Decimal::new(6_666_666, 2));
    }

    /// Bình quân di động: nhập 10 × 100, xuất 5 ngày 5 (500). Ghi lùi ngày 3 nhập 10 × 160 → xuất ngày 5 = 5 × 130.
    #[test]
    fn moving_average_replay() {
        let layers = vec![layer(1, 1, 10, 5, 100), layer(2, 3, 10, 10, 160)];
        let avg = AvgState { qty: d(15), purchase_value: d(2100), landed_value: Decimal::ZERO };
        let mut out_ev = ev(10, 5, 500, vec![(1, -5)], free());
        out_ev.method = CostMethod::AvgMoving;
        let events = vec![ev(20, 10, 1600, vec![], Kind::In { layer: 2 }), out_ev];
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&10].total(), d(650));
        assert_eq!(out.avg, AvgState { qty: d(15), purchase_value: d(1950), landed_value: Decimal::ZERO });
    }

    /// Khách trả 2 của phiếu xuất được phát lại: hoàn về lớp mới và theo giá vốn mới của dòng xuất.
    #[test]
    fn return_follows_replayed_issue() {
        let layers = vec![layer(1, 4, 10, 4, 100), layer(2, 2, 10, 10, 50)];
        let avg = AvgState { qty: d(14), purchase_value: d(900), landed_value: Decimal::ZERO };
        let events = vec![
            ev(20, 10, 500, vec![], Kind::In { layer: 2 }),
            ev(21, 10, 1000, vec![], Kind::In { layer: 1 }),
            ev(10, 8, 800, vec![(1, -8)], free()),
            ev(11, 2, 200, vec![(1, 2)], Kind::ReturnIn { issue_line: 10, serial: false }),
        ];
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&10].total(), d(400));
        assert_eq!(out.lines[&11].total(), d(100));
        assert_eq!(out.lines[&11].restored, Some(vec![(2, d(2))]));
        assert_eq!(out.remaining[&1], d(10));
        assert_eq!(out.remaining[&2], d(4));
    }

    /// Phiếu đảo của phiếu xuất được phát lại hoàn đúng lớp mới, giá trị bằng giá vốn mới.
    #[test]
    fn reversal_follows_replayed_issue() {
        let layers = vec![layer(1, 4, 10, 10, 100), layer(2, 2, 10, 10, 50)];
        let avg = AvgState { qty: d(20), purchase_value: d(1500), landed_value: Decimal::ZERO };
        let events = vec![
            ev(20, 10, 500, vec![], Kind::In { layer: 2 }),
            ev(21, 10, 1000, vec![], Kind::In { layer: 1 }),
            ev(10, 8, 800, vec![(1, -8)], free()),
            ev(12, 8, 800, vec![(1, 8)], Kind::ReverseOut { orig_line: 10 }),
        ];
        let out = replay(&layers, avg, &events).unwrap();
        assert_eq!(out.lines[&12].total(), d(400));
        assert_eq!(out.remaining[&1], d(10));
        assert_eq!(out.remaining[&2], d(10));
        assert_eq!(out.avg.value(), d(1500));
    }

    /// Trả NCC 4 cái theo lớp 1 (ngày 5); ghi lùi ngày 3 phiếu xuất 3 (đang lấy tạm lớp 1 còn 1 + lớp 2 lấy 2).
    /// Phát lại: phiếu lùi ngày lấy 3 của lớp 1 (cũ nhất) nên phiếu trả NCC không còn đủ 4 ở lớp 1.
    #[test]
    fn kept_layer_short() {
        let layers = vec![layer(1, 1, 5, 0, 100), layer(2, 1, 5, 3, 100)];
        let avg = AvgState { qty: d(3), purchase_value: d(300), landed_value: Decimal::ZERO };
        let events = vec![
            ev(30, 3, 300, vec![(1, -1), (2, -2)], free()),
            ev(10, 4, 400, vec![(1, -4)], Kind::Out { pick: Pick::Kept, layer_cost: true }),
        ];
        assert_eq!(replay(&layers, avg, &events).unwrap_err(), ReplayError::Short(10));
    }

    #[test]
    fn layer_created_after_cutoff_must_be_untouched_before() {
        let layers = vec![layer(2, 2, 10, 3, 50)];
        // Lớp 2 do phiếu nhập từ mốc tạo nhưng chỉ có 5 cái được lấy trong các phát sinh từ mốc: dữ liệu lệch.
        let events = vec![ev(20, 10, 500, vec![], Kind::In { layer: 2 }), ev(10, 5, 250, vec![(2, -5)], free())];
        assert_eq!(replay(&layers, AvgState::default(), &events).unwrap_err(), ReplayError::Inconsistent(20));
    }

    #[test]
    fn attribute_returns_in_order() {
        let rows = vec![(5, d(2)), (4, d(1)), (4, d(3))];
        let got = attribute_returns(&rows, &[(100, d(3)), (101, d(2)), (102, d(1))]);
        assert_eq!(got[&100], vec![(5, d(2)), (4, d(1))]);
        assert_eq!(got[&101], vec![(4, d(2))]);
        assert_eq!(got[&102], vec![(4, d(1))]);
    }
}
