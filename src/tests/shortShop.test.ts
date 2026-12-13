/**
 * shortShop.test.ts — ショート評価 第 2 段（ミセトモのお店）の純関数。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkShopItems,
  cleanReward,
  isShopCode,
  isShopMediaUrl,
  kindOfUrls,
  newShopCode,
  shopJoinUrl,
  shopUnitsLeft,
} from "../lib/shortShop";

const SB = "https://abc.supabase.co";

test("お店の印は推測しにくい 12 文字で、形の確認を通る", () => {
  const a = newShopCode();
  assert.equal(a.length, 12);
  assert.ok(isShopCode(a));
  assert.notEqual(a, newShopCode());
  assert.ok(!isShopCode("ABC"));
  assert.ok(!isShopCode("abc/../xyz12"));
});

test("常連のリンクは LIFF があれば liff.line.me の /shorts", () => {
  assert.equal(shopJoinUrl("abcdefghjk23", "123-abc", "https://app.example.com"), "https://liff.line.me/123-abc/shorts?shop=abcdefghjk23");
  assert.equal(shopJoinUrl("abcdefghjk23", null, "https://app.example.com/"), "https://app.example.com/liff/shorts?shop=abcdefghjk23");
});

test("お礼の文は 60 文字まで・空は null", () => {
  assert.equal(cleanReward("  ドリンク 1 杯\nサービス "), "ドリンク 1 杯 サービス");
  assert.equal(cleanReward(""), null);
  assert.equal(cleanReward(3), null);
  assert.equal(cleanReward("あ".repeat(80))?.length, 60);
});

test("候補はそのお店の置き場のものだけ", () => {
  const ok = `${SB}/storage/v1/object/public/short-tests/shops/s1/1700-abcde.jpg`;
  assert.ok(isShopMediaUrl(ok, SB, "s1"));
  assert.ok(!isShopMediaUrl(ok, SB, "s2"));
  assert.ok(!isShopMediaUrl("https://evil.example/a.jpg", SB, "s1"));
  assert.ok(!isShopMediaUrl(`${SB}/storage/v1/object/public/short-tests/shops/s1/../x.jpg`, SB, "s1"));
});

test("種類は拡張子で決まり、混ざっていたら null", () => {
  assert.equal(kindOfUrls(["a.mp4", "b.mov"]), "video");
  assert.equal(kindOfUrls(["a.jpg", "b.png"]), "thumbnail");
  assert.equal(kindOfUrls(["a.jpg", "b.mp4"]), null);
  assert.equal(checkShopItems("thumbnail", 1), "画像は 2 枚以上入れてください。");
  assert.equal(checkShopItems("video", 1), null);
  assert.equal(checkShopItems("video", 5), "候補は 4 つまでです。");
});

test("まだ答えていない数（動画は本数、画像は組み合わせの数）", () => {
  const tests = [
    { id: "v", kind: "video" as const, status: "active" },
    { id: "t", kind: "thumbnail" as const, status: "active" },
    { id: "c", kind: "video" as const, status: "closed" },
  ];
  const items = [
    { id: "v1", test_id: "v" }, { id: "v2", test_id: "v" },
    { id: "a", test_id: "t" }, { id: "b", test_id: "t" }, { id: "d", test_id: "t" },
    { id: "c1", test_id: "c" },
  ];
  assert.equal(shopUnitsLeft(tests, items, []), 2 + 3);
  assert.equal(
    shopUnitsLeft(tests, items, [
      { test_id: "v", pair_key: "v1", is_repeat: false },
      { test_id: "t", pair_key: "a|b", is_repeat: false },
      { test_id: "v", pair_key: "v2", is_repeat: true },
    ]),
    1 + 2
  );
});

test("YouTube の動画 ID と URL", async () => {
  const { isYoutubeId, youtubeIdOf, youtubeUrl, youtubeThumb } = await import("../lib/shortShop");
  assert.ok(isYoutubeId("dQw4w9WgXcQ"));
  assert.ok(!isYoutubeId("short"));
  assert.equal(youtubeIdOf(youtubeUrl("dQw4w9WgXcQ")), "dQw4w9WgXcQ");
  assert.equal(youtubeIdOf("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1"), "dQw4w9WgXcQ");
  assert.equal(youtubeIdOf("https://evil.example/shorts/dQw4w9WgXcQ"), null);
  assert.equal(youtubeIdOf("https://abc.supabase.co/x.mp4"), null);
  assert.ok(youtubeThumb("dQw4w9WgXcQ").startsWith("https://i.ytimg.com/"));
});
