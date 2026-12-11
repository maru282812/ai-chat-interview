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
export type ShortTestStatus = "draft" | "active" | "paused" | "closed";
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
  created_at: string;
}

export interface ShortProfile {
  gender: string | null;
  birth_date: string | null;
  prefecture: string | null;
}

/** 1 人 1 日に評価できる上限。15 秒の動画で約 8 分。 */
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

/** サムネの 2 枚の組み合わせを、並び順によらず 1 つに決める鍵。 */
export function pairKeyOf(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export type ShortCard =
  | { type: "video"; testId: string; itemId: string; isRepeat: boolean }
  | { type: "thumbnail"; testId: string; itemIds: [string, string] };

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
 * 今この人に出すカード。
 * - 動画: まだ評価していない候補で、集まった数が目標に届いていないもの
 * - 動画の 2 回目: そのテストで SHORT_REPEAT_AFTER 本以上評価し、2 回目がまだなら 1 本だけ（最後に混ぜる）
 * - サムネ: まだ比べていない 2 枚の組み合わせ（どちらかが目標未達のもの）
 * - 今日の残り（SHORT_DAILY_CAP − 今日の数）と SHORT_BATCH で切る
 */
export function buildFeed(input: {
  tests: ShortTestLike[];
  items: ShortItemLike[];
  userRatings: ShortRatingLike[];
  itemCounts: Map<string, number>;
  profile: ShortProfile;
  todayJst: string;
  todayCount: number;
  rng: Rng;
}): ShortCard[] {
  const { tests, items, userRatings, itemCounts, profile, todayJst, todayCount, rng } = input;
  const room = Math.min(SHORT_BATCH, Math.max(0, SHORT_DAILY_CAP - todayCount));
  if (room === 0) return [];

  const itemsByTest = new Map<string, ShortItemLike[]>();
  for (const it of items) {
    const list = itemsByTest.get(it.test_id) ?? [];
    list.push(it);
    itemsByTest.set(it.test_id, list);
  }

  const fresh: ShortCard[] = [];
  const repeats: ShortCard[] = [];

  for (const test of tests) {
    if (test.status !== "active") continue;
    if (!matchesTarget(test.target, profile, todayJst)) continue;
    const list = (itemsByTest.get(test.id) ?? []).slice().sort((a, b) => a.sort_order - b.sort_order);
    const mine = userRatings.filter((r) => r.test_id === test.id);
    const doneKeys = new Set(mine.filter((r) => !r.is_repeat).map((r) => r.pair_key));
    const under = (id: string) => (itemCounts.get(id) ?? 0) < test.goal_per_item;

    if (test.kind === "video") {
      for (const it of list) {
        if (!doneKeys.has(it.id) && under(it.id)) {
          fresh.push({ type: "video", testId: test.id, itemId: it.id, isRepeat: false });
        }
      }
      const originals = mine.filter((r) => !r.is_repeat);
      const hasRepeat = mine.some((r) => r.is_repeat);
      if (!hasRepeat && originals.length >= SHORT_REPEAT_AFTER) {
        const first = originals.slice().sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
        if (first) repeats.push({ type: "video", testId: test.id, itemId: first.item_id, isRepeat: true });
      }
    } else {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = (list[i] as ShortItemLike).id;
          const b = (list[j] as ShortItemLike).id;
          if (doneKeys.has(pairKeyOf(a, b))) continue;
          if (!under(a) && !under(b)) continue;
          const order: [string, string] = rng() < 0.5 ? [a, b] : [b, a];
          fresh.push({ type: "thumbnail", testId: test.id, itemIds: order });
        }
      }
    }
  }

  const picked = shuffle(fresh, rng).slice(0, room);
  const left = room - picked.length;
  if (left > 0 && repeats.length > 0) picked.push(...repeats.slice(0, left));
  return picked;
}

export type RateCheck =
  | { ok: true; pairKey: string; otherItemId: string | null }
  | { ok: false; status: number; message: string };

