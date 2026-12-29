# Mening Bog‘im & Tog‘li Vodiy

Three.js yordamida yaratilgan ikki sahifali interaktiv 3D sayt va PHP + SQLite admin paneli.

## Sahifalar

- **`index.html` — Interaktiv Gul Bog‘i**
  - 16 xil fotorealistik gul va o‘simlik atlasi (kunduzgi va tungi yorug‘ bioluminescent juftliklari bilan)
  - 56 000+ shamolda tebranuvchi 3D maysalar
  - Kun vaqti slayderi (`Oltin`, `Botish`, `Shom`, `Tun`), shamol kuchi, **`Olovqush`** yurakchalari va sozlanadigan osmon yozuvi
  - **`Ekish`** rejimi (bog‘ga bosib yangi gul ekish), `WASD` / strelkalar bilan yurish, fon musiqasi
  - **`Keyingisi →`** tugmasi orqali 2-sahifaga o‘tish

- **`valley.php` — Tog‘li Vodiy**
  - Tumanli lavanda-oltin tog‘lar, 420 ta archa, sakura daraxtlari va gul yaproqli qirg‘oqlar
  - **Haqiqiy ko‘zgu daryo refleksiyasi (Planar Reflection)**
  - Suzuvchi pushti nilufarlar va barglari, 3D qog‘oz osmon fonarlari, uchuvchi kapalaklar
  - **`Sho‘ng‘ish`** rejimi: suv ostidagi quyosh nurlari, havo pufakchalari, qamishlar va 36 ta kapalak-Koi baliq
  - **`Sayohat`** rejimi: vodiy bo‘ylab uchib, suv ostiga sho‘ng‘ib qaytib chiqadigan to‘liq marshrut

- **`admin.php` — Admin Panel (PHP + SQLite)**
  - Surat yuklash (`JPG`, `PNG`, `WEBP`), faollashtirish, o‘chirish, bo‘sh qoldirish
  - Vodiy ostidagi yozuvni tahrirlash va parolni almashtirish
  - **`api/portrait.php`** — faol surat va yozuv JSON API endpointi

## Ishga tushirish

PHP 8+ (`pdo_sqlite`, `fileinfo` kengaytmalari bilan) kerak:

```bash
php -S 127.0.0.1:4173
```

Yoki Windows da `start_server.bat` faylini ishga tushiring:
- Gul bog‘i: `http://127.0.0.1:4173/index.html`
- Tog‘li vodiy: `http://127.0.0.1:4173/valley.php`
- Admin panel: `http://127.0.0.1:4173/admin.php`

> **Eslatma:** GitHub ga maxfiy baza (`data/*.sqlite`) va yuklangan suratlar (`uploads/*`) kiritilmaydi. Boshlang‘ich parol `includes/db.php` da faqat bcrypt hash ko‘rinishida saqlangan; xohlasangiz `ADMIN_PASSWORD` muhit o‘zgaruvchisidan yoki panel ichidan o‘zgartirishingiz mumkin.
