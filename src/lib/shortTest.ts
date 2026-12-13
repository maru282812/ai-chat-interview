/**
 * shortTest.ts — ショート評価（動画・サムネの判定）の純関数。DB には触らない。
 * docs/spec-short-tests.md。
 *
 * - 誰に出すか（見てほしい人の条件と年齢）
 * - 今この人に出すカード（未評価・目標未達・1 日の上限・ぶれ確認の 2 回目）
 * - 評価を受け付けてよいか（サーバー権威）
 * - 結果の集計（見る秒数が短すぎる評価と、2 回目で答えが変わった人を外す）
 */

export type ShortTestKind = "video" | "thumbnail";
export type ShortTestMedium = "instagram" | "youtube" | "tiktok" | "other";
export type ShortTestStatus = "draft" | "queued" | "active" | "paused" | "closed";
export type ShortVerdict = "keep" | "skip" | "pick";

export interface ShortTarget {
  genders?: string[] | null;
  age_min?: number | null;
  age_max?: number | null;
  prefectures?: string[] | null;
}

export interface ShortTestLike {
  id: string;
  kind: ShortTestKind;
  status: ShortTestStatus;
  target: ShortTarget | null;
  goal_per_item: number;
  reward_points: number;
  /** お店（ミセトモ）のテスト。あるときは「そのお店の常連（short_shop_members）」が見てほしい人。 */
  shop_id?: string | null;
}

export interface ShortItemLike {
  id: string;
  test_id: string;
  duration_sec: number | null;
  sort_order: number;
}

export interface ShortRatingLike {
  test_id: string;
  item_id: string;
  other_item_id: string | null;
  line_user_id: string;
  verdict: ShortVerdict;
  watch_ms: number | null;
  is_repeat: boolean;
  pair_key: string;
  gender: string | null;
  age: number | null;
  prefecture: string | null;
  /** 評価したとき、その人がテストのお店の常連だったか（お店のテストの集計の切り口） */
  via_shop?: boolean;
  created_at: string;
}

export interface ShortProfile {
  gender: string | null;
  birth_date: string | null;
  prefecture: string | null;
}

/** 1 人 1 日にポイントが付く評価の上限。15 秒の動画で約 8 分。 */
export const SHORT_DAILY_CAP = 30;

/** 1 回の読み込みで返すカードの数。 */
export const SHORT_BATCH = 10;
/** 2 回目（ぶれ確認）を出すのは、そのテストで何本評価した後か。 */
export const SHORT_REPEAT_AFTER = 3;
/** 評価ボタンが押せるようになるまで見る時間（短い動画は最後まで）。 */
export const SHORT_MIN_WATCH_MS = 2000;

export const MEDIUM_LABELS: Record<ShortTestMedium, string> = {
  instagram: "Instagram リール",
  youtube: "YouTube ショート",
  tiktok: "TikTok",
  other: "そのほか",
};

/** 誕生日から満年齢（基準日は JST の日付文字列 YYYY-MM-DD）。 */
export function ageOn(birthDate: string | null, todayJst: string): number | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}/.test(birthDate)) return null;
  const [by = 0, bm = 0, bd = 0] = birthDate.slice(0, 10).split("-").map(Number);
  const [ty = 0, tm = 0, td = 0] = todayJst.slice(0, 10).split("-").map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/** 見てほしい人の条件に合うか。条件が空なら誰でも合う。条件があるのに属性が無い人は外す。 */
export function matchesTarget(target: ShortTarget | null, profile: ShortProfile, todayJst: string): boolean {
  const t = target ?? {};
  if (Array.isArray(t.genders) && t.genders.length > 0) {
    if (!profile.gender || !t.genders.includes(profile.gender)) return false;
  }
  const hasMin = typeof t.age_min === "number";
  const hasMax = typeof t.age_max === "number";
  if (hasMin || hasMax) {
    const age = ageOn(profile.birth_date, todayJst);
    if (age === null) return false;
    if (hasMin && age < (t.age_min as number)) return false;
    if (hasMax && age > (t.age_max as number)) return false;
  }
  if (Array.isArray(t.prefectures) && t.prefectures.length > 0) {
    if (!profile.prefecture || !t.prefectures.includes(profile.prefecture)) return false;
  }
  return true;
}

