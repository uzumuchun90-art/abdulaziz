/**
 * Oddiy JSON fayl bazasi (SQLite kerak emas)
 * Barcha ma'lumotlar data/data.json da saqlanadi
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "data.json");

const DEFAULT = {
  users: [],
  products: [],
  agentPrices: {},      // { agentId: { productId: price } }
  shops: [],
  production: [],
  issues: [],           // agentga berilgan tovarlar
  sales: [],
  payments: [],
  remits: [],           // agentdan admin ga naqd
  requests: [],         // do'konlardan kelgan buyurtmalar
  sessions: {},         // chatId -> userId  (login eslab qolish)
  kv: { fails: {} }
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  ensureDir();
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(DEFAULT, null, 2));
    return structuredClone(DEFAULT);
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const data = JSON.parse(raw);
    // yangi maydonlar qo'shilsa
    for (const k of Object.keys(DEFAULT)) {
      if (data[k] === undefined) data[k] = structuredClone(DEFAULT[k]);
    }
    return data;
  } catch (e) {
    console.error("DB o'qish xatosi:", e.message);
    return structuredClone(DEFAULT);
  }
}

let cache = null;
let dirty = false;

function get() {
  if (!cache) cache = load();
  return cache;
}

function save() {
  if (!dirty) return;
  ensureDir();
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, DATA_FILE);
  dirty = false;
}

// har 2 soniyada avtomatik saqlash
setInterval(save, 2000);
process.on("exit", save);
process.on("SIGINT", () => { save(); process.exit(0); });
process.on("SIGTERM", () => { save(); process.exit(0); });

function mark() { dirty = true; }

// ---- helpers ----
function id() {
  return Date.now().toString(36) + crypto.randomBytes(3).toString("hex");
}

async function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const h = (await scrypt(pw, salt, 64)).toString("hex");
  return salt + ":" + h;
}

async function checkPw(pw, stored) {
  const [salt, h] = String(stored || "").split(":");
  if (!salt || !h) return false;
  const t = await scrypt(pw, salt, 64);
  const b = Buffer.from(h, "hex");
  return b.length === t.length && crypto.timingSafeEqual(b, t);
}

function today() {
  // Toshkent UTC+5
  return new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
}

function ts() {
  return new Date(Date.now() + 5 * 3600e3).toISOString();
}

function money(n) {
  return Math.round(n || 0).toLocaleString("ru-RU") + " soʻm";
}

// ---- debt ----
function debtMap(shops, sales, payments) {
  const m = {};
  shops.forEach((s) => (m[s.id] = 0));
  sales.forEach((s) => { if (s.shopId in m) m[s.shopId] += s.total - s.paid; });
  payments.forEach((p) => { if (p.shopId in m) m[p.shopId] -= p.amount; });
  return m;
}

function agentStock(agentId, issues, sales) {
  const st = {};
  issues.filter((i) => i.agentId === agentId).forEach((i) => {
    i.items.forEach((x) => (st[x.pid] = (st[x.pid] || 0) + x.qty));
  });
  sales.filter((s) => s.agentId === agentId).forEach((s) => {
    s.items.forEach((x) => (st[x.pid] = (st[x.pid] || 0) - x.qty));
  });
  return st;
}

function factoryStock(production, issues, sales, adminIds) {
  const st = {};
  production.forEach((p) => p.items.forEach((x) => (st[x.pid] = (st[x.pid] || 0) + x.qty)));
  issues.forEach((i) => i.items.forEach((x) => (st[x.pid] = (st[x.pid] || 0) - x.qty)));
  sales.filter((s) => adminIds.includes(s.agentId)).forEach((s) => {
    s.items.forEach((x) => (st[x.pid] = (st[x.pid] || 0) - x.qty));
  });
  return st;
}

/** Agent uchun mahsulot narxi (maxsus yoki asosiy) */
function getPrice(agentId, productId, products, agentPrices) {
  const ap = agentPrices[agentId];
  if (ap && ap[productId] != null) return +ap[productId];
  const p = products.find((x) => x.id === productId);
  return p ? +p.price : 0;
}

module.exports = {
  get, mark, save, id, hashPw, checkPw, today, ts, money,
  debtMap, agentStock, factoryStock, getPrice
};