/**
 * 評価を受け付けてよいか。所有者・重複・上限・条件をサーバーで決める。
 * 2 回目（isRepeat）は、元の評価があり、そのテストでまだ 2 回目が無いときだけ。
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
}): RateCheck {
  const { test, testItemIds, itemId, otherItemId, verdict, watchMs, isRepeat, userRatings, profile, todayJst, todayCount } = input;
  if (!test || test.status !== "active") return { ok: false, status: 404, message: "このテストは終わりました。" };
  if (!testItemIds.includes(itemId)) return { ok: false, status: 404, message: "見つかりません。" };
  if (!matchesTarget(test.target, profile, todayJst)) return { ok: false, status: 403, message: "このテストの対象ではありません。" };
  if (todayCount >= SHORT_DAILY_CAP) return { ok: false, status: 429, message: "今日はここまでです。また明日。" };

  const mine = userRatings.filter((r) => r.test_id === test.id);

  if (test.kind === "video") {
    if (verdict !== "keep" && verdict !== "skip") return { ok: false, status: 400, message: "評価が不正です。" };
    if (otherItemId) return { ok: false, status: 400, message: "評価が不正です。" };
    if (watchMs === null || watchMs < 1000) return { ok: false, status: 400, message: "もう少し見てから押してください。" };
    const original = mine.find((r) => !r.is_repeat && r.item_id === itemId);
    if (isRepeat) {
      if (!original) return { ok: false, status: 409, message: "この評価は受け付けられません。" };
      if (mine.some((r) => r.is_repeat)) return { ok: false, status: 409, message: "評価済みです。" };
    } else if (original) {
      return { ok: false, status: 409, message: "評価済みです。" };
    }
    return { ok: true, pairKey: itemId, otherItemId: null };
  }

  if (verdict !== "pick") return { ok: false, status: 400, message: "評価が不正です。" };
  if (isRepeat) return { ok: false, status: 400, message: "評価が不正です。" };
  if (!otherItemId || otherItemId === itemId || !testItemIds.includes(otherItemId)) {
    return { ok: false, status: 400, message: "評価が不正です。" };
  }
  const key = pairKeyOf(itemId, otherItemId);
  if (mine.some((r) => !r.is_repeat && r.pair_key === key)) return { ok: false, status: 409, message: "評価済みです。" };
  return { ok: true, pairKey: key, otherItemId };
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
}

export interface ShortResult {
  items: ShortItemResult[];
  total: number;
  used: number;
  droppedLowAttention: number;
  droppedInconsistent: number;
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

/** 結果の集計。2 回目の評価そのものは数えない（ぶれの判定だけに使う）。 */
export function aggregate(kind: ShortTestKind, items: ShortItemLike[], ratings: ShortRatingLike[]): ShortResult {
  const bad = inconsistentUsers(ratings);
  const durations = new Map(items.map((i) => [i.id, i.duration_sec]));
  const originals = ratings.filter((r) => !r.is_repeat);
  let droppedLow = 0;
  let droppedInc = 0;
  const used: ShortRatingLike[] = [];
  for (const r of originals) {
    if (bad.has(r.line_user_id)) { droppedInc += 1; continue; }
    if (kind === "video" && isLowAttention(r.watch_ms, durations.get(r.item_id) ?? null)) { droppedLow += 1; continue; }
    used.push(r);
  }

  const acc = new Map<string, { n: number; hit: number; watch: number; watchN: number; age: Record<string, { n: number; hit: number }>; gender: Record<string, { n: number; hit: number }> }>();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a) { a = { n: 0, hit: 0, watch: 0, watchN: 0, age: {}, gender: {} }; acc.set(id, a); }
    return a;
  };
  const count = (id: string, hit: boolean, r: ShortRatingLike) => {
    const a = get(id);
    a.n += 1;
    if (hit) a.hit += 1;
    addTo(a.age, ageBand(r.age), hit);
    addTo(a.gender, GENDER_LABELS[r.gender ?? ""] ?? "不明", hit);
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

  const sorted = items.slice().sort((a, b) => a.sort_order - b.sort_order);
  return {
    items: sorted.map((it) => {
      const a = acc.get(it.id);
      return {
        itemId: it.id,
        n: a?.n ?? 0,
        rate: a && a.n > 0 ? a.hit / a.n : null,
        avgWatchSec: a && a.watchN > 0 ? Math.round(a.watch / a.watchN / 100) / 10 : null,
        byAge: toRates(a?.age ?? {}),
        byGender: toRates(a?.gender ?? {}),
      };
    }),
    total: originals.length,
    used: used.length,
    droppedLowAttention: droppedLow,
    droppedInconsistent: droppedInc,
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
