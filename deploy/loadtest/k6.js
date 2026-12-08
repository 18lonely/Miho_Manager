// Load test 1.000 người dùng đồng thời (§3.5 đặc tả): mỗi người 1 thao tác / 5–20 giây.
// Chạy trên stack tạm deploy/loadtest (xem docker-compose.yml). Không chạy vào CSDL thật:
// phần chuẩn bị tạo kho, sản phẩm, nhập tồn, người dùng, quy tắc IP.
import http from 'k6/http';
import { check, sleep, fail } from 'k6';

const BASE = __ENV.BASE_URL || 'http://web/api/v1';
const ADMIN_PW = __ENV.ADMIN_PASSWORD || 'LoadTest@2026';
const ADMIN_PW_NEW = ADMIN_PW + 'x';
// Đăng nhập giới hạn 50 lần / 15 phút / IP: mỗi người dùng chỉ đăng nhập một lần.
const USERS = 40;
const USER_PW = 'LoadUser@2026';

export const options = {
  setupTimeout: '5m',
  scenarios: {
    users: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: Number(__ENV.VUS || 1000) },
        { duration: __ENV.DURATION || '5m', target: Number(__ENV.VUS || 1000) },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    // Chỉ tính request của người dùng (phần chuẩn bị có lần thử đăng nhập 401 là bình thường).
    'http_req_failed{kind:read}': ['rate<0.001'],
    'http_req_failed{kind:write}': ['rate<0.001'],
    'http_req_duration{kind:read}': ['p(95)<500'],
    'http_req_duration{kind:write}': ['p(95)<1000'],
  },
};

const json = (token) => ({
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
});

function req(method, path, token, body, tags) {
  const r = http.request(method, BASE + path, body === undefined ? null : JSON.stringify(body), {
    ...json(token),
    tags: { name: tags?.name || path.split('?')[0].replace(/\/\d+/g, '/{id}'), kind: tags?.kind || 'setup' },
  });
  return r;
}

function must(r, what) {
  if (r.status < 200 || r.status >= 300) fail(`${what}: ${r.status} ${r.body}`);
  return r.json();
}

function login(username, password, next) {
  let r = req('POST', '/auth/login', null, { username, password });
  if (r.status !== 200) return null;
  let b = r.json();
  if (b.user.must_change_password) {
    // Đổi mật khẩu trả về phiên mới, không cần đăng nhập lại.
    b = must(req('POST', '/auth/change-password', b.access_token, { current_password: password, new_password: next }), `đổi MK ${username}`);
  }
  return b.access_token;
}

export function setup() {
  const admin = login('admin', ADMIN_PW_NEW, ADMIN_PW_NEW) || login('admin', ADMIN_PW, ADMIN_PW_NEW);
  if (!admin) fail('không đăng nhập được admin');

  // k6 gửi mọi request từ một IP: bỏ giới hạn theo IP cho mạng tạm (giới hạn theo người dùng vẫn áp).
  req('POST', '/monitor/ip-rules', admin, { cidr: '172.29.0.0/16', rule_type: 'WHITELIST', note: 'load test' });

  const tag = Date.now().toString(36).toUpperCase();
  const lookups = must(req('GET', '/lookups', admin), 'lookups');
  const reasonIn = lookups.STOCK_IN_REASON[0].id;
  const units = must(req('GET', '/catalogs/units?page_size=50', admin), 'ĐVT').items;
  const unitId = units[0].id;
  const wh = must(req('POST', '/catalogs/warehouses', admin, { code: `K${tag}`, name: `Kho load test ${tag}`, is_active: true }), 'kho').id;
  const channel = must(req('POST', '/catalogs/sales-channels', admin, { code: `C${tag}`, name: `Kênh load test ${tag}`, is_active: true }), 'kênh').id;

  // 20 SKU, mỗi SKU nhập 1.000.000 cái để xác nhận đơn không hết hàng.
  const variants = [];
  for (let i = 0; i < 20; i++) {
    const p = must(req('POST', '/products', admin, {
      name: `SP load test ${tag} ${i}`, base_unit_id: unitId, tracking_type: 'NONE',
      variants: [{ sku: `LT${tag}${i}`, list_price: 150000 }],
    }), 'sản phẩm');
    variants.push(p.variants[0].id);
  }
  const doc = must(req('POST', '/stock-documents', admin, {
    kind: 'receipt', warehouse_id: wh, reason_id: reasonIn, note: 'Tồn load test',
    lines: variants.map((v) => ({ variant_id: v, unit_id: unitId, qty: 1000000, unit_price: 100000 })),
  }), 'phiếu nhập');
  must(req('POST', `/stock-documents/${doc.id}/post`, admin), 'ghi sổ phiếu nhập');

  const customers = [];
  for (let i = 0; i < 20; i++) {
    customers.push(must(req('POST', '/partners?kind=customer', admin, {
      name: `KH load test ${tag} ${i}`, is_customer: true, phone: `09${String(Date.now() % 1e4).padStart(4, '0')}${String(i).padStart(4, '0')}`,
    }), 'khách hàng').id);
  }

  const roles = must(req('GET', '/admin/roles', admin), 'vai trò');
  const roleIds = roles.filter((r) => r.code === 'DIRECTOR' || r.code === 'SALES_MGR').map((r) => r.id);
  const tokens = [];
  for (let i = 0; i < USERS; i++) {
    const username = `lt${tag.toLowerCase()}${i}`;
    must(req('POST', '/admin/users', admin, {
      username, full_name: `Load test ${i}`, password: USER_PW, role_ids: roleIds, warehouse_ids: [wh],
    }), 'người dùng');
    const t = login(username, USER_PW, USER_PW + 'x');
    if (!t) fail(`không đăng nhập được ${username}`);
    tokens.push(t);
  }
  const today = new Date().toISOString().slice(0, 10);
  return { tokens, wh, channel, unitId, variants, customers, tag, from: today.slice(0, 8) + '01', to: today };
}

