import { jstDateString } from "../lib/dailyQueue";
import { HttpError } from "../lib/http";
import {
  type ShortCard,
  ageOn,
  buildFeed,
  checkRating,
  countInTarget,
  countTodayPaid,
  SHORT_DAILY_CAP,
  SHORT_DAILY_TOTAL_CAP,
  SHORT_MIN_WATCH_MS,
} from "../lib/shortTest";
import { shortTestRepository, type ShortTestItem } from "../repositories/shortTestRepository";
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
  items: Array<{ id: string; mediaUrl: string; posterUrl: string | null; durationSec: number | null }>;
}

function jstMidnightIso(today: string): string {
  return new Date(`${today}T00:00:00+09:00`).toISOString();
}

const DEFAULT_QUESTION = { video: "このまま続けて見たい？", thumbnail: "どっちを押したくなる？" } as const;

export const shortTestService = {
  async getFeed(lineUserId: string): Promise<{ cards: ShortFeedCard[]; todayCount: number; todayPaid: number; dailyCap: number; dailyTotalCap: number; minWatchMs: number }> {
    const today = jstDateString();
    const since = jstMidnightIso(today);
    const tests = await shortTestRepository.listActive();
    const testIds = tests.map((t) => t.id);
    const [items, profile, userRatings, todayCount, countRows] = await Promise.all([
      shortTestRepository.listItems(testIds),
      shortTestRepository.getProfile(lineUserId),
      shortTestRepository.listUserRatings(lineUserId, testIds),
      shortTestRepository.countUserRatingsSince(lineUserId, since),
      shortTestRepository.listCountRows(testIds),
    ]);
    const itemCounts = countInTarget(tests, countRows);
    const todayPaid = countTodayPaid(tests, userRatings, since);

    const cards = buildFeed({ tests, items, userRatings, itemCounts, profile, todayJst: today, todayCount, todayPaid, rng: Math.random });
    const testById = new Map(tests.map((t) => [t.id, t]));
    const itemById = new Map(items.map((i) => [i.id, i]));
    const view = (i: ShortTestItem) => ({ id: i.id, mediaUrl: i.media_url, posterUrl: i.poster_url, durationSec: i.duration_sec });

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
        items: its.map(view),
      });
    }
    return { cards: out, todayCount, todayPaid, dailyCap: SHORT_DAILY_CAP, dailyTotalCap: SHORT_DAILY_TOTAL_CAP, minWatchMs: SHORT_MIN_WATCH_MS };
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
  ): Promise<{ pointsAwarded: number; todayCount: number; todayPaid: number }> {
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

    const check = checkRating({
      test,
      testItemIds: items.map((i) => i.id),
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
    });
    if (!check.ok) throw new HttpError(check.status, check.message);
    if (!test) throw new HttpError(404, "このテストは終わりました。");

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
    return { pointsAwarded, todayCount: todayCount + 1, todayPaid: todayPaid + (check.paid ? 1 : 0) };
  },
};
