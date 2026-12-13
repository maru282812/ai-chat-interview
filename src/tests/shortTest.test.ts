/**
 * shortTest.test.ts — ショート評価の純関数（src/lib/shortTest.ts）。DB には触らない。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SHORT_BATCH,
  SHORT_DAILY_CAP,
  SHORT_MIN_OPEN,
  planRefill,
  countInTarget,
  countTodayPaid,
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
    profile, todayJst: TODAY, todayCount: 0, todayPaid: 0, rng: fixed,
  });
  assert.equal(cards.filter((c) => c.type === "video").length, 4);
  assert.equal(cards.filter((c) => c.type === "thumbnail").length, 3);
});

test("buildFeed: 1 回の数・全体の上限で切り、ポイントは今日の上限まで", () => {
  const many: ShortItemLike[] = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, test_id: "t1", duration_sec: 10, sort_order: i }));
  const base = { tests: [vTest], items: many, userRatings: [], itemCounts: new Map(), profile, todayJst: TODAY, rng: fixed };
  assert.equal(buildFeed({ ...base, todayCount: 0, todayPaid: 0 }).length, SHORT_BATCH);
  const capped = buildFeed({ ...base, todayCount: SHORT_DAILY_CAP - 2, todayPaid: SHORT_DAILY_CAP - 2 });
  assert.equal(capped.length, SHORT_BATCH);
  assert.equal(capped.filter((c) => c.paid).length, 2);
  const unpaid = buildFeed({ ...base, todayCount: 500, todayPaid: SHORT_DAILY_CAP });
  assert.equal(unpaid.length, SHORT_BATCH);
  assert.ok(unpaid.every((c) => !c.paid));
});

test("buildFeed: 条件に合わないテストはポイントなしで後ろに出す", () => {
  const cards = buildFeed({
    tests: [vTest, { ...tTest, target: { genders: ["male"] } }], items: [...vItems, ...tItems], userRatings: [],
    itemCounts: new Map([["a", 100]]), profile, todayJst: TODAY, todayCount: 0, todayPaid: 0, rng: fixed,
  });
  const paid = cards.filter((c) => c.paid);
  assert.deepEqual(paid.map((c) => (c.type === "video" ? c.itemId : "t")).sort(), ["b", "c", "d"]);
  assert.ok(cards.slice(0, 3).every((c) => c.paid));
  const unpaid = cards.slice(3);
  assert.equal(unpaid.length, 3);
  assert.ok(unpaid.every((c) => !c.paid && c.type === "thumbnail"));
});

test("buildFeed: 3 本評価したら 2 回目を 1 本だけ最後に混ぜる", () => {
  const rated = ["a", "b", "c"].map((id, i) => rating({ item_id: id, pair_key: id, created_at: `2026-12-12T0${i}:00:00Z` }));
  const cards = buildFeed({ tests: [vTest], items: vItems, userRatings: rated, itemCounts: new Map(), profile, todayJst: TODAY, todayCount: 3, todayPaid: 3, rng: fixed });
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[1], { type: "video", testId: "t1", itemId: "a", isRepeat: true, paid: true });
  const again = buildFeed({
    tests: [vTest], items: vItems, userRatings: [...rated, rating({ item_id: "a", is_repeat: true })],
    itemCounts: new Map(), profile, todayJst: TODAY, todayCount: 4, todayPaid: 4, rng: fixed,
  });
  assert.equal(again.some((c) => c.type === "video" && c.isRepeat), false);
});

test("checkRating: 動画は見た秒数・重複・2 回目の条件を見る", () => {
  const base = {
    test: vTest, testItemIds: ["a", "b"], itemId: "a", otherItemId: null, verdict: "keep", watchMs: 5000,
    isRepeat: false, userRatings: [] as ShortRatingLike[], profile, todayJst: TODAY, todayCount: 0, todayPaid: 0,
  };
  assert.deepEqual(checkRating(base), { ok: true, pairKey: "a", otherItemId: null, paid: true, viaShop: false });
  assert.equal(checkRating({ ...base, watchMs: 300 }).ok, false);
  assert.equal(checkRating({ ...base, itemId: "zz" }).ok, false);
  assert.equal(checkRating({ ...base, userRatings: [rating({})] }).ok, false);
  assert.equal(checkRating({ ...base, isRepeat: true }).ok, false);
  assert.equal(checkRating({ ...base, isRepeat: true, userRatings: [rating({})] }).ok, true);
  assert.equal(checkRating({ ...base, todayCount: 500, todayPaid: SHORT_DAILY_CAP }).ok, true);
  const over = checkRating({ ...base, todayCount: SHORT_DAILY_CAP, todayPaid: SHORT_DAILY_CAP });
  assert.equal(over.ok && over.paid, false);
  assert.equal(over.ok, true);
  const outside = checkRating({ ...base, test: { ...vTest, target: { genders: ["male"] } } });
  assert.deepEqual(outside, { ok: true, pairKey: "a", otherItemId: null, paid: false, viaShop: false });
  assert.equal(checkRating({ ...base, test: { ...vTest, target: { genders: ["male"] } }, isRepeat: true, userRatings: [rating({})] }).ok, false);
  assert.equal(checkRating({ ...base, test: { ...vTest, status: "paused" } }).ok, false);
});

test("checkRating: サムネは同じテストの別の 1 枚と比べたときだけ", () => {
  const base = {
    test: tTest, testItemIds: ["x", "y"], itemId: "y", otherItemId: "x", verdict: "pick", watchMs: null,
    isRepeat: false, userRatings: [] as ShortRatingLike[], profile, todayJst: TODAY, todayCount: 0, todayPaid: 0,
  };
  assert.deepEqual(checkRating(base), { ok: true, pairKey: pairKeyOf("x", "y"), otherItemId: "x", paid: true, viaShop: false });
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

test("aggregate: 条件に合う人と、ポイントなしの人を分ける", () => {
  const rs = [
    rating({ line_user_id: "U1", item_id: "a", verdict: "keep" }),
    rating({ line_user_id: "U2", item_id: "a", verdict: "skip", gender: "male" }),
  ];
  const r = aggregate("video", vItems, rs, { genders: ["female"] });
  assert.equal(r.items.find((x) => x.itemId === "a")?.rate, 1);
  assert.equal(r.others.find((x) => x.itemId === "a")?.rate, 0);
  assert.equal(r.othersUsed, 1);
});

test("countInTarget と countTodayPaid は評価時の属性で条件に合う分だけ数える", () => {
  const tests = [{ id: "t1", target: { genders: ["female"] } }];
  const rows = [
    { test_id: "t1", item_id: "a", other_item_id: null, is_repeat: false, gender: "female", age: 20, prefecture: null },
    { test_id: "t1", item_id: "a", other_item_id: null, is_repeat: false, gender: "male", age: 20, prefecture: null },
  ];
  assert.equal(countInTarget(tests, rows).get("a"), 1);
  const today = [rating({ created_at: "2026-12-12T01:00:00Z" }), rating({ item_id: "b", pair_key: "b", gender: "male", created_at: "2026-12-12T02:00:00Z" }), rating({ item_id: "c", pair_key: "c", created_at: "2026-12-10T00:00:00Z" })];
  assert.equal(countTodayPaid(tests, today, "2026-12-11T15:00:00.000Z"), 1);
});

test("planRefill: 目標に届いたテストは終わりにし、集め中が少なければ控えを古い順に出す", () => {
  const t = (id: string, status: string, created_at: string) => ({ id, status: status as "active", goal_per_item: 2, created_at });
  const tests = [t("a1", "active", "1"), t("a2", "active", "2"), t("q2", "queued", "4"), t("q1", "queued", "3"), t("q3", "queued", "5"), t("qe", "queued", "0")];
  const items = [
    { id: "x", test_id: "a1" }, { id: "y", test_id: "a2" },
    { id: "q1i", test_id: "q1" }, { id: "q2i", test_id: "q2" }, { id: "q3i", test_id: "q3" },
  ];
  const plan = planRefill(tests, items, new Map([["x", 2], ["y", 1]]));
  assert.deepEqual(plan.close, ["a1"]);
  assert.equal(SHORT_MIN_OPEN, 2);
  assert.deepEqual(plan.promote, ["q1"]);
  const none = planRefill(tests, items, new Map());
  assert.deepEqual(none, { close: [], promote: [] });
});

// ── お店（ミセトモ）のテスト（第 2 段）────────────────────────

const shopTest: ShortTestLike = { id: "s1", kind: "thumbnail", status: "active", target: { genders: ["male"] }, goal_per_item: 30, reward_points: 1, shop_id: "shopA" };
const shopItems: ShortItemLike[] = ["p", "q"].map((id, i) => ({ id, test_id: "s1", duration_sec: null, sort_order: i }));

test("お店のテストは、そのお店の常連に一番先に・ポイント付きで出る（属性の条件は見ない）", () => {
  const cards = buildFeed({
    tests: [vTest, shopTest], items: [...vItems, ...shopItems], userRatings: [], itemCounts: new Map(),
    profile, todayJst: TODAY, todayCount: 0, todayPaid: 0, rng: fixed, shopIds: new Set(["shopA"]),
  });
  assert.equal(cards[0]?.testId, "s1");
  assert.equal(cards[0]?.paid, true);
});

test("常連でない人には、お店のテストはポイントなしで後ろに出る", () => {
  const cards = buildFeed({
    tests: [vTest, shopTest], items: [...vItems, ...shopItems], userRatings: [], itemCounts: new Map(),
    profile, todayJst: TODAY, todayCount: 0, todayPaid: 0, rng: fixed,
  });
  const s = cards.find((c) => c.testId === "s1");
  assert.ok(s);
  assert.equal(s.paid, false);
  assert.equal(cards[cards.length - 1]?.testId, "s1");
});

test("お店のテストの評価: 常連なら viaShop・ポイントあり、常連でなければどちらもなし", () => {
  const base = { test: shopTest, testItemIds: ["p", "q"], itemId: "p", otherItemId: "q", verdict: "pick", watchMs: 1500, isRepeat: false, userRatings: [], profile, todayJst: TODAY, todayCount: 0, todayPaid: 0 };
  const a = checkRating({ ...base, shopIds: new Set(["shopA"]) });
  assert.ok(a.ok && a.viaShop && a.paid);
  const b = checkRating(base);
  assert.ok(b.ok && !b.viaShop && !b.paid);
});

test("お店のテストの集計・数え上げは常連の評価（via_shop）だけが本体", () => {
  const rows = [
    rating({ test_id: "s1", item_id: "p", other_item_id: "q", verdict: "pick", pair_key: "p|q", line_user_id: "U1", via_shop: true, gender: "female" }),
    rating({ test_id: "s1", item_id: "q", other_item_id: "p", verdict: "pick", pair_key: "p|q", line_user_id: "U2", via_shop: false }),
  ];
  const counts = countInTarget([shopTest], rows);
  assert.equal(counts.get("p"), 1);
  const r = aggregate("thumbnail", shopItems, rows, shopTest.target, "shopA");
  assert.equal(r.used, 1);
  assert.equal(r.othersUsed, 1);
  assert.equal(r.items.find((x) => x.itemId === "p")?.rate, 1);
});

test("補充: お店のテストは出している本数に数えない", () => {
  const plan = planRefill(
    [
      { id: "s1", status: "active", goal_per_item: 30, shop_id: "shopA", created_at: "2026-12-01" },
      { id: "s2", status: "active", goal_per_item: 30, shop_id: "shopB", created_at: "2026-12-01" },
      { id: "q1", status: "queued", goal_per_item: 100, created_at: "2026-12-02" },
    ],
    [{ id: "p", test_id: "s1" }, { id: "x", test_id: "s2" }, { id: "y", test_id: "q1" }],
    new Map()
  );
  assert.deepEqual(plan.promote, ["q1"]);
});

test("ポイントの無いテスト（YouTube）は今日のポイントの残りを使わず、数えもしない", () => {
  const yt: ShortTestLike = { id: "y1", kind: "video", status: "active", target: {}, goal_per_item: 30, reward_points: 0, shop_id: "shopA" };
  const ytItems: ShortItemLike[] = ["y", "z"].map((id, i) => ({ id, test_id: "y1", duration_sec: 20, sort_order: i }));
  const cards = buildFeed({
    tests: [yt, vTest], items: [...ytItems, ...vItems], userRatings: [], itemCounts: new Map(),
    profile, todayJst: TODAY, todayCount: 0, todayPaid: SHORT_DAILY_CAP - 1, rng: fixed, shopIds: new Set(["shopA"]),
  });
  // 残り 1 のポイントは通常のテストに使われる（YouTube の 2 本が先でも）
  assert.equal(cards.filter((c) => c.testId === "t1" && c.paid).length, 1);
  const rows = [rating({ test_id: "y1", item_id: "y", pair_key: "y", via_shop: true, created_at: "2026-12-12T01:00:00Z" })];
  assert.equal(countTodayPaid([yt], rows, "2026-12-11T15:00:00Z"), 0);
});

test("権利: 期限の日まで出し、過ぎたら出さない", async () => {
  const { itemUsable } = await import("../lib/shortTest");
  assert.equal(itemUsable({ rights_until: null }, "2026-12-13"), true);
  assert.equal(itemUsable({ rights_until: "2026-12-13" }, "2026-12-13"), true);
  assert.equal(itemUsable({ rights_until: "2026-12-12" }, "2026-12-13"), false);
});
test("権利: 日付は正しい YYYY-MM-DD だけ", async () => {
  const { dateOrNull } = await import("../lib/shortTest");
  assert.equal(dateOrNull("2026-12-31"), "2026-12-31");
  assert.equal(dateOrNull("2026-02-30"), null);
  assert.equal(dateOrNull(""), null);
  assert.equal(dateOrNull("12/31"), null);
});
test("権利: 権利は決まった値だけ", async () => {
  const { rightsStatusOr } = await import("../lib/shortTest");
  assert.equal(rightsStatusOr("licensed"), "licensed");
  assert.equal(rightsStatusOr("x"), "own");
  assert.equal(rightsStatusOr(undefined, "yotto_original"), "yotto_original");
});
test("権利: 設計図は知らないキーを捨て、構成は矢印で分ける", async () => {
  const { cleanParams } = await import("../lib/shortTest");
  assert.deepEqual(cleanParams({ hook_copy: " 毎朝セット大変？ ", evil: "x", message_order: "悩み→解決→CTA", duration_sec: "20" }), {
    hook_copy: "毎朝セット大変？",
    message_order: ["悩み", "解決", "CTA"],
    duration_sec: 20,
  });
  assert.deepEqual(cleanParams(null), {});
  assert.deepEqual(cleanParams(["a"]), {});
});
test("権利: CSV は LINE の ID を出さず通し番号・式にならない・BOM 付き", async () => {
  const { ratingsCsv } = await import("../lib/shortTest");
  const items = [
    { id: "i1", label: "=A", duration_sec: 10, rights_status: "own", params: { hook_copy: "悩み", message_order: ["悩み", "CTA"] } },
    { id: "i2", label: "B", duration_sec: null },
  ];
  const base = { test_id: "t", other_item_id: null, is_repeat: false, pair_key: "p", gender: "female", age: 30, prefecture: "宮城県" };
  const csv = ratingsCsv({ kind: "video", compare: "hook_copy" }, items, [
    { ...base, item_id: "i1", line_user_id: "Uaaa", verdict: "keep", watch_ms: 5000, created_at: "2026-12-13T00:00:00Z" },
    { ...base, item_id: "i2", line_user_id: "Ubbb", verdict: "skip", watch_ms: null, created_at: "2026-12-13T01:00:00Z" },
    { ...base, item_id: "i2", line_user_id: "Uaaa", verdict: "keep", watch_ms: 1000, created_at: "2026-12-13T02:00:00Z" },
  ]);
  assert.ok(csv.startsWith("﻿回答者,"));
  assert.ok(!csv.includes("Uaaa") && !csv.includes("Ubbb"));
  const rows = csv.trim().split("\r\n");
  assert.equal(rows.length, 4);
  assert.ok(rows[1]!.startsWith("1,'=A,,見たい,5,10,0.5,"));
  assert.ok(rows[1]!.includes("2026-12-13 09:00"));
  assert.ok(rows[1]!.includes("悩み→CTA"));
  assert.ok(rows[2]!.startsWith("2,B,,飛ばす,,,"));
  assert.ok(rows[3]!.startsWith("1,B,"));
});

test("Phase 2: ぶれの幅（Wilson）は 0〜1 に収まり、数が多いほど狭い", async () => {
  const { wilson } = await import("../lib/shortTest");
  const [lo1, hi1] = wilson(5, 10);
  const [lo2, hi2] = wilson(50, 100);
  assert.ok(lo1 < 0.5 && hi1 > 0.5 && hi2 - lo2 < hi1 - lo1);
  const [lo0, hi0] = wilson(0, 5);
  assert.equal(lo0, 0);
  assert.ok(hi0 > 0 && hi0 < 1);
});

test("Phase 2: 差の読み（少ない・言える・言えない）", async () => {
  const { readResult } = await import("../lib/shortTest");
  assert.deepEqual(readResult([{ itemId: "a", n: 5, hit: 4, rate: 0.8 }]), { state: "none" });
  assert.equal(readResult([{ itemId: "a", n: 10, hit: 8, rate: 0.8 }, { itemId: "b", n: 10, hit: 2, rate: 0.2 }]).state, "need_more");
  const sure = readResult([{ itemId: "a", n: 100, hit: 70, rate: 0.7 }, { itemId: "b", n: 100, hit: 40, rate: 0.4 }]);
  assert.equal(sure.state, "sure");
  assert.equal(sure.state === "sure" && sure.leaderId, "a");
  const unsure = readResult([{ itemId: "b", n: 40, hit: 20, rate: 0.5 }, { itemId: "a", n: 40, hit: 24, rate: 0.6 }]);
  assert.equal(unsure.state, "unsure");
  assert.ok(unsure.state === "unsure" && unsure.leaderId === "a" && unsure.needEach > 40);
});

test("Phase 2: 比べるものごとにまとめる", async () => {
  const { groupByParam } = await import("../lib/shortTest");
  const items = [
    { id: "a", params: { hook_copy: "悩み" } },
    { id: "b", params: { hook_copy: "悩み" } },
    { id: "c", params: { hook_copy: "価格" } },
    { id: "d", params: {} },
  ];
  const res = [
    { itemId: "a", n: 10, hit: 6 },
    { itemId: "b", n: 10, hit: 4 },
    { itemId: "c", n: 10, hit: 9 },
    { itemId: "d", n: 0, hit: 0 },
  ];
  const g = groupByParam(items, res, "hook_copy");
  assert.ok(g);
  const byV = Object.fromEntries(g!.map((x) => [x.value, x]));
  assert.equal(byV["悩み"]!.n, 20);
  assert.equal(byV["悩み"]!.rate, 0.5);
  assert.equal(byV["価格"]!.rate, 0.9);
  assert.equal(byV["（なし）"]!.rate, null);
  assert.equal(groupByParam(items.slice(0, 2), res, "hook_copy"), null);
});

test("Phase 2: 見ずに押す人（12 件以上が全部同じ）を外す", async () => {
  const { straightLiners, aggregate } = await import("../lib/shortTest");
  const rows = (u: string, n: number, v: "keep" | "skip") => Array.from({ length: n }, () => ({ line_user_id: u, verdict: v, is_repeat: false }));
  const s = straightLiners([
    ...rows("Uall", 12, "keep"),
    ...rows("Ufew", 11, "skip"),
    ...rows("Umix", 11, "keep"), ...rows("Umix", 1, "skip"),
  ]);
  assert.deepEqual([...s], ["Uall"]);
  const base = { test_id: "t", other_item_id: null, is_repeat: false, pair_key: "i1", gender: null, age: null, prefecture: null, watch_ms: 9000, created_at: "2026-12-13T00:00:00Z", item_id: "i1" };
  const r = aggregate("video", [{ id: "i1", test_id: "t", duration_sec: 10, sort_order: 0 }], [
    { ...base, line_user_id: "Uall", verdict: "keep" },
    { ...base, line_user_id: "Uok", verdict: "skip" },
  ], null, null, s);
  assert.equal(r.droppedStraight, 1);
  assert.equal(r.used, 1);
});
