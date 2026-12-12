# 🍬 Shirinliklar zavodi — To'liq Telegram bot

Admin + Agent tizimi. **Bir marta login** qilasiz — keyingi safar soʻramaydi (chat_id boʻyicha saqlanadi).  
Mahsulotlar agentlarga **turli narxda** beriladi. Hammasi **tugmalar** orqali.

## Tezkor ishga tushirish

1. Telegramda [@BotFather](https://t.me/BotFather) → `/newbot` → token oling.
2. Shu papkada `.env` fayl yarating:

```bash
cp .env.example .env
# .env ichida:
BOT_TOKEN=123456:AA...
```

3. Ishga tushiring (Node.js 18+ kerak):

```bash
node bot.js
```

4. Botga `/start` yuboring.

**Standart admin:**  
Login: `admin`  
Parol: `admin`  

Birinchi ish: **Sozlamalar → Parolni almashtirish**.

---

## Nimalar bor

### Admin
- 📦 Mahsulotlar qoʻshish / narx oʻzgartirish
- 👥 Agent yaratish (login + parol beriladi)
- 💵 **Agentga maxsus narx** qoʻyish (har bir mahsulot uchun alohida)
- 🏭 Ombor (ishlab chiqarish kiritish)
- 📤 Agentga tovar berish (ombordan, agent narxida)
- 💰 Kunlik hisobot, qarzdorlar, doʻkonlar
- 📥 Agentlardan naqd qabul qilish tarixi

### Agent
- 🏪 Oʻz doʻkonlarini qoʻshish
- 📦 Oʻz omborini koʻrish (admin bergan tovarlar)
- 🛒 Doʻkonga sotish (ombordan, oʻz narxida)
- 💵 Qarzdan toʻlov olish
- 📊 Oʻz hisobi (qoʻlidagi naqd)
- 💰 Naqdni adminga topshirish
- 📝 Doʻkonlardan kelgan buyurtmalar

### Doʻkon egasi
- Agent bergan havola orqali `/start CODe` → ulanadi
- Matn yozsa — buyurtma sifatida agentga keladi
- `/qarz` — qarzini koʻradi

---

## Login eslab qolish
Bot `chat_id` ni `data/data.json` dagi `sessions` da saqlaydi.  
Bir marta kirsangiz, keyingi safar `/start` bosganda toʻgʻridan-toʻgʻri menyu chiqadi.  
Chiqish: tugma **🚪 Chiqish** yoki `/logout`.

---

## Ma'lumotlar
Barcha maʼlumot `data/data.json` faylida.  
Zaxira: shu faylni nusxalab qoʻying.

---

## VPS / serverda ishlatish

```bash
# masalan pm2 bilan
npm i -g pm2
pm2 start bot.js --name shirinlik
pm2 save
pm2 startup
```

Yoki Docker, Railway, Render, Fly.io ga joylashtirish mumkin (BOT_TOKEN ni environment variable qilib).

---

## Eski web-ilova bilan farqi
Bu bot **toʻliq mustaqil**. Eski Netlify web-ilovani ishlatishingiz shart emas.  
Agar web-ilovani ham saqlamoqchi boʻlsangiz — ikkalasini bir xil maʼlumot bazasiga ulash mumkin (keyinroq).