/** 評価に焼き付けた属性（性別・年齢・都道府県）が条件に合うか。集計と数のしぼりに使う。 */
export function matchesSnapshot(
  target: ShortTarget | null,
  snap: { gender: string | null; age: number | null; prefecture: string | null }
): boolean {
  const t = target ?? {};
  if (Array.isArray(t.genders) && t.genders.length > 0 && (!snap.gender || !t.genders.includes(snap.gender))) return false;
  if (typeof t.age_min === "number" && (snap.age === null || snap.age < t.age_min)) return false;
  if (typeof t.age_max === "number" && (snap.age === null || snap.age > t.age_max)) return false;
  if (Array.isArray(t.prefectures) && t.prefectures.length > 0 && (!snap.prefecture || !t.prefectures.includes(snap.prefecture))) return false;
  return true;
}

/** この人がこのテストの「見てほしい人」か。お店のテストはそのお店の常連だけ、ほかは属性の条件。 */
export function userInTarget(
  test: Pick<ShortTestLike, "target" | "shop_id">,
  profile: ShortProfile,
  todayJst: string,
  shopIds: ReadonlySet<string> = new Set()
): boolean {
  if (test.shop_id) return shopIds.has(test.shop_id);
  return matchesTarget(test.target, profile, todayJst);
}

/** 評価 1 件が「見てほしい人」のものか。お店のテストは常連の評価（via_shop）、ほかは焼き付けた属性。 */
export function rowInTarget(
  test: Pick<ShortTestLike, "target" | "shop_id"> | undefined,
  row: { gender: string | null; age: number | null; prefecture: string | null; via_shop?: boolean }
): boolean {
  if (!test) return false;
  if (test.shop_id) return row.via_shop === true;
  return matchesSnapshot(test.target, row);
}

