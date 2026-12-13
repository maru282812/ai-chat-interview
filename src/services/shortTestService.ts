import { jstDateString } from "../lib/dailyQueue";
import { HttpError } from "../lib/http";
import {
  type RightsStatus,
  type ShortCard,
  cleanParams,
  dateOrNull,
  itemUsable,
  rightsStatusOr,
  ageOn,
  buildFeed,
  checkRating,
  countInTarget,
  countTodayPaid,
  parseTarget,
  planRefill,
  SHORT_DAILY_CAP,
  SHORT_MIN_WATCH_MS,
} from "../lib/shortTest";
import { shopUnitsLeft, youtubeIdOf } from "../lib/shortShop";
import { shortShopRepository, shortTestRepository, type ShortTestItem } from "../repositories/shortTestRepository";
import { userPointService } from "./userPointService";
import { userRankService } from "./userRankService";

/**
 * ショート評価のサービス層（回答者側）。docs/spec-short-tests.md。
 * 回答者に返すのは動画・画像の URL と設問だけ。テスト名・企業・目的は返さない。
 */

export interface ShortFeedCard {
  type: "video" | "thumbnail";
  testId: string;
  question: string;
  isRepeat: boolean;
  rewardPoints: number;
  /** 常連になっているお店の質問なら、そのお店の名前（「○○ からの質問」と出す） */
  shopName: string | null;
  items: Array<{ id: string; mediaUrl: string; posterUrl: string | null; durationSec: number | null; youtubeId: string | null }>;
}

function jstMidnightIso(today: string): string {
  return new Date(`${today}T00:00:00+09:00`).toISOString();
}

/** お店のリンクから来た人に出す、そのお店の様子（残りの数・お礼） */
export interface ShopProgress {
  name: string;
  reward: string | null;
  left: number;
  rewardedAt: string | null;
}

export interface RewardShown {
  shopName: string;
  reward: string | null;
  rewardedAt: string;
}

export interface IntakeInput {
  source: string;
  sourceRef: string;
  title?: string;
  kind?: string;
  medium?: string;
  question?: string;
  target?: unknown;
  goalPerItem?: unknown;
  note?: string;
  /** このテストで比べるもの（例 hook_copy・actor_type・whole） */
  compare?: string;
  /** 権利。既定は yotto_original（動画づくりが作った検証動画）。reference は受けない */
  items?: Array<{ label?: string; url?: string; durationSec?: unknown; rightsStatus?: string; rightsUntil?: string; rightsNote?: string; params?: unknown }>;
}

let lastRefillAt = 0;

const DEFAULT_QUESTION = { video: "このまま続けて見たい？", thumbnail: "どっちを押したくなる？" } as const;

