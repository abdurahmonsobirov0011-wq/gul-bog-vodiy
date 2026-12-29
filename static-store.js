// Shared IndexedDB storage helper for static GitHub Pages mode
const DB_NAME = "gul_bog_vodiy_db";
const DB_VER = 1;
const STORE_PHOTOS = "portraits";
const STORE_SETTINGS = "settings";
const DEFAULT_CAPTION = "every light in this valley was waiting for you";
const DEFAULT_PASS_HASH = "e1e5b3723bdca33a03e971d47e7d1770d2cedccae897aec977b76854e471095e";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS, { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function getSetting(key, fallback = "") {
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SETTINGS, "readonly");
    const req = tx.objectStore(STORE_SETTINGS).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
    req.onerror = () => resolve(fallback);
  });
}

export async function setSetting(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, "readwrite");
    tx.objectStore(STORE_SETTINGS).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function verifyAdminPassword(pass) {
  const savedHash = await getSetting("admin_pass_hash", DEFAULT_PASS_HASH);
  const enteredHash = await sha256Hex(pass);
  return enteredHash === savedHash;
}

export async function listPortraits() {
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_PHOTOS, "readonly");
    const req = tx.objectStore(STORE_PHOTOS).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.id - a.id));
    req.onerror = () => resolve([]);
  });
}

export async function getActivePortrait() {
  const [photos, caption] = await Promise.all([
    listPortraits(),
    getSetting("caption", DEFAULT_CAPTION),
  ]);
  const act = photos.find((p) => p.is_active);
  if (act && act.dataUrl) {
    return {
      has_photo: true,
      id: act.id,
      url: act.dataUrl,
      original_name: act.original_name || "portrait",
      caption,
      created_at: act.created_at,
    };
  }
  return {
    has_photo: false,
    id: null,
    url: null,
    original_name: null,
    caption,
    created_at: null,
  };
}

export async function addAndActivatePortrait(file, captionText) {
  const dataUrl = await fileToDataUrl(file);
  const db = await openDb();
  const photos = await listPortraits();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, "readwrite");
    const st = tx.objectStore(STORE_PHOTOS);
    for (const p of photos) {
      if (p.is_active) st.put({ ...p, is_active: false });
    }
    st.add({
      dataUrl,
      original_name: file.name || "portrait.jpg",
      is_active: true,
      created_at: new Date().toLocaleString("uz-UZ"),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  if (typeof captionText === "string" && captionText.trim() !== "") {
    await setSetting("caption", captionText.trim().slice(0, 120));
  }
}

export async function activatePortrait(id) {
  const db = await openDb();
  const photos = await listPortraits();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, "readwrite");
    const st = tx.objectStore(STORE_PHOTOS);
    for (const p of photos) {
      st.put({ ...p, is_active: p.id === id });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearActivePortrait() {
  await activatePortrait(-1);
}

export async function deletePortrait(id) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, "readwrite");
    tx.objectStore(STORE_PHOTOS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Resize cleanly if huge phone photo so IndexedDB & WebGL load fast
        const maxSide = 1280;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const r = maxSide / Math.max(width, height);
          width = Math.round(width * r);
          height = Math.round(height * r);
        }
        const c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        c.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(c.toDataURL("image/webp", 0.90));
      };
      img.onerror = () => resolve(reader.result);
      img.src = reader.result;
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