/** 候補ごとの「条件に合う人の」評価の数（2 回目は数えない）。目標に届いたかの判定に使う。 */
export function countInTarget(
  tests: Array<Pick<ShortTestLike, "id" | "target" | "shop_id">>,
  rows: Array<{ test_id: string; item_id: string; other_item_id: string | null; is_repeat: boolean; gender: string | null; age: number | null; prefecture: string | null; via_shop?: boolean }>
): Map<string, number> {
  const testById = new Map(tests.map((t) => [t.id, t]));
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.is_repeat) continue;
    if (!rowInTarget(testById.get(r.test_id), r)) continue;
    counts.set(r.item_id, (counts.get(r.item_id) ?? 0) + 1);
    if (r.other_item_id) counts.set(r.other_item_id, (counts.get(r.other_item_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * 今日のポイント付きの評価の数（今日の評価のうち、そのテストの条件に合っていたもの）。
 * ポイントの無いテスト（reward_points = 0。YouTube の動画など）は数えない。
 */
export function countTodayPaid(
  tests: Array<Pick<ShortTestLike, "id" | "target" | "shop_id"> & { reward_points?: number }>,
  userRatings: ShortRatingLike[],
  sinceIso: string
): number {
  const testById = new Map(tests.map((t) => [t.id, t]));
  return userRatings.filter((r) => {
    const t = testById.get(r.test_id);
    return r.created_at >= sinceIso && rowInTarget(t, r) && (t?.reward_points ?? 1) > 0;
  }).length;
}

/** サムネの 2 枚の組み合わせを、並び順によらず 1 つに決める鍵。 */
export function pairKeyOf(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** paid = 見てほしい人の条件に合う（ポイントが付く）カード。合わない人にもポイントなしで出す。 */
export type ShortCard =
  | { type: "video"; testId: string; itemId: string; isRepeat: boolean; paid: boolean }
  | { type: "thumbnail"; testId: string; itemIds: [string, string]; paid: boolean };

/** 0〜1 の乱数を返す関数。テストでは固定値を渡す。 */
export type Rng = () => number;

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

/**
 * 今この人に出すカード。条件に合うテストを先に、合わないテストはポイントなしで後ろに出す。
 * - 動画: まだ評価していない候補（条件に合う人には、集まった数が目標に届いていないものだけ）
 * - 動画の 2 回目: 条件に合うテストで SHORT_REPEAT_AFTER 本以上評価し、2 回目がまだなら 1 本だけ
 * - サムネ: まだ比べていない 2 枚の組み合わせ
 * - ポイント付きは今日の残り（SHORT_DAILY_CAP − todayPaid）まで。ポイントなしの判定に上限はない（1 回 SHORT_BATCH 枚ずつ）
 */
export function buildFeed(input: {
  tests: ShortTestLike[];
  items: ShortItemLike[];
  userRatings: ShortRatingLike[];
  itemCounts: Map<string, number>;
  profile: ShortProfile;
  todayJst: string;
  todayCount: number;
  todayPaid: number;
  rng: Rng;
  /** この人が常連になっているお店（short_shops.id） */
  shopIds?: ReadonlySet<string>;
}): ShortCard[] {
  const { tests, items, userRatings, itemCounts, profile, todayJst, todayPaid, rng } = input;
  const shopIds = input.shopIds ?? new Set<string>();
  const room = SHORT_BATCH;
  let paidRoom = Math.max(0, SHORT_DAILY_CAP - todayPaid);
  const noReward = new Set(tests.filter((t) => t.reward_points <= 0).map((t) => t.id));

  const itemsByTest = new Map<string, ShortItemLike[]>();
  for (const it of items) {
    const list = itemsByTest.get(it.test_id) ?? [];
    list.push(it);
    itemsByTest.set(it.test_id, list);
  }

  const fromShop: ShortCard[] = [];
  const targeted: ShortCard[] = [];
  const open: ShortCard[] = [];
  const repeats: ShortCard[] = [];

  for (const test of tests) {
    if (test.status !== "active") continue;
    const inTarget = userInTarget(test, profile, todayJst, shopIds);
    const list = (itemsByTest.get(test.id) ?? []).slice().sort((a, b) => a.sort_order - b.sort_order);
    const mine = userRatings.filter((r) => r.test_id === test.id);
    const doneKeys = new Set(mine.filter((r) => !r.is_repeat).map((r) => r.pair_key));
    const under = (id: string) => (itemCounts.get(id) ?? 0) < test.goal_per_item;
    // 常連になっているお店のテストを一番先に（お店の「どっちがいい？」から来た人がすぐ答えられる）
    const bucket = inTarget ? (test.shop_id ? fromShop : targeted) : open;

    if (test.kind === "video") {
      for (const it of list) {
        if (doneKeys.has(it.id)) continue;
        if (inTarget && !under(it.id)) continue;
        bucket.push({ type: "video", testId: test.id, itemId: it.id, isRepeat: false, paid: inTarget });
      }
      if (inTarget) {
        const originals = mine.filter((r) => !r.is_repeat);
        const hasRepeat = mine.some((r) => r.is_repeat);
        if (!hasRepeat && originals.length >= SHORT_REPEAT_AFTER) {
          const first = originals.slice().sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
          if (first) repeats.push({ type: "video", testId: test.id, itemId: first.item_id, isRepeat: true, paid: true });
        }
      }
    } else {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = (list[i] as ShortItemLike).id;
          const b = (list[j] as ShortItemLike).id;
          if (doneKeys.has(pairKeyOf(a, b))) continue;
          if (inTarget && !under(a) && !under(b)) continue;
          const order: [string, string] = rng() < 0.5 ? [a, b] : [b, a];
          bucket.push({ type: "thumbnail", testId: test.id, itemIds: order, paid: inTarget });
        }
      }
    }
  }

  // 条件に合う分（ポイント付き）を先に。今日のポイントの残りを超えた分はポイントなしにする。
  const out: ShortCard[] = [];
  for (const c of [...shuffle(fromShop, rng), ...shuffle(targeted, rng)]) {
    if (out.length >= room) break;
    // ポイントの無いテスト（YouTube の動画など）は、今日のポイントの残りを使わない
    if (noReward.has(c.testId)) out.push(c);
    else if (paidRoom > 0) { out.push(c); paidRoom -= 1; } else { out.push({ ...c, paid: false }); }
  }
  for (const r of repeats) {
    if (out.length >= room || paidRoom <= 0) break;
    out.push(r);
    paidRoom -= 1;
  }
  for (const c of shuffle(open, rng)) {
    if (out.length >= room) break;
    out.push(c);
  }
  return out;
}

export type RateCheck =
  | { ok: true; pairKey: string; otherItemId: string | null; paid: boolean; viaShop: boolean }
  | { ok: false; status: number; message: string };

/**
 * 評価を受け付けてよいか。所有者・重複・上限をサーバーで決める。
 * 条件に合わない人も受け付ける（paid = false・ポイントなし）。ポイントは条件に合い、今日の上限内のときだけ。
 * 2 回目（isRepeat）は、条件に合う人で、元の評価があり、そのテストでまだ 2 回目が無いときだけ。
 */
export function checkRating(input: {
  test: ShortTestLike | null;
  testItemIds: string[];
  itemId: string;
  otherItemId: string | null;
  verdict: string;
  watchMs: number | null;
  isRepeat: boolean;
  userRatings: ShortRatingLike[];
  profile: ShortProfile;
  todayJst: string;
  todayCount: number;
  todayPaid: number;
  shopIds?: ReadonlySet<string>;
}): RateCheck {
  const { test, testItemIds, itemId, otherItemId, verdict, watchMs, isRepeat, userRatings, profile, todayJst, todayPaid } = input;
  if (!test || test.status !== "active") return { ok: false, status: 404, message: "このテストは終わりました。" };
  if (!testItemIds.includes(itemId)) return { ok: false, status: 404, message: "見つかりません。" };
  const inTarget = userInTarget(test, profile, todayJst, input.shopIds);
  const paid = inTarget && todayPaid < SHORT_DAILY_CAP;
  const viaShop = Boolean(test.shop_id) && inTarget;

  const mine = userRatings.filter((r) => r.test_id === test.id);

  if (test.kind === "video") {
    if (verdict !== "keep" && verdict !== "skip") return { ok: false, status: 400, message: "評価が不正です。" };
    if (otherItemId) return { ok: false, status: 400, message: "評価が不正です。" };
    if (watchMs === null || watchMs < 1000) return { ok: false, status: 400, message: "もう少し見てから押してください。" };
    const original = mine.find((r) => !r.is_repeat && r.item_id === itemId);
    if (isRepeat) {
      if (!inTarget) return { ok: false, status: 409, message: "この評価は受け付けられません。" };
      if (!original) return { ok: false, status: 409, message: "この評価は受け付けられません。" };
      if (mine.some((r) => r.is_repeat)) return { ok: false, status: 409, message: "評価済みです。" };
    } else if (original) {
      return { ok: false, status: 409, message: "評価済みです。" };
    }
    return { ok: true, pairKey: itemId, otherItemId: null, paid, viaShop };
  }

  if (verdict !== "pick") return { ok: false, status: 400, message: "評価が不正です。" };
  if (isRepeat) return { ok: false, status: 400, message: "評価が不正です。" };
  if (!otherItemId || otherItemId === itemId || !testItemIds.includes(otherItemId)) {
    return { ok: false, status: 400, message: "評価が不正です。" };
  }
  const key = pairKeyOf(itemId, otherItemId);
  if (mine.some((r) => !r.is_repeat && r.pair_key === key)) return { ok: false, status: 409, message: "評価済みです。" };
  return { ok: true, pairKey: key, otherItemId, paid, viaShop };
}

/** この評価は「見る秒数が短すぎる」か（動画のみ）。3 秒未満、かつ動画の半分未満。 */
export function isLowAttention(watchMs: number | null, durationSec: number | null): boolean {
  if (watchMs === null) return true;
  const half = typeof durationSec === "number" && durationSec > 0 ? durationSec * 500 : 3000;
  return watchMs < Math.min(3000, half);
}

/** 2 回目で答えが変わった人（テストごと）。その人の評価はそのテストの集計から外す。 */
export function inconsistentUsers(ratings: ShortRatingLike[]): Set<string> {
  const out = new Set<string>();
  const firstByUserItem = new Map<string, ShortVerdict>();
  for (const r of ratings) if (!r.is_repeat) firstByUserItem.set(`${r.line_user_id}|${r.item_id}`, r.verdict);
  for (const r of ratings) {
    if (!r.is_repeat) continue;
    const first = firstByUserItem.get(`${r.line_user_id}|${r.item_id}`);
    if (first && first !== r.verdict) out.add(r.line_user_id);
  }
  return out;
}

export function ageBand(age: number | null): string {
  if (age === null) return "不明";
  if (age < 20) return "10代";
  if (age >= 60) return "60代〜";
  return `${Math.floor(age / 10) * 10}代`;
}

export const GENDER_LABELS: Record<string, string> = {
  female: "女性",
  male: "男性",
  other: "そのほか",
  prefer_not_to_say: "答えない",
};

export interface ShortItemResult {
  itemId: string;
  /** 集計に使った評価の数（動画: 評価の数 / サムネ: 出た回数） */
  n: number;
  /** 動画: 続けて見たい率 / サムネ: 選ばれた率（0〜1）。n=0 は null */
  rate: number | null;
  /** 動画: 平均の見た秒数 */
  avgWatchSec: number | null;
  /** 切り口ごとの率（年代・性別） */
  byAge: Record<string, { n: number; rate: number }>;
  byGender: Record<string, { n: number; rate: number }>;
  byPrefecture: Record<string, { n: number; rate: number }>;
  /** 率のぶれの幅（Wilson の 95%）。n=0 は null */
  ci: [number, number] | null;
  /** 集計に使った「当たり」の数（見たい / 選ばれた） */
  hit: number;
}

export interface ShortResult {
  /** 見てほしい人（条件に合う人）の結果 */
  items: ShortItemResult[];
  /** 条件に合わない人（ポイントなしで判定した人）の結果。参考 */
  others: ShortItemResult[];
  othersUsed: number;
  total: number;
  used: number;
  droppedLowAttention: number;
  droppedInconsistent: number;
  /** どの動画にも同じ答えしかしない人（見ずに押している）の評価 */
  droppedStraight: number;
  people: number;
}

function addTo(map: Record<string, { n: number; hit: number }>, key: string, hit: boolean) {
  const cur = map[key] ?? { n: 0, hit: 0 };
  cur.n += 1;
  if (hit) cur.hit += 1;
  map[key] = cur;
}

function toRates(map: Record<string, { n: number; hit: number }>): Record<string, { n: number; rate: number }> {
  const out: Record<string, { n: number; rate: number }> = {};
  for (const [k, v] of Object.entries(map)) out[k] = { n: v.n, rate: v.n > 0 ? v.hit / v.n : 0 };
  return out;
}

function summarize(kind: ShortTestKind, items: ShortItemLike[], used: ShortRatingLike[]): ShortItemResult[] {
  const acc = new Map<string, { n: number; hit: number; watch: number; watchN: number; age: Record<string, { n: number; hit: number }>; gender: Record<string, { n: number; hit: number }>; pref: Record<string, { n: number; hit: number }> }>();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a) { a = { n: 0, hit: 0, watch: 0, watchN: 0, age: {}, gender: {}, pref: {} }; acc.set(id, a); }
    return a;
  };
  const count = (id: string, hit: boolean, r: ShortRatingLike) => {
    const a = get(id);
    a.n += 1;
    if (hit) a.hit += 1;
    addTo(a.age, ageBand(r.age), hit);
    addTo(a.gender, GENDER_LABELS[r.gender ?? ""] ?? "不明", hit);
    addTo(a.pref, r.prefecture || "不明", hit);
  };
  for (const r of used) {
    if (kind === "video") {
      count(r.item_id, r.verdict === "keep", r);
      if (typeof r.watch_ms === "number") { const a = get(r.item_id); a.watch += r.watch_ms; a.watchN += 1; }
    } else {
      count(r.item_id, true, r);
      if (r.other_item_id) count(r.other_item_id, false, r);
    }
  }
  return items.slice().sort((a, b) => a.sort_order - b.sort_order).map((it) => {
    const a = acc.get(it.id);
    return {
      itemId: it.id,
      n: a?.n ?? 0,
      rate: a && a.n > 0 ? a.hit / a.n : null,
      avgWatchSec: a && a.watchN > 0 ? Math.round(a.watch / a.watchN / 100) / 10 : null,
      byAge: toRates(a?.age ?? {}),
      byGender: toRates(a?.gender ?? {}),
      byPrefecture: toRates(a?.pref ?? {}),
      ci: a && a.n > 0 ? wilson(a.hit, a.n) : null,
      hit: a?.hit ?? 0,
    };
  });
}

