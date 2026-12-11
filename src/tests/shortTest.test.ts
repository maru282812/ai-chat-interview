/**
 * shortTest.test.ts — ショート評価の純関数（src/lib/shortTest.ts）。DB には触らない。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SHORT_BATCH,
  SHORT_DAILY_CAP,
  type ShortItemLike,
  type ShortRatingLike,
  type ShortTestLike,
  ageOn,
  aggregate,
  buildFeed,
  checkRating,
  estimateCost,
  inconsistentUsers,
  isLowAttention,
  matchesTarget,
  pairKeyOf,
  parseTarget,
} from "../lib/shortTest";

const TODAY = "2026-12-12";
const fixed = () => 0.3;
const profile = { gender: "female", birth_date: "1998-05-01", prefecture: "宮城県" };

const vTest: ShortTestLike = { id: "t1", kind: "video", status: "active", target: {}, goal_per_item: 100, reward_points: 1 };
const tTest: ShortTestLike = { id: "t2", kind: "thumbnail", status: "active", target: {}, goal_per_item: 100, reward_points: 1 };
const vItems: ShortItemLike[] = ["a", "b", "c", "d"].map((id, i) => ({ id, test_id: "t1", duration_sec: 15, sort_order: i }));
const tItems: ShortItemLike[] = ["x", "y", "z"].map((id, i) => ({ id, test_id: "t2", duration_sec: null, sort_order: i }));

function rating(p: Partial<ShortRatingLike>): ShortRatingLike {
  return {
    test_id: "t1", item_id: "a", other_item_id: null, line_user_id: "U1", verdict: "keep",
    watch_ms: 8000, is_repeat: false, pair_key: p.item_id ?? "a", gender: "female", age: 28,
    prefecture: "宮城県", created_at: "2026-12-12T00:00:00Z", ...p,
  };
}

test("ageOn: 誕生日の前後で満年齢が変わる", () => {
  assert.equal(ageOn("1998-12-12", TODAY), 28);
  assert.equal(ageOn("1998-12-13", TODAY), 27);
  assert.equal(ageOn(null, TODAY), null);
});

test("matchesTarget: 空なら誰でも、条件があって属性が無い人は外す", () => {
  assert.equal(matchesTarget({}, profile, TODAY), true);
  assert.equal(matchesTarget({ genders: ["male"] }, profile, TODAY), false);
  assert.equal(matchesTarget({ age_min: 20, age_max: 29 }, profile, TODAY), true);
  assert.equal(matchesTarget({ age_min: 30 }, profile, TODAY), false);
  assert.equal(matchesTarget({ age_min: 20 }, { ...profile, birth_date: null }, TODAY), false);
  assert.equal(matchesTarget({ prefectures: ["東京都"] }, profile, TODAY), false);
});

test("buildFeed: 未評価の動画と、未比較のサムネの組み合わせを出す", () => {
  const cards = buildFeed({
    tests: [vTest, tTest], items: [...vItems, ...tItems], userRatings: [], itemCounts: new Map(),
    profile, todayJst: TODAY, todayCount: 0, rng: fixed,
  });
  assert.equal(cards.filter((c) => c.type === "video").length, 4);
  assert.equal(cards.filter((c) => c.type === "thumbnail").length, 3);
});

test("buildFeed: 1 日の上限と 1 回の数で切る", () => {
  const many: ShortItemLike[] = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, test_id: "t1", duration_sec: 10, sort_order: i }));
  const base = { tests: [vTest], items: many, userRatings: [], itemCounts: new Map(), profile, todayJst: TODAY, rng: fixed };
  assert.equal(buildFeed({ ...base, todayCount: 0 }).length, SHORT_BATCH);
  assert.equal(buildFeed({ ...base, todayCount: SHORT_DAILY_CAP - 2 }).length, 2);
  assert.equal(buildFeed({ ...base, todayCount: SHORT_DAILY_CAP }).length, 0);
});

test("buildFeed: 目標に届いた候補と、対象外のテストは出さない", () => {
  const cards = buildFeed({
    tests: [vTest, { ...tTest, target: { genders: ["male"] } }], items: [...vItems, ...tItems], userRatings: [],
    itemCounts: new Map([["a", 100]]), profile, todayJst: TODAY, todayCount: 0, rng: fixed,
  });
  assert.deepEqual(cards.map((c) => (c.type === "video" ? c.itemId : "t")).sort(), ["b", "c", "d"]);
});

test("buildFeed: 3 本評価したら 2 回目を 1 本だけ最後に混ぜる", () => {
  const rated = ["a", "b", "c"].map((id, i) => rating({ item_id: id, pair_key: id, created_at: `2026-12-12T0${i}:00:00Z` }));
  const cards = buildFeed({ tests: [vTest], items: vItems, userRatings: rated, itemCounts: new Map(), profile, todayJst: TODAY, todayCount: 3, rng: fixed });
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[1], { type: "video", testId: "t1", itemId: "a", isRepeat: true });
  const again = buildFeed({
    tests: [vTest], items: vItems, userRatings: [...rated, rating({ item_id: "a", is_repeat: true })],
    itemCounts: new Map(), profile, todayJst: TODAY, todayCount: 4, rng: fixed,
  });
  assert.equal(again.some((c) => c.type === "video" && c.isRepeat), false);
});

test("checkRating: 動画は見た秒数・重複・2 回目の条件を見る", () => {
  const base = {
    test: vTest, testItemIds: ["a", "b"], itemId: "a", otherItemId: null, verdict: "keep", watchMs: 5000,
    isRepeat: false, userRatings: [] as ShortRatingLike[], profile, todayJst: TODAY, todayCount: 0,
  };
  assert.deepEqual(checkRating(base), { ok: true, pairKey: "a", otherItemId: null });
  assert.equal(checkRating({ ...base, watchMs: 300 }).ok, false);
  assert.equal(checkRating({ ...base, itemId: "zz" }).ok, false);
  assert.equal(checkRating({ ...base, userRatings: [rating({})] }).ok, false);
  assert.equal(checkRating({ ...base, isRepeat: true }).ok, false);
  assert.equal(checkRating({ ...base, isRepeat: true, userRatings: [rating({})] }).ok, true);
  assert.equal(checkRating({ ...base, todayCount: SHORT_DAILY_CAP }).ok, false);
  assert.equal(checkRating({ ...base, test: { ...vTest, status: "paused" } }).ok, false);
});

test("checkRating: サムネは同じテストの別の 1 枚と比べたときだけ", () => {
  const base = {
    test: tTest, testItemIds: ["x", "y"], itemId: "y", otherItemId: "x", verdict: "pick", watchMs: null,
    isRepeat: false, userRatings: [] as ShortRatingLike[], profile, todayJst: TODAY, todayCount: 0,
  };
  assert.deepEqual(checkRating(base), { ok: true, pairKey: pairKeyOf("x", "y"), otherItemId: "x" });
  assert.equal(checkRating({ ...base, otherItemId: "y" }).ok, false);
  assert.equal(checkRating({ ...base, otherItemId: "q" }).ok, false);
  assert.equal(
    checkRating({ ...base, userRatings: [rating({ test_id: "t2", item_id: "x", other_item_id: "y", verdict: "pick", pair_key: pairKeyOf("x", "y") })] }).ok,
    false
  );
});

test("isLowAttention: 3 秒未満かつ半分未満を外す", () => {
  assert.equal(isLowAttention(2000, 15), true);
  assert.equal(isLowAttention(3500, 15), false);
  assert.equal(isLowAttention(2600, 5), false);
  assert.equal(isLowAttention(null, 15), true);
});

test("aggregate: 短すぎる評価と、2 回目で答えが変わった人を外して率を出す", () => {
  const rs: ShortRatingLike[] = [
    rating({ line_user_id: "U1", item_id: "a", verdict: "keep" }),
    rating({ line_user_id: "U2", item_id: "a", verdict: "skip", age: 35, gender: "male" }),
    rating({ line_user_id: "U3", item_id: "a", verdict: "keep", watch_ms: 900 }),
    rating({ line_user_id: "U4", item_id: "a", verdict: "keep" }),
    rating({ line_user_id: "U4", item_id: "a", verdict: "skip", is_repeat: true }),
  ];
  assert.deepEqual([...inconsistentUsers(rs)], ["U4"]);
  const r = aggregate("video", vItems, rs);
  const a = r.items.find((x) => x.itemId === "a")!;
  assert.equal(a.n, 2);
  assert.equal(a.rate, 0.5);
  assert.equal(r.droppedLowAttention, 1);
  assert.equal(r.droppedInconsistent, 1);
  assert.equal(a.byAge["20代"]?.rate, 1);
  assert.equal(a.byGender["男性"]?.rate, 0);
});

test("aggregate: サムネは出た回数のうち選ばれた率", () => {
  const rs = [
    rating({ test_id: "t2", item_id: "x", other_item_id: "y", verdict: "pick", watch_ms: null, pair_key: "x|y", line_user_id: "U1" }),
    rating({ test_id: "t2", item_id: "x", other_item_id: "z", verdict: "pick", watch_ms: null, pair_key: "x|z", line_user_id: "U1" }),
    rating({ test_id: "t2", item_id: "y", other_item_id: "x", verdict: "pick", watch_ms: null, pair_key: "x|y", line_user_id: "U2" }),
  ];
  const r = aggregate("thumbnail", tItems, rs);
  const x = r.items.find((i) => i.itemId === "x")!;
  assert.equal(x.n, 3);
  assert.equal(Math.round((x.rate ?? 0) * 100), 67);
});

test("parseTarget と見積もり", () => {
  assert.deepEqual(parseTarget({ genders: ["female", "bogus"], age_min: "20", age_max: "", prefectures: "宮城県" }), {
    genders: ["female"], age_min: 20, age_max: null, prefectures: ["宮城県"],
  });
  assert.deepEqual(estimateCost("video", 4, 100, 1), { ratings: 400, yen: 480 });
  assert.deepEqual(estimateCost("thumbnail", 4, 100, 1), { ratings: 200, yen: 240 });
});
