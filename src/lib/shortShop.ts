/**
 * shortShop.ts — ショート評価 第 2 段（ミセトモのお店が常連に聞く）の純関数。DB には触らない。
 * docs/spec-short-tests.md「お店（第 2 段）」。
 */
import crypto from "node:crypto";

/** お店の常連が Hibi に入るリンクの印。推測されないよう 12 文字（36^12）。 */
export function newShopCode(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(12);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export function isShopCode(v: unknown): v is string {
  return typeof v === "string" && /^[a-z0-9]{10,24}$/.test(v);
}

/** 常連が開くリンク。LINE の中で Hibi（マイページの LIFF）として開く。LIFF が無い環境ではそのままの URL。 */
export function shopJoinUrl(code: string, liffId: string | null | undefined, appBaseUrl: string): string {
  const q = `shop=${encodeURIComponent(code)}`;
  if (liffId) return `https://liff.line.me/${liffId}/shorts?${q}`;
  return `${appBaseUrl.replace(/\/$/, "")}/liff/shorts?${q}`;
}

/** お店のお礼の文（例: ドリンク 1 杯サービス）。空なら null。 */
export function cleanReward(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, 60);
  return s || null;
}

/** お店から上げた候補の置き場（Storage の short-tests/shops/<お店>/...）。 */
export function shopMediaPrefix(supabaseUrl: string, shopId: string): string {
  return `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/short-tests/shops/${shopId}/`;
}

/** お店のテストの候補は、こちらの Storage にそのお店が上げたものだけ（よその URL を回答者に出さない）。 */
export function isShopMediaUrl(url: unknown, supabaseUrl: string, shopId: string): url is string {
  if (typeof url !== "string") return false;
  const prefix = shopMediaPrefix(supabaseUrl, shopId);
  if (!url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  return /^[a-z0-9-]+\.(mp4|mov|webm|jpg|png|webp)$/.test(rest);
}

export const SHOP_UPLOAD_TYPES: Record<string, { ext: string; kind: "video" | "thumbnail" }> = {
  "video/mp4": { ext: "mp4", kind: "video" },
  "video/quicktime": { ext: "mov", kind: "video" },
  "video/webm": { ext: "webm", kind: "video" },
  "image/jpeg": { ext: "jpg", kind: "thumbnail" },
  "image/png": { ext: "png", kind: "thumbnail" },
  "image/webp": { ext: "webp", kind: "thumbnail" },
};

/** 候補の拡張子から種類（動画 / 画像の 2 択）。混ざっていたら null。 */
export function kindOfUrls(urls: string[]): "video" | "thumbnail" | null {
  const kinds = new Set(
    urls.map((u) => (/\.(mp4|mov|webm)$/.test(u) ? "video" : /\.(jpg|png|webp)$/.test(u) ? "thumbnail" : "x"))
  );
  if (kinds.size !== 1 || kinds.has("x")) return null;
  return [...kinds][0] as "video" | "thumbnail";
}

/** お店のテスト 1 本の候補の数。動画は 1〜4 本、画像は 2〜4 枚（2 枚を比べる）。 */
export function checkShopItems(kind: "video" | "thumbnail", count: number): string | null {
  if (count > 4) return "候補は 4 つまでです。";
  if (kind === "thumbnail" && count < 2) return "画像は 2 枚以上入れてください。";
  if (count < 1) return "候補を入れてください。";
  return null;
}

/** お店のテストの既定の「1 候補あたり集めたい常連の数」。届いたら自動で終わる。 */
export const SHOP_DEFAULT_GOAL = 30;

/**
 * そのお店のテストで、この人がまだ答えていない数（動画は本数、画像は 2 枚の組み合わせの数）。
 * 0 になったらお店のお礼を出す。目標の数には関係なく、出しているテストだけ数える。
 */
export function shopUnitsLeft(
  tests: Array<{ id: string; kind: "video" | "thumbnail"; status: string }>,
  items: Array<{ id: string; test_id: string }>,
  userRatings: Array<{ test_id: string; pair_key: string; is_repeat: boolean }>
): number {
  let left = 0;
  for (const t of tests) {
    if (t.status !== "active") continue;
    const ids = items.filter((i) => i.test_id === t.id).map((i) => i.id);
    const done = new Set(userRatings.filter((r) => r.test_id === t.id && !r.is_repeat).map((r) => r.pair_key));
    if (t.kind === "video") {
      for (const id of ids) if (!done.has(id)) left += 1;
    } else {
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const a = ids[i] as string;
          const b = ids[j] as string;
          if (!done.has(a < b ? `${a}|${b}` : `${b}|${a}`)) left += 1;
        }
      }
    }
  }
  return left;
}

// ── YouTube の動画（お店が検索して選んだもの・2026-12-13 YOTTO）────────────
// 埋め込みのプレーヤーでそのまま見せる。YouTube API 開発者ポリシー III.F.3.c（見る・反応することへの報酬の禁止）
// のため、ポイントもお店のお礼も付けない（reward_points = 0、お礼の数え上げから外す）。

export function isYoutubeId(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{11}$/.test(v);
}

/** 候補の URL が YouTube の動画なら、その動画 ID。 */
export function youtubeIdOf(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^https:\/\/www\.youtube\.com\/(?:shorts\/|watch\?v=)([A-Za-z0-9_-]{11})(?:[?&#].*)?$/.exec(url);
  return m ? (m[1] as string) : null;
}

export function youtubeUrl(id: string): string {
  return `https://www.youtube.com/shorts/${id}`;
}

export function youtubeThumb(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}
