import crypto from "node:crypto";
import { env } from "../config/env";
import { HttpError } from "../lib/http";
import { aggregate, type ShortItemResult } from "../lib/shortTest";
import {
  SHOP_DEFAULT_GOAL,
  SHOP_UPLOAD_TYPES,
  checkShopItems,
  cleanReward,
  isShopMediaUrl,
  isYoutubeId,
  kindOfUrls,
  newShopCode,
  shopJoinUrl,
  youtubeThumb,
  youtubeUrl,
} from "../lib/shortShop";
import { type ShortShop, shortShopRepository, shortTestRepository } from "../repositories/shortTestRepository";
import { lineMessagingService } from "./lineMessagingService";
import { respondentService } from "./respondentService";
import { userPointService } from "./userPointService";

/**
 * ショート評価 第 2 段: ミセトモのお店が自分の常連に「どっちがいい？」を聞く。
 * docs/spec-short-tests.md「お店（第 2 段）」。
 * - お店側（ミセトモのサーバーから。Bearer SHORT_INTAKE_TOKEN）: お店の登録・候補の上げ先・テストを作る・結果
 * - 常連側（LIFF）: お店のリンクで Hibi に入る（会員になる）→ そのお店の質問が一番先に出る → 全部答えるとお店のお礼
 */

export const MISETOMO = "misetomo" as const;

function liffIdForJoin(): string | null {
  return env.LINE_LIFF_ID_MYPAGE || env.LINE_LIFF_ID || null;
}

export interface ShopView {
  shopId: string;
  name: string;
  reward: string | null;
  code: string;
  joinUrl: string;
  members: number;
  newMembers: number;
}

export interface ShopTestView {
  id: string;
  title: string;
  kind: "video" | "thumbnail";
  question: string | null;
  status: string;
  /** youtube = お店が探して選んだ YouTube の動画（ポイント・お礼なし）/ upload = お店が上げた写真・動画 */
  source: "youtube" | "upload";
  createdAt: string;
  goalPerItem: number;
  items: Array<{
    id: string;
    label: string;
    mediaUrl: string;
    regulars: { n: number; rate: number | null; avgWatchSec: number | null };
    others: { n: number; rate: number | null };
  }>;
  regularsPeople: number;
  othersCount: number;
}

function view(shop: ShortShop, counts: { members: number; newMembers: number }): ShopView {
  return {
    shopId: shop.id,
    name: shop.name,
    reward: shop.reward,
    code: shop.code,
    joinUrl: shopJoinUrl(shop.code, liffIdForJoin(), env.APP_BASE_URL),
    ...counts,
  };
}

function shopRefOf(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(s)) throw new HttpError(400, "shopRef が不正です。");
  return s;
}

async function requireShop(shopRef: unknown): Promise<ShortShop> {
  const shop = await shortShopRepository.findByRef(MISETOMO, shopRefOf(shopRef));
  if (!shop) throw new HttpError(404, "お店が登録されていません。");
  return shop;
}

