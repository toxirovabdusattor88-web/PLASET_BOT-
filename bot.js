require("dotenv").config();

const TelegramBot = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");
const http = require("http");

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || "");
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "";

if (!TOKEN || !ADMIN_ID) {
  throw new Error("BOT_TOKEN yoki ADMIN_ID noto'g'ri!");
}

const bot = new TelegramBot(TOKEN, { polling: true });

// Render Web Service uchun kichik HTTP health-server.
// Telegram bot polling orqali ishlashda davom etadi.
const PORT = Number(process.env.PORT || 10000);
const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("PLASET AI is running");
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});
server.listen(PORT, "0.0.0.0", () => {
  console.log(`🌐 Health server ${PORT}-portda ishga tushdi`);
});

const DATA_DIR = path.join(__dirname, "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(PRODUCTS_FILE)) {
  fs.writeFileSync(PRODUCTS_FILE, "[]", "utf8");
}

if (!fs.existsSync(ORDERS_FILE)) {
  fs.writeFileSync(ORDERS_FILE, "[]", "utf8");
}

const users = new Map();

function readJson(file, fallback = []) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(value) ? value : fallback;
  } catch (error) {
    console.error("JSON o'qish xatosi:", file, error.message);
    return fallback;
  }
}

function writeJson(file, value) {
  const temp = file + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function getProducts() {
  const products = readJson(PRODUCTS_FILE);
  let changed = false;

  // Oldingi mahsulotlarda kod bo'lmasa, avtomatik kod beradi.
  for (const product of products) {
    if (!product.code) {
      product.code = generateProductCode(products);
      changed = true;
    }
  }

  if (changed) saveProducts(products);
  return products;
}

function saveProducts(products) {
  writeJson(PRODUCTS_FILE, products);
}

function getOrders() {
  return readJson(ORDERS_FILE);
}

function saveOrders(orders) {
  writeJson(ORDERS_FILE, orders);
}

function isAdmin(id) {
  return String(id) === ADMIN_ID;
}

function generateProductCode(products = getProducts()) {
  const used = products
    .map(p => {
      const match = String(p.code || "").match(/^PL-(\d+)$/i);
      return match ? Number(match[1]) : 0;
    });

  const next = Math.max(0, ...used) + 1;
  return "PL-" + String(next).padStart(3, "0");
}

function generateOrderCode() {
  return "ORD-" + Date.now().toString().slice(-10);
}

function mainMenu(admin = false) {
  const keyboard = [
    [{ text: "🔎 Mahsulot qidirish" }],
    [{ text: "🛍 Barcha mahsulotlar" }],
    [{ text: "💬 Admin bilan bog‘lanish" }]
  ];

  if (admin) keyboard.push([{ text: "⚙️ Admin panel" }]);

  return { keyboard, resize_keyboard: true };
}

function adminMenu() {
  return {
    keyboard: [
      [{ text: "➕ Mahsulot qo‘shish" }],
      [{ text: "🗑 Mahsulot o‘chirish" }],
      [{ text: "📋 Mahsulotlar ro‘yxati" }],
      [{ text: "📦 Buyurtmalar" }],
      [{ text: "⬅️ Bosh menyu" }]
    ],
    resize_keyboard: true
  };
}

function saveButton() {
  return {
    inline_keyboard: [[
      { text: "✅ Mahsulotni saqlash", callback_data: "save_product" }
    ]]
  };
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("uz-UZ");
}

async function showProduct(chatId, product) {
  const caption =
    `🛍 ${product.name}\n\n` +
    `🔖 Mahsulot kodi: ${product.code}\n` +
    `💰 Narxi: ${formatMoney(product.price)} so‘m\n` +
    `📝 ${product.description || "Ma'lumot yo‘q"}`;

  // Yangi format va avvalgi formatlarni qo'llab-quvvatlaydi.
  const photoId = product.photoFileId ||
    (product.type === "photo" ? product.fileId : null);
  const videoId = product.videoFileId ||
    (product.type === "video" ? product.fileId : null);

  const orderKeyboard = {
    inline_keyboard: [[
      { text: "🛒 Buyurtma berish", callback_data: "order_" + product.code }
    ]]
  };

  if (photoId) {
    await bot.sendPhoto(chatId, photoId, {
      caption: caption.slice(0, 1024),
      protect_content: true
    });
  }

  if (videoId) {
    await bot.sendVideo(chatId, videoId, {
      caption: photoId
        ? `🎥 ${product.name} videosi\n🔖 Kod: ${product.code}`
        : caption.slice(0, 1024),
      protect_content: true
    });
  }

  // Buyurtma tugmasi media bo'lmasa ham, doim ko'rinadi.
  await bot.sendMessage(chatId, "Buyurtma berish uchun quyidagi tugmani bosing:", {
    reply_markup: orderKeyboard
  });

  if (!photoId && !videoId && product.type === "document" && product.fileId) {
    await bot.sendDocument(chatId, product.fileId, {
      caption: caption.slice(0, 1024),
      protect_content: true
    });
  } else if (!photoId && !videoId && product.type !== "document") {
    await bot.sendMessage(chatId, caption, { protect_content: true });
  }
}

async function finishProduct(chatId) {
  const state = users.get(chatId);
  if (!state || state.step !== "add_media") return;

  if (!state.photoFileId && !state.videoFileId) {
    return bot.sendMessage(chatId, "❌ Avval mahsulot rasmi yoki videosini yuboring.");
  }

  const products = getProducts();
  const product = {
    id: Date.now(),
    code: generateProductCode(products),
    name: state.name,
    price: state.price,
    description: state.description,
    photoFileId: state.photoFileId || null,
    videoFileId: state.videoFileId || null
  };

  products.push(product);
  saveProducts(products);
  users.delete(chatId);

  return bot.sendMessage(
    chatId,
    "✅ MAHSULOT MUVAFFAQIYATLI SAQLANDI!\n\n" +
    `🛍 Nomi: ${product.name}\n` +
    `🔖 Kodi: ${product.code}\n` +
    `💰 Narxi: ${formatMoney(product.price)} so‘m\n` +
    `📸 Rasm: ${product.photoFileId ? "Bor" : "Yo‘q"}\n` +
    `🎥 Video: ${product.videoFileId ? "Bor" : "Yo‘q"}`,
    { reply_markup: adminMenu() }
  );
}

async function sendOrdersToAdmin(chatId) {
  const orders = getOrders();

  if (!orders.length) {
    return bot.sendMessage(chatId, "📦 Hozircha buyurtmalar mavjud emas.", {
      reply_markup: adminMenu()
    });
  }

  await bot.sendMessage(chatId, `📦 Jami buyurtmalar: ${orders.length}`);

  // Telegram xabar uzunligi chegarasidan oshmasligi uchun bittadan yuboriladi.
  for (const order of [...orders].reverse()) {
    const message =
      `🛒 BUYURTMA\n\n` +
      `🆔 Buyurtma kodi: ${order.orderCode}\n` +
      `👤 Mijoz: ${order.customerName}\n` +
      `🆔 Telegram ID: ${order.customerId}\n` +
      `📞 Telefon: ${order.phone}\n` +
      `📍 Manzil: ${order.address}\n\n` +
      `🛍 Mahsulot: ${order.product}\n` +
      `🔖 Mahsulot kodi: ${order.productCode}\n` +
      `🔢 Soni: ${order.quantity}\n` +
      `💰 Bir dona narxi: ${formatMoney(order.price)} so‘m\n` +
      `💵 Jami: ${formatMoney(order.total)} so‘m\n` +
      `📅 Sana: ${order.date}`;

    await bot.sendMessage(chatId, message);
  }

  return bot.sendMessage(chatId, "📋 Buyurtmalar ro‘yxati tugadi.", {
    reply_markup: adminMenu()
  });
}

// INLINE TUGMALAR
bot.on("callback_query", async query => {
  const chatId = query.message?.chat?.id;
  if (!chatId) return;

  try {
    const data = query.data || "";

    if (data === "save_product") {
      if (!isAdmin(query.from.id)) {
        return bot.answerCallbackQuery(query.id, { text: "Bu amal faqat admin uchun." });
      }

      await bot.answerCallbackQuery(query.id, { text: "Saqlanmoqda..." });
      return await finishProduct(chatId);
    }

    if (data.startsWith("order_")) {
      const code = data.slice("order_".length).toUpperCase();
      const product = getProducts().find(p => String(p.code).toUpperCase() === code);

      if (!product) {
        return bot.answerCallbackQuery(query.id, { text: "Mahsulot topilmadi." });
      }

      users.set(chatId, {
        step: "order_quantity",
        product: product.name,
        code: product.code,
        price: Number(product.price)
      });

      await bot.answerCallbackQuery(query.id, { text: "Buyurtma boshlandi." });
      return bot.sendMessage(
        chatId,
        `🛒 BUYURTMA\n\n${product.name}\nKod: ${product.code}\nNarxi: ${formatMoney(product.price)} so‘m\n\nNechta kerak?`
      );
    }
  } catch (error) {
    console.error("CALLBACK XATOSI:", error);
    bot.answerCallbackQuery(query.id, { text: "Xatolik yuz berdi." }).catch(() => {});
  }
});

// ASOSIY XABARLAR
bot.on("message", async msg => {
  const chatId = msg.chat.id;
  const admin = isAdmin(msg.from.id);
  const text = (msg.text || "").trim();

  try {
    // /start
    if (text === "/start") {
      users.delete(chatId);
      return bot.sendMessage(
        chatId,
        "👋 PLASET AI ga xush kelibsiz!\n\n🔎 Mahsulot kodini yuborib kerakli mahsulotni toping.",
        { reply_markup: mainMenu(admin) }
      );
    }

    // Bekor qilish va bosh menyu
    if (text === "⬅️ Bosh menyu" || text === "/cancel") {
      users.delete(chatId);
      return bot.sendMessage(chatId, "🏠 Bosh menyu", {
        reply_markup: mainMenu(admin)
      });
    }

    // Admin panel
    if (text === "⚙️ Admin panel" && admin) {
      users.delete(chatId);
      return bot.sendMessage(chatId, "⚙️ ADMIN PANEL", {
        reply_markup: adminMenu()
      });
    }

    // Admin buyurtmalar
    if (text === "📦 Buyurtmalar" && admin) {
      users.delete(chatId);
      return await sendOrdersToAdmin(chatId);
    }

    // Admin mahsulot qo'shish
    if (text === "➕ Mahsulot qo‘shish" && admin) {
      users.set(chatId, { step: "add_name" });
      return bot.sendMessage(chatId, "➕ MAHSULOT QO‘SHISH\n\nMahsulot nomini yuboring:");
    }

    // Admin mahsulotlar ro'yxati
    if (text === "📋 Mahsulotlar ro‘yxati" && admin) {
      const products = getProducts();
      if (!products.length) {
        return bot.sendMessage(chatId, "Mahsulotlar mavjud emas.", {
          reply_markup: adminMenu()
        });
      }

      const list = products.map(p =>
        `🔖 ${p.code}\n🛍 ${p.name}\n💰 ${formatMoney(p.price)} so‘m`
      ).join("\n\n");

      return bot.sendMessage(chatId, list, { reply_markup: adminMenu() });
    }

    // Admin mahsulot o'chirish
    if (text === "🗑 Mahsulot o‘chirish" && admin) {
      const products = getProducts();
      if (!products.length) {
        return bot.sendMessage(chatId, "Mahsulotlar mavjud emas.", {
          reply_markup: adminMenu()
        });
      }

      users.set(chatId, { step: "delete_product" });
      return bot.sendMessage(
        chatId,
        products.map(p => `${p.code} — ${p.name}`).join("\n") +
        "\n\nO‘chirish uchun mahsulot kodini yuboring:"
      );
    }

    // Mahsulot qidirish
    if (text === "🔎 Mahsulot qidirish") {
      users.set(chatId, { step: "search_product" });
      return bot.sendMessage(chatId, "🔎 Mahsulot kodini yuboring.\nMasalan: PL-001");
    }

    // Barcha mahsulotlar
    if (text === "🛍 Barcha mahsulotlar") {
      const products = getProducts();
      if (!products.length) {
        return bot.sendMessage(chatId, "Hozircha mahsulotlar yo‘q.");
      }

      for (const product of products) {
        try {
          await showProduct(chatId, product);
        } catch (error) {
          console.error("Mahsulot chiqarish xatosi:", product.code, error.message);
          await bot.sendMessage(chatId, `❌ ${product.name} mahsulotini chiqarib bo‘lmadi.`);
        }
      }
      return;
    }

    // Admin bilan bog'lanish
    if (text === "💬 Admin bilan bog‘lanish") {
      if (ADMIN_USERNAME) {
        return bot.sendMessage(chatId, `Admin: https://t.me/${ADMIN_USERNAME.replace("@", "")}`);
      }
      return bot.sendMessage(chatId, "Admin username sozlanmagan.");
    }

    const state = users.get(chatId);
    if (!state) return;

    // Qidiruv: mijoz kod yuboradi
    if (state.step === "search_product") {
      const code = text.toUpperCase();

      if (!/^PL-\d{3,}$/.test(code)) {
        return bot.sendMessage(chatId, "❌ Kod noto‘g‘ri. Masalan: PL-001");
      }

      const product = getProducts().find(p => String(p.code).toUpperCase() === code);
      if (!product) {
        return bot.sendMessage(chatId, "❌ Bunday mahsulot kodi topilmadi. Boshqa kod yuboring yoki /cancel yozing.");
      }

      users.delete(chatId);
      await bot.sendMessage(chatId, "✅ MAHSULOT TOPILDI!");
      return await showProduct(chatId, product);
    }

    // Mahsulot nomi
    if (state.step === "add_name" && admin) {
      if (!text) return bot.sendMessage(chatId, "Mahsulot nomini matn bilan yuboring.");
      state.name = text;
      state.step = "add_price";
      return bot.sendMessage(chatId, "💰 Mahsulot narxini yuboring:");
    }

    // Mahsulot narxi
    if (state.step === "add_price" && admin) {
      const price = Number(text.replace(/\s/g, "").replace(/,/g, ""));
      if (!Number.isSafeInteger(price) || price <= 0) {
        return bot.sendMessage(chatId, "Narxni to‘g‘ri raqamda kiriting.");
      }
      state.price = price;
      state.step = "add_description";
      return bot.sendMessage(chatId, "📝 Mahsulot tavsifini yuboring:");
    }

    // Mahsulot tavsifi
    if (state.step === "add_description" && admin) {
      if (!text) return bot.sendMessage(chatId, "Tavsifni matn bilan yuboring.");
      state.description = text;
      state.photoFileId = null;
      state.videoFileId = null;
      state.step = "add_media";

      return bot.sendMessage(
        chatId,
        "📸🎥 MAHSULOT RASMI VA VIDEOSINI YUBORING\n\n" +
        "1. Avval rasm yuboring.\n" +
        "2. Keyin video yuboring.\n" +
        "3. Tayyor bo‘lgach, «Mahsulotni saqlash» tugmasini bosing.\n\n" +
        "Faqat rasm yoki faqat video bilan ham saqlash mumkin."
      );
    }

    // Rasm va video qabul qilish
    if (state.step === "add_media" && admin) {
      if (msg.photo?.length) {
        state.photoFileId = msg.photo[msg.photo.length - 1].file_id;
        return bot.sendMessage(
          chatId,
          "✅ RASM QABUL QILINDI!\nEndi video yuboring yoki saqlash tugmasini bosing.",
          { reply_markup: saveButton() }
        );
      }

      if (msg.video) {
        state.videoFileId = msg.video.file_id;
        return bot.sendMessage(
          chatId,
          "✅ VIDEO QABUL QILINDI!\nEndi rasm yuboring yoki saqlash tugmasini bosing.",
          { reply_markup: saveButton() }
        );
      }

      if (msg.document) {
        const mime = msg.document.mime_type || "";
        if (mime.startsWith("image/")) {
          state.photoFileId = msg.document.file_id;
        } else if (mime.startsWith("video/")) {
          state.videoFileId = msg.document.file_id;
        } else {
          return bot.sendMessage(chatId, "❌ Rasm yoki video fayl yuboring.");
        }

        return bot.sendMessage(chatId, "✅ Fayl qabul qilindi. Davom eting yoki saqlang.", {
          reply_markup: saveButton()
        });
      }

      return bot.sendMessage(chatId, "❌ Rasm yoki video yuboring.");
    }

    // Mahsulotni o'chirish
    if (state.step === "delete_product" && admin) {
      const code = text.toUpperCase();
      const products = getProducts();
      const filtered = products.filter(p =>
        String(p.code).toUpperCase() !== code && String(p.id) !== text
      );

      if (filtered.length === products.length) {
        return bot.sendMessage(chatId, "❌ Bunday mahsulot topilmadi. Kodni tekshiring.");
      }

      saveProducts(filtered);
      users.delete(chatId);

      return bot.sendMessage(chatId, "✅ Mahsulot o‘chirildi!", {
        reply_markup: adminMenu()
      });
    }

    // Buyurtma: mahsulot soni
    if (state.step === "order_quantity") {
      const quantity = Number(text);

      if (!Number.isSafeInteger(quantity) || quantity < 1) {
        return bot.sendMessage(chatId, "❌ Mahsulot sonini to‘g‘ri kiriting.");
      }

      state.quantity = quantity;
      state.step = "order_phone";

      return bot.sendMessage(
        chatId,
        "📞 TELEFON RAQAMINGIZNI YUBORING\n\n" +
        "Pastdagi tugma orqali raqamingizni ulashing yoki raqamni yozing.",
        {
          reply_markup: {
            keyboard: [
              [{ text: "📱 Telefon raqamni yuborish", request_contact: true }],
              [{ text: "⬅️ Bosh menyu" }]
            ],
            resize_keyboard: true,
            one_time_keyboard: true
          }
        }
      );
    }

    // Buyurtma: telefon raqami
    if (state.step === "order_phone") {
      let phone = "";

      if (msg.contact) {
        if (msg.contact.user_id && msg.contact.user_id !== msg.from.id) {
          return bot.sendMessage(chatId, "❌ Iltimos, o‘zingizning telefon raqamingizni yuboring.");
        }
        phone = msg.contact.phone_number || "";
      } else if (text) {
        phone = text;
      }

      const digits = phone.replace(/\D/g, "");
      if (digits.length < 9 || digits.length > 15) {
        return bot.sendMessage(chatId, "❌ Telefon raqamini to‘g‘ri yuboring. Masalan: +998901234567");
      }

      state.phone = phone;
      state.step = "order_address";

      return bot.sendMessage(
        chatId,
        "📍 UY MANZILINGIZNI YUBORING\n\nViloyat, shahar/tuman, ko‘cha va uy raqamini yozing.",
        { reply_markup: { remove_keyboard: true } }
      );
    }

    // Buyurtma: manzil, saqlash va tasdiqlash
    if (state.step === "order_address") {
      if (!text || text.length < 5) {
        return bot.sendMessage(chatId, "❌ Iltimos, uy manzilingizni to‘liqroq yozing.");
      }

      const customerName = [
        msg.from.first_name,
        msg.from.last_name
      ].filter(Boolean).join(" ") || "Noma'lum";

      const order = {
        orderCode: generateOrderCode(),
        customerId: chatId,
        customerName,
        phone: state.phone,
        address: text,
        product: state.product,
        productCode: state.code,
        quantity: state.quantity,
        price: Number(state.price),
        total: Number(state.price) * state.quantity,
        date: new Date().toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent" })
      };

      // Avval faylga saqlanadi. Keyin admin va mijozga xabar yuboriladi.
      const orders = getOrders();
      orders.push(order);
      saveOrders(orders);
      users.delete(chatId);

      const adminMessage =
        "🛒 YANGI BUYURTMA!\n\n" +
        `🆔 Buyurtma kodi: ${order.orderCode}\n` +
        `👤 Mijoz: ${order.customerName}\n` +
        `🆔 Telegram ID: ${order.customerId}\n` +
        `📞 Telefon: ${order.phone}\n` +
        `📍 Manzil: ${order.address}\n\n` +
        `🛍 Mahsulot: ${order.product}\n` +
        `🔖 Mahsulot kodi: ${order.productCode}\n` +
        `🔢 Soni: ${order.quantity}\n` +
        `💰 Bir dona narxi: ${formatMoney(order.price)} so‘m\n` +
        `💵 Jami: ${formatMoney(order.total)} so‘m\n` +
        `📅 Sana: ${order.date}`;

      try {
        await bot.sendMessage(ADMIN_ID, adminMessage);
      } catch (sendError) {
        console.error("Adminga buyurtma xabari yuborilmadi:", sendError.message);
      }

      return bot.sendMessage(
        chatId,
        "✅ BIZ SIZNING BUYURTMANGIZNI QABUL QILDIK!\n\n" +
        `🆔 Buyurtma kodi: ${order.orderCode}\n` +
        `🛍 Mahsulot: ${order.product}\n` +
        `🔖 Mahsulot kodi: ${order.productCode}\n` +
        `🔢 Soni: ${order.quantity}\n\n` +
        "Tez orada operatorimiz siz bilan bog‘lanadi.\n" +
        "PLASET AI ni tanlaganingiz uchun rahmat!",
        { reply_markup: mainMenu(admin) }
      );
    }

  } catch (error) {
    console.error("BOT XATOSI:", error);

    try {
      await bot.sendMessage(chatId, "❌ Xatolik yuz berdi: " + error.message.slice(0, 200));
    } catch (sendError) {
      console.error(sendError.message);
    }
  }
});

bot.on("polling_error", error => {
  console.error("POLLING ERROR:", error.message);
});

console.log("🚀 PLASET AI ISHGA TUSHDI!");