/**
 * 結果の集計。2 回目の評価そのものは数えない（ぶれの判定だけに使う）。
 * 見てほしい人（評価時の属性が条件に合う人）と、それ以外（ポイントなしで判定した人）を分ける。
 */
export function aggregate(
  kind: ShortTestKind,
  items: ShortItemLike[],
  ratings: ShortRatingLike[],
  target: ShortTarget | null = null,
  shopId: string | null = null,
  straight: Set<string> = new Set()
): ShortResult {
  const bad = inconsistentUsers(ratings);
  const durations = new Map(items.map((i) => [i.id, i.duration_sec]));
  const originals = ratings.filter((r) => !r.is_repeat);
  let droppedLow = 0;
  let droppedInc = 0;
  let droppedStraight = 0;
  const used: ShortRatingLike[] = [];
  const others: ShortRatingLike[] = [];
  for (const r of originals) {
    if (bad.has(r.line_user_id)) { droppedInc += 1; continue; }
    if (straight.has(r.line_user_id)) { droppedStraight += 1; continue; }
    if (kind === "video" && isLowAttention(r.watch_ms, durations.get(r.item_id) ?? null)) { droppedLow += 1; continue; }
    if (rowInTarget({ target, shop_id: shopId }, r)) used.push(r); else others.push(r);
  }
  return {
    items: summarize(kind, items, used),
    others: summarize(kind, items, others),
    othersUsed: others.length,
    total: originals.length,
    used: used.length,
    droppedLowAttention: droppedLow,
    droppedInconsistent: droppedInc,
    droppedStraight,
    people: new Set(used.map((r) => r.line_user_id)).size,
  };
}