const pick = (a) => a[Math.floor(Math.random() * a.length)];

function orderBody(d) {
  return {
    customer_id: pick(d.customers), channel_id: d.channel, warehouse_id: d.wh, collection_method: 'DIRECT',
    receiver_name: 'Khách load test', shipping_phone: '0900000000', shipping_address: '1 Đường Thử, Hà Nội',
    lines: [1, 2, 3].map(() => ({ variant_id: pick(d.variants), unit_id: d.unitId, qty: 1 + Math.floor(Math.random() * 3) })),
  };
}

// Tỉ lệ thao tác (cộng = 100): phần lớn là xem danh sách / báo cáo, khoảng 10% ghi.
const ACTIONS = [
  [25, 'read', 'danh sách đơn bán', (t) => req('GET', '/sales-orders?page=1&page_size=20', t, undefined, { kind: 'read' })],
  [10, 'read', 'chi tiết đơn bán', (t) => {
    const list = req('GET', '/sales-orders?page=1&page_size=5', t, undefined, { kind: 'read' });
    const id = list.status === 200 && list.json().items.length ? pick(list.json().items).id : null;
    return id ? req('GET', `/sales-orders/${id}`, t, undefined, { kind: 'read' }) : list;
  }],
  [12, 'read', 'tìm sản phẩm', (t) => req('GET', '/products?q=load&page=1&page_size=20', t, undefined, { kind: 'read' })],
  [12, 'read', 'tồn kho', (t) => req('GET', '/inventory/balances?page=1&page_size=50', t, undefined, { kind: 'read' })],
  [8, 'read', 'khách hàng', (t) => req('GET', '/partners?kind=customer&page=1&page_size=20', t, undefined, { kind: 'read' })],
  [8, 'read', 'ô chọn SKU', (t) => req('GET', '/options/variants?q=lt', t, undefined, { kind: 'read' })],
  [5, 'read', 'tổng quan', (t) => req('GET', `/reports/overview?from=${d.from}&to=${d.to}`, t, undefined, { kind: 'read' })],
  [5, 'read', 'thông báo', (t) => req('GET', '/notifications', t, undefined, { kind: 'read' })],
  [5, 'write', 'tạo đơn nháp', (t, d) => req('POST', '/sales-orders', t, orderBody(d), { kind: 'write' })],
  [5, 'write', 'tạo + xác nhận đơn (giữ hàng)', (t, d) => {
    const r = req('POST', '/sales-orders', t, orderBody(d), { kind: 'write' });
    if (r.status !== 200 && r.status !== 201) return r;
    return req('POST', `/sales-orders/${r.json().id}/confirm`, t, undefined, { kind: 'write', name: '/sales-orders/{id}/confirm' });
  }],
  [5, 'write', 'tạo khách hàng', (t, d) => req('POST', '/partners?kind=customer', t, {
    name: `KH mới ${d.tag} ${__VU}-${__ITER}`, is_customer: true, phone: `08${String(__VU * 10000 + __ITER).padStart(8, '0')}`,
  }, { kind: 'write' })],
];
const TOTAL = ACTIONS.reduce((s, a) => s + a[0], 0);

export default function (d) {
  const t = d.tokens[__VU % d.tokens.length];
  let x = Math.random() * TOTAL;
  const a = ACTIONS.find((a) => (x -= a[0]) < 0) || ACTIONS[0];
  const r = a[3](t, d);
  check(r, { [`${a[2]} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  if (r.status >= 300) console.warn(`${a[2]}: ${r.status} ${String(r.body).slice(0, 200)}`);
  sleep(5 + Math.random() * 15);
}
