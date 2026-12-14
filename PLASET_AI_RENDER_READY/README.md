# PLASET AI — Render uchun tayyor loyiha

## GitHub'ga yuklash
ZIP ichidagi fayllarni oching. `bot.js`, `package.json`, `data/` va qolgan fayllar repozitoriy ildizida (eng yuqori papkada) turishi kerak. `package.json` ichma-ich boshqa papkada qolib ketmasin.

## Render sozlamalari
- New → Web Service
- GitHub repozitoriyingizni ulang
- Root Directory: bo'sh qoldiring
- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`

Environment → Add Environment Variable:
- `BOT_TOKEN` = BotFather bergan token
- `ADMIN_ID` = admin Telegram raqamli ID
- `ADMIN_USERNAME` = username (ixtiyoriy, @ belgisiz yozish mumkin)

`PORT` ni qo'lda kiritish shart emas; Render o'zi beradi. Mahalliy ishga tushirishda `.env.example` faylidan `.env` nusxa oling va qiymatlarni kiriting.

## Muhim
Bu loyiha Node.js versiyasidir. Python `main.py` yoki `requirements.txt` kerak emas. Bot polling bilan ishlaydi, `/health` esa Render port tekshiruvi uchun javob beradi.

Render bepul Web Service ma'lum vaqt faolsiz qolsa uxlab qolishi mumkin. Shuningdek, Render fayl tizimi doimiy saqlash kafolatiga ega emas: `data/products.json` va `data/orders.json` ma'lumotlarini saqlab qolish uchun Persistent Disk yoki tashqi ma'lumotlar bazasi kerak bo'ladi.