/** 管理画面のフォームから見てほしい人の条件を作る。 */
export function parseTarget(body: Record<string, unknown>): ShortTarget {
  const list = (v: unknown): string[] => {
    const arr = Array.isArray(v) ? v : typeof v === "string" && v ? [v] : [];
    return arr.map((x) => String(x).trim()).filter(Boolean).slice(0, 60);
  };
  const num = (v: unknown): number | null => {
    const n = Number(v);
    return v === "" || v === undefined || v === null || !Number.isFinite(n) ? null : Math.max(0, Math.min(120, Math.round(n)));
  };
  const genders = list(body.genders).filter((g) => g in GENDER_LABELS);
  const prefectures = list(body.prefectures);
  return {
    genders: genders.length ? genders : null,
    age_min: num(body.age_min),
    age_max: num(body.age_max),
    prefectures: prefectures.length ? prefectures : null,
  };
}

/** 見積もり: 原価（円）= 評価数 × ポイント × 1.2（外す分）。 */
export function estimateCost(kind: ShortTestKind, itemCount: number, goalPerItem: number, rewardPoints: number): { ratings: number; yen: number } {
  const ratings = kind === "video"
    ? itemCount * goalPerItem
    // サムネは 1 回の比較で 2 枚に数が入る
    : Math.ceil((itemCount * goalPerItem) / 2);
  return { ratings, yen: Math.round(ratings * rewardPoints * 1.2) };
}