export const shortTestService = {
  async getFeed(
    lineUserId: string,
    shopId: string | null = null
  ): Promise<{ cards: ShortFeedCard[]; todayCount: number; todayPaid: number; dailyCap: number; minWatchMs: number; shop: ShopProgress | null }> {
    const today = jstDateString();
    const since = jstMidnightIso(today);
    await this.refillIfDue();
    const tests = await shortTestRepository.listActive();
    const testIds = tests.map((t) => t.id);
    const [allItems, profile, userRatings, todayCount, countRows, memberships] = await Promise.all([
      shortTestRepository.listItems(testIds),
      shortTestRepository.getProfile(lineUserId),
      shortTestRepository.listUserRatings(lineUserId, testIds),
      shortTestRepository.countUserRatingsSince(lineUserId, since),
      shortTestRepository.listCountRows(testIds),
      shortShopRepository.listMemberships(lineUserId),
    ]);
    // 使える期限を過ぎた候補は出さない（migration 126）
    const items = allItems.filter((i) => itemUsable(i, today));
    const itemCounts = countInTarget(tests, countRows);
    const todayPaid = countTodayPaid(tests, userRatings, since);
    const shopIds = new Set(memberships.map((m) => m.shop_id));
    const shopNames = new Map((await shortShopRepository.listByIds([...shopIds])).map((s) => [s.id, s]));

    const cards = buildFeed({ tests, items, userRatings, itemCounts, profile, todayJst: today, todayCount, todayPaid, rng: Math.random, shopIds });
    const testById = new Map(tests.map((t) => [t.id, t]));
    const itemById = new Map(items.map((i) => [i.id, i]));
    const view = (i: ShortTestItem) => ({
      id: i.id,
      mediaUrl: i.media_url,
      posterUrl: i.poster_url,
      durationSec: i.duration_sec,
      // YouTube の動画は埋め込みのプレーヤーで見せる（ID だけ渡す）
      youtubeId: youtubeIdOf(i.media_url),
    });

    const out: ShortFeedCard[] = [];
    for (const c of cards as ShortCard[]) {
      const t = testById.get(c.testId);
      if (!t) continue;
      const ids = c.type === "video" ? [c.itemId] : c.itemIds;
      const its = ids.map((id) => itemById.get(id)).filter((x): x is ShortTestItem => Boolean(x));
      if (its.length !== ids.length) continue;
      out.push({
        type: c.type,
        testId: t.id,
        question: t.question_text?.trim() || DEFAULT_QUESTION[t.kind],
        isRepeat: c.type === "video" ? c.isRepeat : false,
        rewardPoints: c.paid ? t.reward_points : 0,
        shopName: t.shop_id && shopIds.has(t.shop_id) ? (shopNames.get(t.shop_id)?.name ?? null) : null,
        items: its.map(view),
      });
    }

    let shop: ShopProgress | null = null;
    const mine = shopId ? memberships.find((m) => m.shop_id === shopId) : undefined;
    const s = shopId ? shopNames.get(shopId) : undefined;
    if (mine && s) {
      // お礼の数え上げはお店が上げた候補（ポイントあり）だけ。YouTube の動画（ポイントなし）は入れない
      const shopTests = tests.filter((t) => t.shop_id === s.id && t.reward_points > 0);
      shop = {
        name: s.name,
        reward: s.reward,
        left: shopUnitsLeft(shopTests, items, userRatings),
        rewardedAt: mine.rewarded_at,
      };
    }
    return { cards: out, todayCount, todayPaid, dailyCap: SHORT_DAILY_CAP, minWatchMs: SHORT_MIN_WATCH_MS, shop };
  },

  /**
   * 補充: 目標に届いたテストを終わりにし、目標に届いていない出しているテストが少なくなったら
   * 控え（queued）を古い順に出す。回答者の画面を開くたび・管理画面を開くたびに呼ぶが、1 分に 1 回まで。
   */
  async refillIfDue(force = false): Promise<{ closed: string[]; promoted: string[] }> {
    const now = Date.now();
    if (!force && now - lastRefillAt < 60_000) return { closed: [], promoted: [] };
    lastRefillAt = now;
    const tests = await shortTestRepository.listByStatus(["active", "queued"]);
    if (tests.length === 0) return { closed: [], promoted: [] };
    const ids = tests.map((t) => t.id);
    const [items, rows] = await Promise.all([shortTestRepository.listItems(ids), shortTestRepository.listCountRows(ids)]);
    const plan = planRefill(tests, items, countInTarget(tests, rows));
    await shortTestRepository.setStatusMany(plan.close, "closed", "active");
    await shortTestRepository.setStatusMany(plan.promote, "active", "queued");
    return { closed: plan.close, promoted: plan.promote };
  },

  /**
   * 補充の受け口（POST /api/short-tests/intake）。動画づくり（resto-sns studio）などが、
   * 広告の候補になる自前の動画を控えとして入れる。ファイルはこちらの Storage に写してから使う
   * （元の URL は期限つきでよい）。同じ source + sourceRef は二重に入れない。
   */
  async intake(input: IntakeInput): Promise<{ id: string; duplicate: boolean }> {
    const source = input.source.trim().slice(0, 40);
    const sourceRef = input.sourceRef.trim().slice(0, 200);
    if (!/^[a-z0-9_-]{2,40}$/.test(source) || !sourceRef) throw new HttpError(400, "source と sourceRef が要ります。");
    const kind = input.kind === "thumbnail" ? "thumbnail" : "video";
    const items = (input.items ?? []).slice(0, 8);
    if (items.length < (kind === "thumbnail" ? 2 : 1)) throw new HttpError(400, "候補が足りません。");
    const existing = await shortTestRepository.findBySource(source, sourceRef);
    if (existing) return { id: existing.id, duplicate: true };

    const copied: Array<{ label: string; media_url: string; duration_sec: number | null; rights_status: RightsStatus; rights_until: string | null; rights_note: string | null; params: Record<string, unknown> }> = [];
    const stamp = `${source}/${Date.now()}`;
    for (const [i, it] of items.entries()) {
      const url = String(it.url ?? "");
      if (!url.startsWith("https://")) throw new HttpError(400, "候補の URL は https にしてください。");
      const res = await fetch(url);
      if (!res.ok) throw new HttpError(502, `候補 ${i + 1} を取れませんでした（${res.status}）。`);
      const type = res.headers.get("content-type") ?? "";
      const ok = kind === "video" ? /^video\/(mp4|quicktime|webm)/.test(type) : /^image\/(jpeg|png|webp)/.test(type);
      if (!ok) throw new HttpError(400, `候補 ${i + 1} の形式が違います（${type || "不明"}）。`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 100 * 1024 * 1024) throw new HttpError(400, `候補 ${i + 1} が大きすぎます。`);
      const ext = type.includes("webm") ? "webm" : type.includes("quicktime") ? "mov" : type.includes("png") ? "png" : type.includes("webp") ? "webp" : kind === "video" ? "mp4" : "jpg";
      const publicUrl = await shortTestRepository.uploadFile(`${stamp}-${i + 1}.${ext}`, buf, type.split(";")[0] ?? type);
      const dur = Number(it.durationSec);
      const rights = rightsStatusOr(it.rightsStatus, "yotto_original");
      copied.push({
        label: String(it.label ?? `候補 ${i + 1}`).slice(0, 40),
        media_url: publicUrl,
        duration_sec: Number.isFinite(dur) && dur > 0 ? Math.min(600, dur) : null,
        // ポイント付きで出すので、参考（他人の動画）は受けない
        rights_status: rights === "reference" ? "yotto_original" : rights,
        rights_until: dateOrNull(it.rightsUntil),
        rights_note: it.rightsNote ? String(it.rightsNote).slice(0, 200) : null,
        params: cleanParams(it.params),
      });
    }

    const goal = Math.round(Number(input.goalPerItem));
    const test = await shortTestRepository.create({
      title: String(input.title ?? "").trim().slice(0, 80) || "補充の候補",
      kind,
      medium: (["instagram", "youtube", "tiktok", "other"] as const).find((m) => m === input.medium) ?? "instagram",
      question_text: input.question ? String(input.question).slice(0, 60) : null,
      target: parseTarget((input.target ?? {}) as Record<string, unknown>),
      goal_per_item: Number.isFinite(goal) && goal >= 1 ? Math.min(5000, goal) : 100,
      reward_points: 1,
      status: "queued",
      note: input.note ? String(input.note).slice(0, 500) : null,
      source,
      source_ref: sourceRef,
      compare: input.compare ? String(input.compare).trim().slice(0, 40) || null : null,
    });
    for (const [i, c] of copied.entries()) {
      await shortTestRepository.addItem({ test_id: test.id, poster_url: null, sort_order: i, ...c });
    }
    lastRefillAt = 0;
    return { id: test.id, duplicate: false };
  },

  /** 今出せるカードがあるか（案件一覧の入口を出すかどうか）。 */
  async hasCards(lineUserId: string): Promise<boolean> {
    const tests = await shortTestRepository.listActive();
    if (tests.length === 0) return false;
    const feed = await this.getFeed(lineUserId);
    return feed.cards.length > 0;
  },

  async rate(
    lineUserId: string,
    input: { testId: string; itemId: string; otherItemId: string | null; verdict: string; watchMs: number | null; isRepeat: boolean }
  ): Promise<{ pointsAwarded: number; todayCount: number; todayPaid: number; reward: RewardShown | null }> {
    const today = jstDateString();
    const since = jstMidnightIso(today);
    const test = await shortTestRepository.getById(input.testId).catch(() => null);
    const [items, profile, userRatings, todayCount] = await Promise.all([
      test ? shortTestRepository.listItems([test.id]) : Promise.resolve([] as ShortTestItem[]),
      shortTestRepository.getProfile(lineUserId),
      test ? shortTestRepository.listUserRatings(lineUserId, [test.id]) : Promise.resolve([]),
      shortTestRepository.countUserRatingsSince(lineUserId, since),
    ]);
    // 今日のポイント付きの数は、出しているテスト全部の評価から数える
    const activeTests = await shortTestRepository.listActive();
    const allMine = await shortTestRepository.listUserRatings(lineUserId, activeTests.map((t) => t.id));
    const todayPaid = countTodayPaid(activeTests, allMine, since);
    const memberships = await shortShopRepository.listMemberships(lineUserId);
    const shopIds = new Set(memberships.map((m) => m.shop_id));

    const check = checkRating({
      test,
      testItemIds: items.filter((i) => itemUsable(i, today)).map((i) => i.id),
      itemId: input.itemId,
      otherItemId: input.otherItemId,
      verdict: input.verdict,
      watchMs: input.watchMs,
      isRepeat: input.isRepeat,
      userRatings,
      profile,
      todayJst: today,
      todayCount,
      todayPaid,
      shopIds,
    });
    if (!check.ok) throw new HttpError(check.status, check.message);
    if (!test) throw new HttpError(404, "このテストは終わりました。");
    // 評価は user_profiles への FK。お店のリンクから来たばかりの人（プロフィール未入力）でも落ちないように
    await shortTestRepository.ensureProfileRow(lineUserId);

    const saved = await shortTestRepository.insertRating({
      test_id: test.id,
      item_id: input.itemId,
      other_item_id: check.otherItemId,
      line_user_id: lineUserId,
      verdict: input.verdict as "keep" | "skip" | "pick",
      watch_ms: input.watchMs,
      is_repeat: input.isRepeat,
      pair_key: check.pairKey,
      gender: profile.gender,
      age: ageOn(profile.birth_date, today),
      prefecture: profile.prefecture,
      via_shop: check.viaShop,
    });

    let pointsAwarded = 0;
    if (check.paid && test.reward_points > 0) {
      await userPointService.ensureRow(lineUserId);
      await userPointService.awardPoints({
        lineUserId,
        transactionType: "short_test",
        points: test.reward_points,
        reason: "ショート評価",
        referenceType: "short_test_rating",
        referenceId: saved.id,
        idempotencyKey: `short_test_rating:${saved.id}`,
      });
      pointsAwarded = test.reward_points;
    }
    await userRankService.syncRank(lineUserId);

    // お店の質問を全部答えたら、そのお店のお礼を出す（最初の 1 回の日時を残す）
    let reward: RewardShown | null = null;
    if (check.viaShop && test.shop_id && test.reward_points > 0) {
      const shopTests = activeTests.filter((t) => t.shop_id === test.shop_id && t.reward_points > 0);
      const shopItems = await shortTestRepository.listItems(shopTests.map((t) => t.id));
      const done = [...allMine.filter((r) => r.test_id !== test.id), ...userRatings, { test_id: test.id, pair_key: check.pairKey, is_repeat: input.isRepeat }];
      if (shopUnitsLeft(shopTests, shopItems, done) === 0) {
        const [shop] = await shortShopRepository.listByIds([test.shop_id]);
        const marked = await shortShopRepository.markRewarded(test.shop_id, lineUserId);
        const member = marked ? null : await shortShopRepository.getMembership(test.shop_id, lineUserId);
        const at = marked ?? member?.rewarded_at ?? null;
        if (shop && at) reward = { shopName: shop.name, reward: shop.reward, rewardedAt: at };
      }
    }
    return { pointsAwarded, todayCount: todayCount + 1, todayPaid: todayPaid + (check.paid ? 1 : 0), reward };
  },
};
