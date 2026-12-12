/**
 * Shirinliklar zavodi — To'liq Telegram bot
 * Admin + Agent, bir marta login, tugmalar, agentga maxsus narxlar
 *
 * Ishga tushirish:
 *   1. .env faylida BOT_TOKEN=... yozing
 *   2. node bot.js
 */
try { require("dotenv").config({ path: require("path").join(__dirname, ".env") }); } catch (_) { /* dotenv ixtiyoriy */ }
const fs = require("fs");
const path = require("path");
// .env ni oddiy o'qish (dotenv bo'lmasa)
(function loadEnv() {
  try {
    const envPath = path.join(__dirname, ".env");
    if (!fs.existsSync(envPath)) return;
    fs.readFileSync(envPath, "utf8").split("\n").forEach((line) => {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    });
  } catch (_) {}
})();
const db = require("./db");
const crypto = require("crypto");

const TOKEN = process.env.BOT_TOKEN;
if (!TOKEN) {
  console.error("❌ BOT_TOKEN topilmadi. .env faylida BOT_TOKEN=... yozing");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${TOKEN}`;

// ---------------- Telegram API ----------------
async function tg(method, body = {}) {
  const r = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!j.ok) console.error("TG xato:", method, j.description);
  return j;
}

async function send(chatId, text, extra = {}) {
  return tg("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...extra,
  });
}

async function edit(chatId, msgId, text, extra = {}) {
  return tg("editMessageText", {
    chat_id: chatId,
    message_id: msgId,
    text,
    parse_mode: "HTML",
    ...extra,
  });
}

async function answerCb(id, text = "") {
  return tg("answerCallbackQuery", { callback_query_id: id, text });
}

// ---------------- Keyboards ----------------
function kb(rows) {
  return { reply_markup: { inline_keyboard: rows } };
}

function btn(text, data) {
  return { text, callback_data: data };
}

function mainMenu(user) {
  if (user.role === "admin") {
    return kb([
      [btn("📦 Mahsulotlar", "a:products"), btn("👥 Agentlar", "a:agents")],
      [btn("🏭 Ombor", "a:warehouse"), btn("📤 Tovar berish", "a:issue")],
      [btn("💰 Hisobotlar", "a:reports"), btn("🏪 Doʻkonlar", "a:shops")],
      [btn("💵 Qarzdorlar", "a:debts"), btn("📥 Naqd qabul", "a:remits")],
      [btn("⚙️ Sozlamalar", "a:settings"), btn("🚪 Chiqish", "logout")],
    ]);
  }
  // Agent
  return kb([
    [btn("🏪 Doʻkonlarim", "g:shops"), btn("📦 Mening omborim", "g:stock")],
    [btn("🛒 Sotish", "g:sale"), btn("💵 Toʻlov olish", "g:pay")],
    [btn("📊 Mening hisobim", "g:account"), btn("💰 Naqd topshirish", "g:remit")],
    [btn("📝 Buyurtmalar", "g:requests"), btn("🚪 Chiqish", "logout")],
  ]);
}

// ---------------- Sessions & state ----------------
// chatId -> { step, data }
const waiting = {};

function getUser(chatId) {
  const data = db.get();
  const uid = data.sessions[String(chatId)];
  if (!uid) return null;
  return data.users.find((u) => u.id === uid) || null;
}

function setSession(chatId, userId) {
  const data = db.get();
  data.sessions[String(chatId)] = userId;
  db.mark();
}

function clearSession(chatId) {
  const data = db.get();
  delete data.sessions[String(chatId)];
  delete waiting[chatId];
  db.mark();
}

// ---------------- First admin setup ----------------
async function ensureAdmin() {
  const data = db.get();
  if (data.users.length === 0) {
    const hash = await db.hashPw("admin");
    data.users.push({
      id: "u" + db.id(),
      username: "admin",
      hash,
      role: "admin",
      name: "Admin",
      phone: "",
    });
    db.mark();
    console.log("✅ Standart admin yaratildi: login=admin  parol=admin");
  }
}

// ---------------- Login flow ----------------
async function startLogin(chatId) {
  waiting[chatId] = { step: "login_user" };
  await send(chatId, "🔐 <b>Kirish</b>\n\nLoginni yozing:", {
    reply_markup: { force_reply: true },
  });
}

async function handleLogin(chatId, text) {
  const w = waiting[chatId];
  if (!w) return;

  if (w.step === "login_user") {
    w.username = text.trim().toLowerCase();
    w.step = "login_pass";
    await send(chatId, "Parolni yozing:", { reply_markup: { force_reply: true } });
    return;
  }

  if (w.step === "login_pass") {
    const data = db.get();
    const user = data.users.find((u) => u.username === w.username);
    const ok = user && (await db.checkPw(text, user.hash));
    delete waiting[chatId];

    if (!ok) {
      await send(chatId, "❌ Login yoki parol notoʻgʻri.\nQayta urinish uchun /start bosing.");
      return;
    }

    setSession(chatId, user.id);
    const role = user.role === "admin" ? "👑 Admin" : "🚚 Agent";
    await send(
      chatId,
      `✅ Xush kelibsiz, <b>${user.name || user.username}</b>!\nRol: ${role}\n\nAsosiy menyu:`,
      mainMenu(user)
    );
  }
}

// ---------------- ADMIN handlers ----------------
async function adminProducts(chatId, msgId) {
  const data = db.get();
  let t = "📦 <b>Mahsulotlar</b>\n\n";
  if (!data.products.length) t += "Hali mahsulot yoʻq.\n";
  else {
    data.products.forEach((p, i) => {
      t += `${i + 1}. <b>${p.name}</b> — ${db.money(p.price)} / ${p.unit}\n`;
    });
  }
  const rows = [
    [btn("➕ Yangi mahsulot", "a:prod_add")],
    [btn("✏️ Narxni oʻzgartirish", "a:prod_edit")],
    [btn("🔙 Orqaga", "menu")],
  ];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminAgents(chatId, msgId) {
  const data = db.get();
  const agents = data.users.filter((u) => u.role === "agent");
  let t = "👥 <b>Agentlar</b>\n\n";
  if (!agents.length) t += "Hali agent yoʻq.\n";
  else {
    agents.forEach((a, i) => {
      t += `${i + 1}. <b>${a.name || a.username}</b> (@${a.username})\n`;
    });
  }
  const rows = [
    [btn("➕ Yangi agent", "a:agent_add")],
    [btn("💵 Agent narxlari", "a:agent_prices")],
    [btn("🔙 Orqaga", "menu")],
  ];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminWarehouse(chatId, msgId) {
  const data = db.get();
  const adminIds = data.users.filter((u) => u.role === "admin").map((u) => u.id);
  const stock = db.factoryStock(data.production, data.issues, data.sales, adminIds);
  let t = "🏭 <b>Zavod ombori</b>\n\n";
  if (!data.products.length) t += "Mahsulot yoʻq.\n";
  else {
    data.products.forEach((p) => {
      const q = stock[p.id] || 0;
      t += `• <b>${p.name}</b>: ${q} ${p.unit}\n`;
    });
  }
  const rows = [
    [btn("➕ Ishlab chiqarish qoʻshish", "a:prod_add_qty")],
    [btn("🔙 Orqaga", "menu")],
  ];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminIssueStart(chatId, msgId) {
  const data = db.get();
  const agents = data.users.filter((u) => u.role === "agent");
  if (!agents.length) {
    await answerCb("", "Avval agent qoʻshing");
    return send(chatId, "Avval agent qoʻshing.", mainMenu(getUser(chatId)));
  }
  const rows = agents.map((a) => [btn(a.name || a.username, `a:issue_to:${a.id}`)]);
  rows.push([btn("🔙 Orqaga", "menu")]);
  const t = "📤 <b>Qaysi agentga tovar berasiz?</b>";
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminReports(chatId, msgId) {
  const data = db.get();
  const today = db.today();
  const daySales = data.sales.filter((s) => s.date === today);
  const dayPays = data.payments.filter((p) => p.date === today);
  const turn = daySales.reduce((s, x) => s + x.total, 0);
  const paid = daySales.reduce((s, x) => s + x.paid, 0) + dayPays.reduce((s, x) => s + x.amount, 0);
  const dm = db.debtMap(data.shops, data.sales, data.payments);
  const totalDebt = Object.values(dm).reduce((a, b) => a + (b > 0 ? b : 0), 0);

  let t = `💰 <b>Hisobot — ${today}</b>\n\n`;
  t += `📊 Kunlik aylanma: <b>${db.money(turn)}</b>\n`;
  t += `💵 Kunlik tushum: <b>${db.money(paid)}</b>\n`;
  t += `⚠️ Umumiy qarz: <b>${db.money(totalDebt)}</b>\n`;
  t += `🏪 Doʻkonlar: ${data.shops.length}\n`;
  t += `👥 Agentlar: ${data.users.filter((u) => u.role === "agent").length}\n`;

  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminDebts(chatId, msgId) {
  const data = db.get();
  const dm = db.debtMap(data.shops, data.sales, data.payments);
  const list = data.shops
    .map((s) => ({ ...s, debt: dm[s.id] || 0 }))
    .filter((s) => s.debt > 0)
    .sort((a, b) => b.debt - a.debt);

  let t = "💵 <b>Qarzdor doʻkonlar</b>\n\n";
  if (!list.length) t += "Qarzdor yoʻq ✅\n";
  else {
    list.slice(0, 30).forEach((s, i) => {
      t += `${i + 1}. <b>${s.name}</b> — ${db.money(s.debt)}\n`;
    });
  }
  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminShops(chatId, msgId) {
  const data = db.get();
  let t = "🏪 <b>Barcha doʻkonlar</b>\n\n";
  if (!data.shops.length) t += "Doʻkon yoʻq.\n";
  else {
    data.shops.slice(0, 40).forEach((s, i) => {
      const agent = data.users.find((u) => u.id === s.agentId);
      t += `${i + 1}. <b>${s.name}</b> (${agent ? agent.name || agent.username : "?"})\n`;
    });
  }
  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminRemits(chatId, msgId) {
  const data = db.get();
  const list = data.remits.slice(0, 20);
  let t = "📥 <b>Soʻnggi naqd topshirishlar</b>\n\n";
  if (!list.length) t += "Hali yoʻq.\n";
  else {
    list.forEach((r, i) => {
      const a = data.users.find((u) => u.id === r.agentId);
      t += `${i + 1}. ${a ? a.name : "?"} — ${db.money(r.amount)} (${r.date})\n`;
    });
  }
  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function adminSettings(chatId, msgId) {
  const t =
    "⚙️ <b>Sozlamalar</b>\n\n" +
    "• Parolni oʻzgartirish\n" +
    "• Bot ishlayapti\n\n" +
    "Standart login: <code>admin</code> / <code>admin</code>\n" +
    "Birinchi ish: parolni almashtiring!";
  const rows = [
    [btn("🔑 Parolni almashtirish", "a:change_pw")],
    [btn("🔙 Orqaga", "menu")],
  ];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

// ---------------- AGENT handlers ----------------
async function agentStock(chatId, msgId, user) {
  const data = db.get();
  const stock = db.agentStock(user.id, data.issues, data.sales);
  let t = "📦 <b>Mening omborim</b>\n\n";
  let empty = true;
  data.products.forEach((p) => {
    const q = stock[p.id] || 0;
    if (q > 0) {
      empty = false;
      const price = db.getPrice(user.id, p.id, data.products, data.agentPrices);
      t += `• <b>${p.name}</b>: ${q} ${p.unit} (narx: ${db.money(price)})\n`;
    }
  });
  if (empty) t += "Ombor boʻsh.\n";
  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function agentShops(chatId, msgId, user) {
  const data = db.get();
  const shops = data.shops.filter((s) => s.agentId === user.id);
  const dm = db.debtMap(shops, data.sales, data.payments);
  let t = "🏪 <b>Doʻkonlarim</b>\n\n";
  if (!shops.length) t += "Hali doʻkon yoʻq.\n";
  else {
    shops.forEach((s, i) => {
      const d = dm[s.id] || 0;
      t += `${i + 1}. <b>${s.name}</b>${d > 0 ? ` — qarz: ${db.money(d)}` : ""}\n`;
    });
  }
  const rows = [
    [btn("➕ Yangi doʻkon", "g:shop_add")],
    [btn("🔙 Orqaga", "menu")],
  ];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function agentAccount(chatId, msgId, user) {
  const data = db.get();
  const mySales = data.sales.filter((s) => s.agentId === user.id);
  const myPays = data.payments.filter((p) => p.agentId === user.id);
  const myRemits = data.remits.filter((r) => r.agentId === user.id);
  const cash =
    mySales.reduce((s, x) => s + x.paid, 0) +
    myPays.reduce((s, x) => s + x.amount, 0) -
    myRemits.reduce((s, x) => s + x.amount, 0);
  const turn = mySales.reduce((s, x) => s + x.total, 0);

  let t = "📊 <b>Mening hisobim</b>\n\n";
  t += `💵 Qoʻlimdagi naqd: <b>${db.money(cash)}</b>\n`;
  t += `📈 Jami aylanma: ${db.money(turn)}\n`;
  t += `🏪 Doʻkonlar: ${data.shops.filter((s) => s.agentId === user.id).length}\n`;

  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function agentSaleStart(chatId, msgId, user) {
  const data = db.get();
  const shops = data.shops.filter((s) => s.agentId === user.id);
  if (!shops.length) {
    return send(chatId, "Avval doʻkon qoʻshing.", mainMenu(user));
  }
  const rows = shops.map((s) => [btn(s.name, `g:sale_shop:${s.id}`)]);
  rows.push([btn("🔙 Orqaga", "menu")]);
  const t = "🛒 <b>Qaysi doʻkonga sotayapsiz?</b>";
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function agentPayStart(chatId, msgId, user) {
  const data = db.get();
  const shops = data.shops.filter((s) => s.agentId === user.id);
  const dm = db.debtMap(shops, data.sales, data.payments);
  const debtors = shops.filter((s) => (dm[s.id] || 0) > 0);
  if (!debtors.length) {
    return send(chatId, "Qarzdor doʻkon yoʻq ✅", mainMenu(user));
  }
  const rows = debtors.map((s) => [
    btn(`${s.name} (${db.money(dm[s.id])})`, `g:pay_shop:${s.id}`),
  ]);
  rows.push([btn("🔙 Orqaga", "menu")]);
  const t = "💵 <b>Qaysi doʻkondan toʻlov olasiz?</b>";
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

async function agentRemitStart(chatId, user) {
  waiting[chatId] = { step: "remit_amount", userId: user.id };
  await send(chatId, "💰 Topshirmoqchi boʻlgan summani yozing (soʻm):", {
    reply_markup: { force_reply: true },
  });
}

async function agentRequests(chatId, msgId, user) {
  const data = db.get();
  const myShops = data.shops.filter((s) => s.agentId === user.id);
  const ids = new Set(myShops.map((s) => s.id));
  const reqs = data.requests.filter((r) => ids.has(r.shopId) && !r.done).slice(0, 15);
  let t = "📝 <b>Yangi buyurtmalar</b>\n\n";
  if (!reqs.length) t += "Yangi buyurtma yoʻq.\n";
  else {
    reqs.forEach((r, i) => {
      const shop = myShops.find((s) => s.id === r.shopId);
      t += `${i + 1}. <b>${shop ? shop.name : "?"}</b> (${r.date}):\n${r.text}\n\n`;
    });
  }
  const rows = [[btn("🔙 Orqaga", "menu")]];
  if (msgId) await edit(chatId, msgId, t, kb(rows));
  else await send(chatId, t, kb(rows));
}

// ---------------- Callback router ----------------
async function onCallback(cq) {
  const chatId = cq.message.chat.id;
  const msgId = cq.message.message_id;
  const data = cq.data;
  const user = getUser(chatId);

  await answerCb(cq.id);

  if (data === "logout") {
    clearSession(chatId);
    await send(chatId, "Chiqdingiz. Qayta kirish uchun /start bosing.");
    return;
  }

  if (!user) {
    await send(chatId, "Avval /start orqali kiring.");
    return;
  }

  if (data === "menu") {
    const role = user.role === "admin" ? "👑 Admin" : "🚚 Agent";
    await edit(chatId, msgId, `Asosiy menyu\n${role}: <b>${user.name || user.username}</b>`, mainMenu(user));
    return;
  }

  // ---- ADMIN ----
  if (user.role === "admin") {
    if (data === "a:products") return adminProducts(chatId, msgId);
    if (data === "a:agents") return adminAgents(chatId, msgId);
    if (data === "a:warehouse") return adminWarehouse(chatId, msgId);
    if (data === "a:issue") return adminIssueStart(chatId, msgId);
    if (data === "a:reports") return adminReports(chatId, msgId);
    if (data === "a:debts") return adminDebts(chatId, msgId);
    if (data === "a:shops") return adminShops(chatId, msgId);
    if (data === "a:remits") return adminRemits(chatId, msgId);
    if (data === "a:settings") return adminSettings(chatId, msgId);

    if (data === "a:prod_add") {
      waiting[chatId] = { step: "prod_name" };
      await send(chatId, "Yangi mahsulot nomini yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    if (data === "a:prod_edit") {
      const d = db.get();
      if (!d.products.length) return send(chatId, "Mahsulot yoʻq.");
      const rows = d.products.map((p) => [btn(`${p.name} (${db.money(p.price)})`, `a:pedit:${p.id}`)]);
      rows.push([btn("🔙 Orqaga", "a:products")]);
      await edit(chatId, msgId, "Qaysi mahsulot narxini oʻzgartirasiz?", kb(rows));
      return;
    }
    if (data.startsWith("a:pedit:")) {
      const pid = data.split(":")[2];
      waiting[chatId] = { step: "prod_price", pid };
      await send(chatId, "Yangi narxni yozing (soʻm):", { reply_markup: { force_reply: true } });
      return;
    }
    if (data === "a:agent_add") {
      waiting[chatId] = { step: "agent_name" };
      await send(chatId, "Agent ismini yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    if (data === "a:agent_prices") {
      const d = db.get();
      const agents = d.users.filter((u) => u.role === "agent");
      if (!agents.length) return send(chatId, "Agent yoʻq.");
      const rows = agents.map((a) => [btn(a.name || a.username, `a:aprices:${a.id}`)]);
      rows.push([btn("🔙 Orqaga", "a:agents")]);
      await edit(chatId, msgId, "Qaysi agent uchun maxsus narxlar?", kb(rows));
      return;
    }
    if (data.startsWith("a:aprices:")) {
      const aid = data.split(":")[2];
      const d = db.get();
      if (!d.products.length) return send(chatId, "Avval mahsulot qoʻshing.");
      const rows = d.products.map((p) => {
        const price = db.getPrice(aid, p.id, d.products, d.agentPrices);
        return [btn(`${p.name} — ${db.money(price)}`, `a:aprice:${aid}:${p.id}`)];
      });
      rows.push([btn("🔙 Orqaga", "a:agent_prices")]);
      await edit(chatId, msgId, "Qaysi mahsulot narxini oʻzgartirasiz?", kb(rows));
      return;
    }
    if (data.startsWith("a:aprice:")) {
      const [, , aid, pid] = data.split(":");
      waiting[chatId] = { step: "agent_price", aid, pid };
      await send(chatId, "Bu agent uchun yangi narxni yozing (soʻm):", {
        reply_markup: { force_reply: true },
      });
      return;
    }
    if (data === "a:prod_add_qty") {
      const d = db.get();
      if (!d.products.length) return send(chatId, "Avval mahsulot qoʻshing.");
      const rows = d.products.map((p) => [btn(p.name, `a:pqty:${p.id}`)]);
      rows.push([btn("🔙 Orqaga", "a:warehouse")]);
      await edit(chatId, msgId, "Qaysi mahsulotdan ishlab chiqarish qoʻshasiz?", kb(rows));
      return;
    }
    if (data.startsWith("a:pqty:")) {
      const pid = data.split(":")[2];
      waiting[chatId] = { step: "prod_qty", pid };
      await send(chatId, "Miqdorni yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    if (data.startsWith("a:issue_to:")) {
      const aid = data.split(":")[2];
      const d = db.get();
      const adminIds = d.users.filter((u) => u.role === "admin").map((u) => u.id);
      const stock = db.factoryStock(d.production, d.issues, d.sales, adminIds);
      const available = d.products.filter((p) => (stock[p.id] || 0) > 0);
      if (!available.length) return send(chatId, "Omborda tovar yoʻq.");
      waiting[chatId] = { step: "issue_items", aid, items: [] };
      const rows = available.map((p) => {
        const price = db.getPrice(aid, p.id, d.products, d.agentPrices);
        return [btn(`${p.name} (${stock[p.id]} ${p.unit}) — ${db.money(price)}`, `a:issue_item:${p.id}`)];
      });
      rows.push([btn("✅ Berishni yakunlash", "a:issue_done")], [btn("🔙 Bekor", "menu")]);
      await edit(chatId, msgId, "Mahsulotlarni tanlang (birma-bir), keyin Yakunlash:", kb(rows));
      return;
    }
    if (data.startsWith("a:issue_item:")) {
      const pid = data.split(":")[2];
      const w = waiting[chatId];
      if (!w || w.step !== "issue_items") return;
      w.pid = pid;
      w.step = "issue_qty";
      await send(chatId, "Nechta berasiz?", { reply_markup: { force_reply: true } });
      return;
    }
    if (data === "a:issue_done") {
      const w = waiting[chatId];
      if (!w || !w.items || !w.items.length) {
        await send(chatId, "Hech narsa tanlanmadi.", mainMenu(user));
        delete waiting[chatId];
        return;
      }
      const d = db.get();
      const items = w.items.map((it) => {
        const p = d.products.find((x) => x.id === it.pid);
        const price = db.getPrice(w.aid, it.pid, d.products, d.agentPrices);
        return { pid: it.pid, name: p ? p.name : "?", qty: it.qty, price, unit: p ? p.unit : "" };
      });
      d.issues.unshift({
        id: db.id(),
        agentId: w.aid,
        date: db.today(),
        ts: db.ts(),
        items,
      });
      db.mark();
      delete waiting[chatId];
      const total = items.reduce((s, x) => s + x.qty * x.price, 0);
      const agent = d.users.find((u) => u.id === w.aid);
      await send(
        chatId,
        `✅ Tovar berildi!\nAgent: <b>${agent ? agent.name : "?"}</b>\n` +
          items.map((i) => `• ${i.name} × ${i.qty} = ${db.money(i.qty * i.price)}`).join("\n") +
          `\n\nJami: <b>${db.money(total)}</b>`,
        mainMenu(user)
      );
      return;
    }
    if (data === "a:change_pw") {
      waiting[chatId] = { step: "new_pw" };
      await send(chatId, "Yangi parolni yozing (kamida 6 belgi):", {
        reply_markup: { force_reply: true },
      });
      return;
    }
  }

  // ---- AGENT ----
  if (user.role === "agent") {
    if (data === "g:stock") return agentStock(chatId, msgId, user);
    if (data === "g:shops") return agentShops(chatId, msgId, user);
    if (data === "g:account") return agentAccount(chatId, msgId, user);
    if (data === "g:sale") return agentSaleStart(chatId, msgId, user);
    if (data === "g:pay") return agentPayStart(chatId, msgId, user);
    if (data === "g:remit") return agentRemitStart(chatId, user);
    if (data === "g:requests") return agentRequests(chatId, msgId, user);

    if (data === "g:shop_add") {
      waiting[chatId] = { step: "shop_name", userId: user.id };
      await send(chatId, "Doʻkon nomini yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    if (data.startsWith("g:sale_shop:")) {
      const shopId = data.split(":")[2];
      const d = db.get();
      const stock = db.agentStock(user.id, d.issues, d.sales);
      const available = d.products.filter((p) => (stock[p.id] || 0) > 0);
      if (!available.length) return send(chatId, "Omborda tovar yoʻq. Admin berishi kerak.");
      waiting[chatId] = { step: "sale_items", shopId, items: [], userId: user.id };
      const rows = available.map((p) => {
        const price = db.getPrice(user.id, p.id, d.products, d.agentPrices);
        return [btn(`${p.name} (${stock[p.id]}) — ${db.money(price)}`, `g:sale_item:${p.id}`)];
      });
      rows.push([btn("✅ Sotishni yakunlash", "g:sale_done")], [btn("🔙 Bekor", "menu")]);
      await edit(chatId, msgId, "Mahsulotlarni tanlang, keyin Yakunlash:", kb(rows));
      return;
    }
    if (data.startsWith("g:sale_item:")) {
      const pid = data.split(":")[2];
      const w = waiting[chatId];
      if (!w || w.step !== "sale_items") return;
      w.pid = pid;
      w.step = "sale_qty";
      await send(chatId, "Nechta sotayapsiz?", { reply_markup: { force_reply: true } });
      return;
    }
    if (data === "g:sale_done") {
      const w = waiting[chatId];
      if (!w || !w.items || !w.items.length) {
        await send(chatId, "Hech narsa tanlanmadi.", mainMenu(user));
        delete waiting[chatId];
        return;
      }
      // qancha toʻlanganini soʻrash
      w.step = "sale_paid";
      const d = db.get();
      const total = w.items.reduce((s, it) => {
        const price = db.getPrice(user.id, it.pid, d.products, d.agentPrices);
        return s + it.qty * price;
      }, 0);
      w.total = total;
      await send(
        chatId,
        `Jami: <b>${db.money(total)}</b>\n\nDoʻkon hozir qancha toʻladi? (0 dan ${total} gacha):`,
        { reply_markup: { force_reply: true } }
      );
      return;
    }
    if (data.startsWith("g:pay_shop:")) {
      const shopId = data.split(":")[2];
      waiting[chatId] = { step: "pay_amount", shopId, userId: user.id };
      await send(chatId, "Qabul qilingan summani yozing (soʻm):", {
        reply_markup: { force_reply: true },
      });
      return;
    }
  }
}

// ---------------- Text / waiting steps ----------------
async function onText(msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  if (!text) return;

  // /start
  if (text.startsWith("/start")) {
    const parts = text.split(/\s+/);
    const code = parts[1]; // do'kon ulash kodi

    // Do'kon egasi ulanishi
    if (code) {
      const data = db.get();
      const shop = data.shops.find((s) => s.code === code);
      if (shop) {
        shop.chatId = String(chatId);
        db.mark();
        await send(
          chatId,
          `✅ <b>${shop.name}</b> doʻkoni ulandi!\n\nHar kuni sizdan buyurtma soʻraymiz. Qarz boʻlsa eslatamiz.\n\n/qarz — qarzingizni koʻrish`
        );
        return;
      }
    }

    const user = getUser(chatId);
    if (user) {
      const role = user.role === "admin" ? "👑 Admin" : "🚚 Agent";
      await send(chatId, `Yana salom, <b>${user.name || user.username}</b>!\n${role}`, mainMenu(user));
    } else {
      await startLogin(chatId);
    }
    return;
  }

  if (text === "/qarz") {
    const data = db.get();
    const shop = data.shops.find((s) => s.chatId === String(chatId));
    if (!shop) {
      await send(chatId, "Siz doʻkon sifatida ulanmagansiz.");
      return;
    }
    const dm = db.debtMap([shop], data.sales, data.payments);
    const d = dm[shop.id] || 0;
    await send(chatId, d > 0 ? `Sizning qarzingiz: <b>${db.money(d)}</b>` : "Sizda qarz yoʻq ✅");
    return;
  }

  if (text === "/logout" || text === "/chiqish") {
    clearSession(chatId);
    await send(chatId, "Chiqdingiz. Qayta /start bosing.");
    return;
  }

  // Do'kon buyurtmasi (ulangan do'kon yozsa)
  const data0 = db.get();
  const shopMsg = data0.shops.find((s) => s.chatId === String(chatId));
  if (shopMsg && !waiting[chatId] && !getUser(chatId)) {
    data0.requests.unshift({
      id: db.id(),
      shopId: shopMsg.id,
      date: db.today(),
      ts: db.ts(),
      text: text.slice(0, 1000),
      done: 0,
    });
    db.mark();
    await send(chatId, "✅ Buyurtmangiz qabul qilindi. Agent tez orada yetkazadi.");
    return;
  }

  // Waiting steps
  const w = waiting[chatId];
  if (!w) {
    // agar login qilgan bo'lsa va oddiy matn yozsa — menyuni qaytar
    const user = getUser(chatId);
    if (user) await send(chatId, "Tugmalardan foydalaning:", mainMenu(user));
    return;
  }

  // ---- Login ----
  if (w.step === "login_user" || w.step === "login_pass") {
    return handleLogin(chatId, text);
  }

  const user = getUser(chatId);
  if (!user) {
    delete waiting[chatId];
    return startLogin(chatId);
  }

  // ---- Admin: yangi mahsulot ----
  if (w.step === "prod_name") {
    w.name = text;
    w.step = "prod_price_new";
    await send(chatId, "Asosiy narxini yozing (soʻm):", { reply_markup: { force_reply: true } });
    return;
  }
  if (w.step === "prod_price_new") {
    const price = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    w.price = price;
    w.step = "prod_unit";
    await send(chatId, "Birligi? (masalan: dona, kg, quti)", { reply_markup: { force_reply: true } });
    return;
  }
  if (w.step === "prod_unit") {
    const d = db.get();
    d.products.push({
      id: db.id(),
      name: w.name,
      price: w.price,
      unit: text.trim() || "dona",
    });
    db.mark();
    delete waiting[chatId];
    await send(chatId, `✅ Mahsulot qoʻshildi: <b>${w.name}</b> — ${db.money(w.price)}`, mainMenu(user));
    return;
  }
  if (w.step === "prod_price") {
    const price = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    const d = db.get();
    const p = d.products.find((x) => x.id === w.pid);
    if (p) {
      p.price = price;
      db.mark();
      await send(chatId, `✅ ${p.name} narxi: ${db.money(price)}`, mainMenu(user));
    }
    delete waiting[chatId];
    return;
  }

  // ---- Admin: agent yaratish ----
  if (w.step === "agent_name") {
    w.name = text;
    w.step = "agent_user";
    await send(chatId, "Agent uchun login (lotin harflar, 3+):", { reply_markup: { force_reply: true } });
    return;
  }
  if (w.step === "agent_user") {
    const uname = text.trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,30}$/.test(uname)) {
      await send(chatId, "Login notoʻgʻri. Qayta yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    if (d.users.some((u) => u.username === uname)) {
      await send(chatId, "Bu login band. Boshqa yozing:", { reply_markup: { force_reply: true } });
      return;
    }
    w.username = uname;
    w.step = "agent_pass";
    await send(chatId, "Parol (kamida 6 belgi):", { reply_markup: { force_reply: true } });
    return;
  }
  if (w.step === "agent_pass") {
    if (text.length < 6) {
      await send(chatId, "Parol kamida 6 belgi boʻlsin:", { reply_markup: { force_reply: true } });
      return;
    }
    const hash = await db.hashPw(text);
    const d = db.get();
    d.users.push({
      id: "u" + db.id(),
      username: w.username,
      hash,
      role: "agent",
      name: w.name,
      phone: "",
    });
    db.mark();
    delete waiting[chatId];
    await send(
      chatId,
      `✅ Agent yaratildi!\nIsm: <b>${w.name}</b>\nLogin: <code>${w.username}</code>\nParol: <code>${text}</code>\n\nAgentga shu login/parolni bering.`,
      mainMenu(user)
    );
    return;
  }

  // ---- Admin: agent maxsus narx ----
  if (w.step === "agent_price") {
    const price = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    const d = db.get();
    if (!d.agentPrices[w.aid]) d.agentPrices[w.aid] = {};
    d.agentPrices[w.aid][w.pid] = price;
    db.mark();
    const p = d.products.find((x) => x.id === w.pid);
    const a = d.users.find((u) => u.id === w.aid);
    delete waiting[chatId];
    await send(
      chatId,
      `✅ <b>${a ? a.name : "?"}</b> uchun <b>${p ? p.name : "?"}</b> narxi: ${db.money(price)}`,
      mainMenu(user)
    );
    return;
  }

  // ---- Admin: ishlab chiqarish ----
  if (w.step === "prod_qty") {
    const qty = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    if (!qty) {
      await send(chatId, "Miqdor 0 dan katta boʻlsin:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    const p = d.products.find((x) => x.id === w.pid);
    d.production.unshift({
      id: db.id(),
      date: db.today(),
      ts: db.ts(),
      items: [{ pid: w.pid, name: p ? p.name : "?", qty, unit: p ? p.unit : "" }],
    });
    db.mark();
    delete waiting[chatId];
    await send(chatId, `✅ +${qty} ${p ? p.unit : ""} <b>${p ? p.name : "?"}</b> omborga qoʻshildi.`, mainMenu(user));
    return;
  }

  // ---- Admin: issue qty ----
  if (w.step === "issue_qty") {
    const qty = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    if (!qty) {
      await send(chatId, "Miqdor 0 dan katta:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    const adminIds = d.users.filter((u) => u.role === "admin").map((u) => u.id);
    const stock = db.factoryStock(d.production, d.issues, d.sales, adminIds);
    const avail = stock[w.pid] || 0;
    if (qty > avail) {
      await send(chatId, `Omborda faqat ${avail} bor. Qayta yozing:`, {
        reply_markup: { force_reply: true },
      });
      return;
    }
    w.items.push({ pid: w.pid, qty });
    w.step = "issue_items";
    const p = d.products.find((x) => x.id === w.pid);
    await send(
      chatId,
      `➕ ${p ? p.name : "?"} × ${qty} qoʻshildi.\nYana tanlang yoki Yakunlash bosing.`,
      kb([
        ...d.products
          .filter((x) => (stock[x.id] || 0) > 0)
          .map((x) => [btn(`${x.name} (${stock[x.id]})`, `a:issue_item:${x.id}`)]),
        [btn("✅ Berishni yakunlash", "a:issue_done")],
        [btn("🔙 Bekor", "menu")],
      ])
    );
    return;
  }

  // ---- Admin: parol ----
  if (w.step === "new_pw") {
    if (text.length < 6) {
      await send(chatId, "Kamida 6 belgi:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    const u = d.users.find((x) => x.id === user.id);
    if (u) {
      u.hash = await db.hashPw(text);
      db.mark();
    }
    delete waiting[chatId];
    await send(chatId, "✅ Parol oʻzgartirildi.", mainMenu(user));
    return;
  }

  // ---- Agent: do'kon qo'shish ----
  if (w.step === "shop_name") {
    w.name = text;
    w.step = "shop_phone";
    await send(chatId, "Telefon raqami (ixtiyoriy, yoki - ):", { reply_markup: { force_reply: true } });
    return;
  }
  if (w.step === "shop_phone") {
    const d = db.get();
    const code = db.id() + db.id();
    d.shops.push({
      id: db.id(),
      code,
      name: w.name,
      phone: text === "-" ? "" : text,
      region: "",
      tg: "",
      addr: "",
      lat: null,
      lng: null,
      agentId: user.id,
      chatId: "",
      created: db.today(),
    });
    db.mark();
    delete waiting[chatId];
    // bot username olish
    let botUser = "bot";
    try {
      const me = await tg("getMe");
      if (me.ok) botUser = me.result.username;
    } catch (_) {}
    const link = `https://t.me/${botUser}?start=${code}`;
    await send(
      chatId,
      `✅ Doʻkon qoʻshildi: <b>${w.name}</b>\n\nDoʻkon egasiga shu havolani yuboring:\n${link}\n\nU Start bossа botga ulanadi.`,
      mainMenu(user)
    );
    return;
  }

  // ---- Agent: sale qty ----
  if (w.step === "sale_qty") {
    const qty = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    if (!qty) {
      await send(chatId, "Miqdor 0 dan katta:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    const stock = db.agentStock(user.id, d.issues, d.sales);
    const avail = stock[w.pid] || 0;
    // allaqachon tanlanganlarni hisobga olish
    const used = w.items.filter((i) => i.pid === w.pid).reduce((s, i) => s + i.qty, 0);
    if (qty + used > avail) {
      await send(chatId, `Sizda faqat ${avail - used} qoldi. Qayta yozing:`, {
        reply_markup: { force_reply: true },
      });
      return;
    }
    w.items.push({ pid: w.pid, qty });
    w.step = "sale_items";
    const p = d.products.find((x) => x.id === w.pid);
    const price = db.getPrice(user.id, w.pid, d.products, d.agentPrices);
    await send(
      chatId,
      `➕ ${p ? p.name : "?"} × ${qty} = ${db.money(qty * price)}\nYana tanlang yoki Yakunlash:`,
      kb([
        ...d.products
          .filter((x) => (stock[x.id] || 0) > 0)
          .map((x) => {
            const pr = db.getPrice(user.id, x.id, d.products, d.agentPrices);
            return [btn(`${x.name} (${stock[x.id]}) — ${db.money(pr)}`, `g:sale_item:${x.id}`)];
          }),
        [btn("✅ Sotishni yakunlash", "g:sale_done")],
        [btn("🔙 Bekor", "menu")],
      ])
    );
    return;
  }

  if (w.step === "sale_paid") {
    let paid = Math.round(+text.replace(/\s/g, "") || 0);
    if (paid < 0) paid = 0;
    if (paid > w.total) paid = w.total;
    const d = db.get();
    const items = w.items.map((it) => {
      const p = d.products.find((x) => x.id === it.pid);
      const price = db.getPrice(user.id, it.pid, d.products, d.agentPrices);
      return { pid: it.pid, name: p ? p.name : "?", qty: it.qty, price, unit: p ? p.unit : "" };
    });
    d.sales.unshift({
      id: db.id(),
      shopId: w.shopId,
      agentId: user.id,
      date: db.today(),
      ts: db.ts(),
      items,
      total: w.total,
      paid,
    });
    db.mark();
    delete waiting[chatId];
    const shop = d.shops.find((s) => s.id === w.shopId);
    await send(
      chatId,
      `✅ Sotildi!\nDoʻkon: <b>${shop ? shop.name : "?"}</b>\n` +
        items.map((i) => `• ${i.name} × ${i.qty} = ${db.money(i.qty * i.price)}`).join("\n") +
        `\n\nJami: ${db.money(w.total)}\nToʻlandi: ${db.money(paid)}\nQarz: ${db.money(w.total - paid)}`,
      mainMenu(user)
    );
    return;
  }

  // ---- Agent: to'lov ----
  if (w.step === "pay_amount") {
    const amount = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    if (!amount) {
      await send(chatId, "Summa 0 dan katta:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    d.payments.unshift({
      id: db.id(),
      shopId: w.shopId,
      agentId: user.id,
      date: db.today(),
      ts: db.ts(),
      amount,
    });
    db.mark();
    delete waiting[chatId];
    const shop = d.shops.find((s) => s.id === w.shopId);
    await send(chatId, `✅ Toʻlov qabul qilindi: <b>${db.money(amount)}</b>\nDoʻkon: ${shop ? shop.name : "?"}`, mainMenu(user));
    return;
  }

  // ---- Agent: naqd topshirish ----
  if (w.step === "remit_amount") {
    const amount = Math.max(0, Math.round(+text.replace(/\s/g, "") || 0));
    if (!amount) {
      await send(chatId, "Summa 0 dan katta:", { reply_markup: { force_reply: true } });
      return;
    }
    const d = db.get();
    d.remits.unshift({
      id: db.id(),
      agentId: user.id,
      date: db.today(),
      ts: db.ts(),
      amount,
    });
    db.mark();
    delete waiting[chatId];
    await send(chatId, `✅ ${db.money(amount)} naqd topshirildi deb qayd etildi.`, mainMenu(user));
    return;
  }

  delete waiting[chatId];
  await send(chatId, "Tushunmadim. Menyudan foydalaning:", mainMenu(user));
}

// ---------------- Long polling ----------------
async function main() {
  await ensureAdmin();
  console.log("🤖 Shirinlik bot ishga tushmoqda...");

  // webhook ni o'chirish (agar bo'lsa)
  await tg("deleteWebhook", { drop_pending_updates: true });

  let offset = 0;
  console.log("✅ Bot tayyor. Telegramda /start bosing.");

  while (true) {
    try {
      const res = await tg("getUpdates", {
        offset,
        timeout: 30,
        allowed_updates: ["message", "callback_query"],
      });
      if (!res.ok) {
        console.error("getUpdates xato:", res.description);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      for (const upd of res.result) {
        offset = upd.update_id + 1;
        try {
          if (upd.callback_query) {
            await onCallback(upd.callback_query);
          } else if (upd.message) {
            await onText(upd.message);
          }
        } catch (e) {
          console.error("Update xato:", e);
        }
      }
    } catch (e) {
      console.error("Polling xato:", e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