/** 出しているテストのうち、目標に届いていないものがこの数より少なくなったら控えから補充する。 */
export const SHORT_MIN_OPEN = 2;

/**
 * 補充の計画（純関数）。
 * - close: 出しているテストで、全部の候補が目標（条件に合う人の評価数）に届いたもの
 * - promote: 控え（queued）を古い順に、目標に届いていない出しているテストが SHORT_MIN_OPEN 本になるまで
 */
export function planRefill(
  tests: Array<Pick<ShortTestLike, "id" | "status" | "goal_per_item" | "shop_id"> & { created_at: string }>,
  items: Array<Pick<ShortItemLike, "id" | "test_id">>,
  itemCounts: Map<string, number>
): { close: string[]; promote: string[] } {
  const itemsByTest = new Map<string, string[]>();
  for (const it of items) itemsByTest.set(it.test_id, [...(itemsByTest.get(it.test_id) ?? []), it.id]);
  const close: string[] = [];
  let open = 0;
  for (const t of tests) {
    if (t.status !== "active") continue;
    const ids = itemsByTest.get(t.id) ?? [];
    const done = ids.length > 0 && ids.every((id) => (itemCounts.get(id) ?? 0) >= t.goal_per_item);
    // お店のテストはそのお店の常連向けなので、補充の「出している本数」には数えない
    if (done) close.push(t.id); else if (!t.shop_id) open += 1;
  }
  const queued = tests
    .filter((t) => t.status === "queued" && (itemsByTest.get(t.id)?.length ?? 0) > 0)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const promote = queued.slice(0, Math.max(0, SHORT_MIN_OPEN - open)).map((t) => t.id);
  return { close, promote };
}

// ─── 権利・期限・設計図（Phase 1、migration 126） ──────────────────────
export const RIGHTS_STATUSES = ["own", "licensed", "yotto_original", "reference"] as const;
export type RightsStatus = (typeof RIGHTS_STATUSES)[number];
export const RIGHTS_LABELS: Record<RightsStatus, string> = {
  own: "依頼主のもの",
  licensed: "許諾あり",
  yotto_original: "YOTTO 制作",
  reference: "参考（ポイントなし）",
};

export function rightsStatusOr(v: unknown, fallback: RightsStatus = "own"): RightsStatus {
  return (RIGHTS_STATUSES as readonly string[]).includes(String(v)) ? (v as RightsStatus) : fallback;
}