export const shortShopService = {
  /** お店を登録する（あれば名前・お礼を更新）。常連用のリンクと人数を返す。 */
  async upsert(input: { shopRef?: unknown; name?: unknown; reward?: unknown }): Promise<ShopView> {
    const shopRef = shopRefOf(input.shopRef);
    const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
    let shop = await shortShopRepository.findByRef(MISETOMO, shopRef);
    if (!shop) {
      if (!name) throw new HttpError(400, "お店の名前が要ります。");
      shop = await shortShopRepository.create({ source: MISETOMO, shop_ref: shopRef, name, reward: cleanReward(input.reward), code: newShopCode() });
    } else {
      const patch: { name?: string; reward?: string | null } = {};
      if (name && name !== shop.name) patch.name = name;
      if (input.reward !== undefined) {
        const reward = cleanReward(input.reward);
        if (reward !== shop.reward) patch.reward = reward;
      }
      if (Object.keys(patch).length > 0) shop = await shortShopRepository.update(shop.id, patch);
    }
    return view(shop, await shortShopRepository.countMembers(shop.id));
  },

  /** お店の候補を Storage へ直接上げる署名付き URL（大きい動画をサーバーに通さない）。 */
  async uploadUrl(input: { shopRef?: unknown; mimeType?: unknown }): Promise<{ signedUrl: string; publicUrl: string }> {
    const shop = await requireShop(input.shopRef);
    const type = SHOP_UPLOAD_TYPES[typeof input.mimeType === "string" ? input.mimeType : ""];
    if (!type) throw new HttpError(400, "mp4 / mov / webm / jpg / png / webp だけ上げられます。");
    const path = `shops/${shop.id}/${Date.now()}-${crypto.randomBytes(5).toString("hex")}.${type.ext}`;
    return shortTestRepository.createUploadUrl(path);
  },

  /** お店のテストを作ってすぐ出す。そのお店の常連に一番先に出る。 */
  async createTest(input: {
    shopRef?: unknown;
    title?: unknown;
    question?: unknown;
    items?: Array<{ url?: unknown; label?: unknown; durationSec?: unknown }>;
  }): Promise<{ id: string }> {
    const shop = await requireShop(input.shopRef);
    const raw = Array.isArray(input.items) ? input.items : [];
    const urls = raw.map((i) => i?.url);
    if (!urls.every((u) => isShopMediaUrl(u, env.SUPABASE_URL, shop.id))) {
      throw new HttpError(400, "候補はこの画面から上げたものだけ使えます。");
    }
    const kind = kindOfUrls(urls as string[]);
    if (!kind) throw new HttpError(400, "動画と画像は混ぜられません。");
    const bad = checkShopItems(kind, urls.length);
    if (bad) throw new HttpError(400, bad);
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 80) : "どっちがいい？";
    const question = typeof input.question === "string" && input.question.trim() ? input.question.trim().slice(0, 60) : null;
    const test = await shortTestRepository.create({
      title,
      kind,
      medium: "other",
      question_text: question,
      target: {},
      goal_per_item: SHOP_DEFAULT_GOAL,
      reward_points: 1,
      status: "active",
      note: `ミセトモ: ${shop.name}`,
      source: MISETOMO,
      source_ref: crypto.randomUUID(),
      shop_id: shop.id,
    });
    for (const [i, it] of raw.entries()) {
      const dur = Number(it?.durationSec);
      await shortTestRepository.addItem({
        test_id: test.id,
        label: (typeof it?.label === "string" && it.label.trim() ? it.label.trim() : String.fromCharCode(65 + i)).slice(0, 40),
        media_url: urls[i] as string,
        poster_url: null,
        duration_sec: Number.isFinite(dur) && dur > 0 ? Math.min(600, Math.round(dur * 100) / 100) : null,
        sort_order: i,
        // お店が自分で撮った写真・動画（ミセトモの画面で「自分で撮ったもの」と書いている）
        rights_status: "own",
      });
    }
    return { id: test.id };
  },

  /**
   * お店が YouTube で探して選んだ動画で聞く。埋め込みのプレーヤーでそのまま見せる。
   * YouTube API 開発者ポリシー III.F.3.c のため、ポイントもお礼も付けない（reward_points = 0）。
   */
  async createYoutubeTest(input: {
    shopRef?: unknown;
    question?: unknown;
    videos?: Array<{ videoId?: unknown; title?: unknown; durationSec?: unknown }>;
  }): Promise<{ id: string }> {
    const shop = await requireShop(input.shopRef);
    const videos = Array.isArray(input.videos) ? input.videos : [];
    if (videos.length < 1) throw new HttpError(400, "動画を選んでください。");
    if (videos.length > 4) throw new HttpError(400, "動画は 4 本までです。");
    if (!videos.every((v) => isYoutubeId(v?.videoId))) throw new HttpError(400, "動画の ID が不正です。");
    const question = typeof input.question === "string" && input.question.trim() ? input.question.trim().slice(0, 60) : null;
    const test = await shortTestRepository.create({
      title: question ?? "続けて見たい？",
      kind: "video",
      medium: "youtube",
      question_text: question,
      target: {},
      goal_per_item: SHOP_DEFAULT_GOAL,
      reward_points: 0,
      status: "active",
      note: `ミセトモ（YouTube）: ${shop.name}`,
      source: MISETOMO,
      source_ref: crypto.randomUUID(),
      shop_id: shop.id,
    });
    for (const [i, v] of videos.entries()) {
      const id = v.videoId as string;
      const dur = Number(v?.durationSec);
      await shortTestRepository.addItem({
        test_id: test.id,
        label: String.fromCharCode(65 + i),
        media_url: youtubeUrl(id),
        poster_url: youtubeThumb(id),
        duration_sec: Number.isFinite(dur) && dur > 0 ? Math.min(600, Math.round(dur)) : null,
        sort_order: i,
        // 他人の公開動画。参考として見るだけ（ポイントなし。YouTube API ポリシー III.F.3.c）
        rights_status: "reference",
      });
    }
    return { id: test.id };
  },

  /** お店に返す結果。常連の結果が本体、ほかの Hibi 会員（ポイントなし）は参考。 */
  async summary(input: { shopRef?: unknown }): Promise<{ shop: ShopView; tests: ShopTestView[] }> {
    const shop = await requireShop(input.shopRef);
    const [counts, tests] = await Promise.all([shortShopRepository.countMembers(shop.id), shortShopRepository.listShopTests(shop.id)]);
    const items = await shortTestRepository.listItems(tests.map((t) => t.id));
    const out: ShopTestView[] = [];
    for (const t of tests) {
      const its = items.filter((i) => i.test_id === t.id);
      const ratings = await shortTestRepository.listTestRatings(t.id);
      const r = aggregate(t.kind, its, ratings, t.target, shop.id);
      const by = (list: ShortItemResult[]) => new Map(list.map((x) => [x.itemId, x]));
      const reg = by(r.items);
      const oth = by(r.others);
      out.push({
        id: t.id,
        title: t.title,
        kind: t.kind,
        question: t.question_text,
        status: t.status,
        source: t.medium === "youtube" ? "youtube" : "upload",
        createdAt: t.created_at,
        goalPerItem: t.goal_per_item,
        items: its.map((it) => ({
          id: it.id,
          label: it.label,
          mediaUrl: it.media_url,
          regulars: { n: reg.get(it.id)?.n ?? 0, rate: reg.get(it.id)?.rate ?? null, avgWatchSec: reg.get(it.id)?.avgWatchSec ?? null },
          others: { n: oth.get(it.id)?.n ?? 0, rate: oth.get(it.id)?.rate ?? null },
        })),
        regularsPeople: r.people,
        othersCount: r.othersUsed,
      });
    }
    return { shop: view(shop, counts), tests: out };
  },

  /** お店がテストを終わりにする。 */
  async closeTest(input: { shopRef?: unknown; testId?: unknown }): Promise<void> {
    const shop = await requireShop(input.shopRef);
    const id = typeof input.testId === "string" ? input.testId : "";
    const test = await shortTestRepository.getById(id).catch(() => null);
    if (!test || test.shop_id !== shop.id) throw new HttpError(404, "見つかりません。");
    if (test.status !== "closed") await shortTestRepository.update(id, { status: "closed" });
  },

  /**
   * 常連がお店のリンクで Hibi に入る。会員でなければ会員にし（空のプロフィール行・ポイントの行）、
   * そのお店の常連として記録する。何度開いても同じ。
   */
  async join(code: string, lineUserId: string, displayName: string | null): Promise<{ shop: ShortShop; isNew: boolean }> {
    const shop = await shortShopRepository.findByCode(code);
    if (!shop) throw new HttpError(404, "このリンクは使えません。お店の LINE からもう一度開いてください。");
    const existing = await respondentService.getPrimaryRespondent(lineUserId).catch(() => null);
    const isNew = !existing;
    await respondentService.ensureRespondent(lineUserId, displayName);
    await shortTestRepository.ensureProfileRow(lineUserId);
    await userPointService.ensureRow(lineUserId);
    await shortShopRepository.addMember(shop.id, lineUserId, isNew);
    return { shop, isNew };
  },

  /** Hibi の公式アカウントの友だちか（プロフィールが取れれば友だち）。取れなければ友だち追加の URL も返す。 */
  async friendState(lineUserId: string): Promise<{ isFriend: boolean; addFriendUrl: string | null }> {
    const profile = await lineMessagingService.getProfile(lineUserId).catch(() => ({ displayName: null }));
    const isFriend = profile.displayName !== null;
    return { isFriend, addFriendUrl: isFriend ? null : await lineMessagingService.getAddFriendUrl() };
  },
};
