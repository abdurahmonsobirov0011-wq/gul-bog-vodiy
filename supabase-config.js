// Supabase public configuration (safe to commit ONLY Project URL + anon/publishable key!)
// NEVER put your service_role / secret key here.
// You can either fill these two strings below OR paste them once inside admin.html.
export const SUPABASE_DEFAULTS = {
  url: "https://iixqcalnawfglfepdpko.supabase.co",
  anonKey: "sb_publishable_Ln45Jw5R4LfePLTALwQR0A_en3h1bJp",
  bucket: "portraits",
};

const LS_URL = "gul_supabase_url";
const LS_KEY = "gul_supabase_anon_key";

export function getSupabaseConfig() {
  const url = (localStorage.getItem(LS_URL) || SUPABASE_DEFAULTS.url || "").trim().replace(/\/+$/, "");
  const anonKey = (localStorage.getItem(LS_KEY) || SUPABASE_DEFAULTS.anonKey || "").trim();
  return {
    url,
    anonKey,
    bucket: SUPABASE_DEFAULTS.bucket,
    configured: Boolean(url && anonKey),
  };
}

export function saveSupabaseConfig(url, anonKey) {
  const cleanUrl = (url || "").trim().replace(/\/+$/, "");
  const cleanKey = (anonKey || "").trim();
  if (cleanUrl) localStorage.setItem(LS_URL, cleanUrl);
  else localStorage.removeItem(LS_URL);
  if (cleanKey) localStorage.setItem(LS_KEY, cleanKey);
  else localStorage.removeItem(LS_KEY);
}

// Lightweight public REST lookup for ?id=<slug> (works without heavy SDK!)
export async function fetchOrderBySlug(slug) {
  const cfg = getSupabaseConfig();
  if (!cfg.configured || !slug) return null;
  try {
    const endpoint = `${cfg.url}/rest/v1/orders?slug=eq.${encodeURIComponent(slug)}&select=slug,image_url,caption,sky_text,updated_at&limit=1`;
    const headers = { apikey: cfg.anonKey };
    if (cfg.anonKey.startsWith("eyJ")) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    const res = await fetch(endpoint, { headers, cache: "no-store" });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch {
    return null;
  }
}

export function sanitizeSlug(raw) {
  return (raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function compressImageToBlob(file, maxSide = 1280, quality = 0.88) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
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
        c.toBlob(
          (blob) => {
            if (blob) resolve({ blob, ext: "webp", mime: "image/webp" });
            else resolve({ blob: file, ext: "jpg", mime: file.type || "image/jpeg" });
          },
          "image/webp",
          quality
        );
      };
      img.onerror = () => resolve({ blob: file, ext: "jpg", mime: file.type || "image/jpeg" });
      img.src = reader.result;
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