/** YYYY-MM-DD なら返す。空・不正は null（期限なし）。 */
export function dateOrNull(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

/** 回答者に出してよい候補か。期限（日本時間のその日まで）を過ぎたら出さない。 */
export function itemUsable(item: { rights_until?: string | null }, todayJst: string): boolean {
  return !item.rights_until || item.rights_until >= todayJst;
}

/**
 * 動画設計図の項目。動画づくり（別プロジェクト）からそのまま入れられる形。
 * 知らないキーは捨てる。文字は 200 字まで、message_order は 8 個まで。
 */
export const PARAM_KEYS = [
  "blueprint_id",
  "variant_id",
  "industry",
  "objective",
  "hook_type",
  "hook_copy",
  "actor_type",
  "visual_style",
  "offer",
  "cta",
  "brand_name",
  "test_variable",
] as const;
export const PARAM_LABELS: Record<(typeof PARAM_KEYS)[number] | "message_order" | "duration_sec", string> = {
  blueprint_id: "設計図",
  variant_id: "案",
  industry: "業種",
  objective: "目的",
  hook_type: "冒頭の型",
  hook_copy: "冒頭のセリフ",
  actor_type: "人物",
  visual_style: "見た目",
  offer: "オファー",
  cta: "CTA",
  brand_name: "ブランド",
  test_variable: "比べるもの",
  message_order: "構成",
  duration_sec: "尺",
};

export function cleanParams(raw: unknown): Record<string, string | number | string[]> {
  const out: Record<string, string | number | string[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of PARAM_KEYS) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  const order = r.message_order;
  const list = Array.isArray(order) ? order : typeof order === "string" ? order.split(/[→>,、\s]+/) : [];
  const cleaned = list.map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 8);
  if (cleaned.length) out.message_order = cleaned;
  const dur = Number(r.duration_sec);
  if (Number.isFinite(dur) && dur > 0 && dur <= 600) out.duration_sec = Math.round(dur * 10) / 10;
  return out;
}

/** CSV の 1 マス。=+-@ で始まる値は式にされないよう ' を前に付ける。 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 評価の CSV。LINE の ID は出さず、テストの中での通し番号（回答者 1, 2…）にする。BOM 付き（Excel で文字化けしない）。 */
export function ratingsCsv(
  test: { kind: ShortTestKind; compare?: string | null },
  items: Array<{ id: string; label: string; duration_sec: number | null; rights_status?: string; params?: Record<string, unknown> }>,
  ratings: Array<ShortRatingLike & { created_at: string }>
): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const people = new Map<string, number>();
  const paramKeys = [...PARAM_KEYS, "message_order"] as const;
  const head = [
    "回答者", "候補", "比べた相手", "答え", "見た秒数", "動画の秒数", "見た割合", "2回目", "お店から",
    "性別", "年齢", "都道府県", "日時", "権利", "比べるもの",
    ...paramKeys.map((k) => PARAM_LABELS[k]),
  ];
  const lines = [head.map(csvCell).join(",")];
  for (const r of ratings) {
    if (!people.has(r.line_user_id)) people.set(r.line_user_id, people.size + 1);
    const it = byId.get(r.item_id);
    const other = r.other_item_id ? byId.get(r.other_item_id) : undefined;
    const sec = r.watch_ms === null || r.watch_ms === undefined ? null : Math.round(r.watch_ms / 100) / 10;
    const dur = it?.duration_sec ?? null;
    const ratio = sec !== null && dur ? Math.min(1, Math.round((sec / dur) * 100) / 100) : null;
    const verdict = r.verdict === "keep" ? "見たい" : r.verdict === "skip" ? "飛ばす" : "選んだ";
    const at = new Date(new Date(r.created_at).getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
    const p = (it?.params ?? {}) as Record<string, unknown>;
    lines.push(
      [
        people.get(r.line_user_id), it?.label ?? r.item_id, other?.label ?? "", verdict, sec, dur, ratio,
        r.is_repeat ? "1" : "", r.via_shop ? "1" : "", r.gender ?? "", r.age ?? "", r.prefecture ?? "", at,
        it?.rights_status ?? "", test.compare ?? "",
        ...paramKeys.map((k) => (Array.isArray(p[k]) ? (p[k] as unknown[]).join("→") : (p[k] as string | undefined) ?? "")),
      ].map(csvCell).join(",")
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

// ─── Phase 2: 差があると言えるか・比べるものごと・見ずに押す人 ──────────────

/** 率の 95% のぶれの幅（Wilson）。少ない数でも 0〜1 をはみ出さない。 */
export function wilson(hit: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 1];
  const p = hit / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** 2 つの率の差の z（合わせた率で割る 2 標本の比率の検定）。 */
export function twoPropZ(h1: number, n1: number, h2: number, n2: number): number {
  if (n1 <= 0 || n2 <= 0) return 0;
  const p = (h1 + h2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se === 0 ? 0 : (h1 / n1 - h2 / n2) / se;
}

/** 1 位と 2 位の差の読み。最低この数ずつ集まるまでは判定しない。 */
export const SHORT_MIN_FOR_VERDICT = 20;

export type ShortVerdictRead =
  | { state: "none" }
  | { state: "need_more"; leaderId: string; needEach: number }
  | { state: "sure"; leaderId: string; runnerId: string; diff: number }
  | { state: "unsure"; leaderId: string; runnerId: string; diff: number; needEach: number };

/**
 * 結果の読み。1 位と 2 位の差が 95% で言えるか。
 * 言えないときは、今の率のまま集めたら 1 候補あたり何件で言えそうか（needEach）も出す（目安）。
 */
export function readResult(results: Array<Pick<ShortItemResult, "itemId" | "n" | "hit" | "rate">>): ShortVerdictRead {
  const ranked = results.filter((r) => r.n > 0 && r.rate !== null).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));
  const top = ranked[0];
  if (!top) return { state: "none" };
  const second = ranked[1];
  if (!second) return { state: "none" };
  if (top.n < SHORT_MIN_FOR_VERDICT || second.n < SHORT_MIN_FOR_VERDICT) {
    return { state: "need_more", leaderId: top.itemId, needEach: SHORT_MIN_FOR_VERDICT };
  }
  const diff = (top.rate ?? 0) - (second.rate ?? 0);
  const z = twoPropZ(top.hit, top.n, second.hit, second.n);
  if (z >= 1.96) return { state: "sure", leaderId: top.itemId, runnerId: second.itemId, diff };
  // 同じ率のまま n を増やすと z は √n に比例して伸びる
  const n = Math.min(top.n, second.n);
  const needEach = z > 0 ? Math.min(100000, Math.ceil(n * (1.96 / z) ** 2)) : Number.POSITIVE_INFINITY;
  return { state: "unsure", leaderId: top.itemId, runnerId: second.itemId, diff, needEach: Number.isFinite(needEach) ? needEach : 0 };
}

/**
 * 比べるもの（設計図の項目）ごとにまとめる。例: compare = hook_copy なら、冒頭のセリフが同じ候補を足し合わせる。
 * 項目が入っていない候補は「（なし）」。値が 1 種類しかなければ null（まとめる意味がない）。
 */
export function groupByParam(
  items: Array<{ id: string; params?: Record<string, unknown> | null }>,
  results: Array<Pick<ShortItemResult, "itemId" | "n" | "hit">>,
  key: string
): Array<{ value: string; itemIds: string[]; n: number; hit: number; rate: number | null; ci: [number, number] | null }> | null {
  const byId = new Map(results.map((r) => [r.itemId, r]));
  const groups = new Map<string, { itemIds: string[]; n: number; hit: number }>();
  for (const it of items) {
    const raw = it.params?.[key];
    const value = Array.isArray(raw) ? raw.join("→") : raw === undefined || raw === null || raw === "" ? "（なし）" : String(raw);
    const g = groups.get(value) ?? { itemIds: [], n: 0, hit: 0 };
    const r = byId.get(it.id);
    g.itemIds.push(it.id);
    g.n += r?.n ?? 0;
    g.hit += r?.hit ?? 0;
    groups.set(value, g);
  }
  if (groups.size < 2) return null;
  return [...groups.entries()].map(([value, g]) => ({
    value,
    itemIds: g.itemIds,
    n: g.n,
    hit: g.hit,
    rate: g.n > 0 ? g.hit / g.n : null,
    ci: g.n > 0 ? wilson(g.hit, g.n) : null,
  }));
}

/** 見ずに押している人を見分けるのに要る、動画の評価の数（直近 30 日・全部のテスト） */
export const SHORT_STRAIGHT_MIN = 12;

/**
 * どの動画にも同じ答え（全部「見たい」か全部「飛ばす」）しかしない人。
 * 直近の動画の評価が SHORT_STRAIGHT_MIN 件以上あって、全部同じなら外す。
 * 少ない人は判定しない（新しい人を不利にしない）。2 回目の評価は数えない。
 */
export function straightLiners(history: Array<Pick<ShortRatingLike, "line_user_id" | "verdict" | "is_repeat">>): Set<string> {
  const acc = new Map<string, { n: number; keep: number }>();
  for (const r of history) {
    if (r.is_repeat || (r.verdict !== "keep" && r.verdict !== "skip")) continue;
    const a = acc.get(r.line_user_id) ?? { n: 0, keep: 0 };
    a.n += 1;
    if (r.verdict === "keep") a.keep += 1;
    acc.set(r.line_user_id, a);
  }
  const out = new Set<string>();
  for (const [u, a] of acc) if (a.n >= SHORT_STRAIGHT_MIN && (a.keep === 0 || a.keep === a.n)) out.add(u);
  return out;
}
