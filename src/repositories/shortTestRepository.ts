import { supabase } from "../config/supabase";
import type {
  ShortItemLike,
  ShortRatingLike,
  RightsStatus,
  ShortTarget,
  ShortTestKind,
  ShortTestMedium,
  ShortTestStatus,
} from "../lib/shortTest";
import { requireData, throwIfError } from "./baseRepository";

/**
 * ショート評価（動画・サムネの判定）の永続化層。docs/spec-short-tests.md。
 * 何を出すか・受け付けてよいかは純関数 src/lib/shortTest.ts。ここは DB だけ。
 */

export const SHORT_BUCKET = "short-tests" as const;

export interface ShortTest {
  id: string;
  title: string;
  kind: ShortTestKind;
  medium: ShortTestMedium;
  question_text: string | null;
  target: ShortTarget;
  goal_per_item: number;
  reward_points: number;
  status: ShortTestStatus;
  client_id: string | null;
  note: string | null;
  source: string;
  source_ref: string | null;
  shop_id: string | null;
  compare: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShortTestItem extends ShortItemLike {
  label: string;
  media_url: string;
  poster_url: string | null;
  rights_status: RightsStatus;
  rights_until: string | null;
  rights_note: string | null;
  params: Record<string, unknown>;
  created_at: string;
}

export type ShortTestRating = ShortRatingLike & { id: string };

const RATING_COLS =
  "id,test_id,item_id,other_item_id,line_user_id,verdict,watch_ms,is_repeat,pair_key,gender,age,prefecture,via_shop,created_at";

export const shortTestRepository = {
  async list(): Promise<ShortTest[]> {
    const { data, error } = await supabase.from("short_tests").select("*").order("created_at", { ascending: false });
    throwIfError(error);
    return (data ?? []) as ShortTest[];
  },

  async listActive(): Promise<ShortTest[]> {
    const { data, error } = await supabase.from("short_tests").select("*").eq("status", "active");
    throwIfError(error);
    return (data ?? []) as ShortTest[];
  },

  async listByStatus(statuses: ShortTestStatus[]): Promise<ShortTest[]> {
    const { data, error } = await supabase.from("short_tests").select("*").in("status", statuses);
    throwIfError(error);
    return (data ?? []) as ShortTest[];
  },

  async findBySource(source: string, sourceRef: string): Promise<ShortTest | null> {
    const { data, error } = await supabase
      .from("short_tests").select("*").eq("source", source).eq("source_ref", sourceRef).maybeSingle();
    throwIfError(error);
    return (data as ShortTest | null) ?? null;
  },

  async setStatusMany(ids: string[], status: ShortTestStatus, onlyFrom: ShortTestStatus): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await supabase
      .from("short_tests")
      .update({ status, updated_at: new Date().toISOString() })
      .in("id", ids)
      .eq("status", onlyFrom);
    throwIfError(error);
  },

  async uploadFile(path: string, body: ArrayBuffer, contentType: string): Promise<string> {
    const { error } = await supabase.storage.from(SHORT_BUCKET).upload(path, body, { contentType, upsert: false });
    throwIfError(error);
    return supabase.storage.from(SHORT_BUCKET).getPublicUrl(path).data.publicUrl;
  },

  async getById(id: string): Promise<ShortTest> {
    const { data, error } = await supabase.from("short_tests").select("*").eq("id", id).maybeSingle();
    throwIfError(error);
    return requireData(data as ShortTest | null, "テストが見つかりません。");
  },

  async create(input: Partial<ShortTest>): Promise<ShortTest> {
    const { data, error } = await supabase.from("short_tests").insert(input).select("*").single();
    throwIfError(error);
    return data as ShortTest;
  },

  async update(id: string, patch: Partial<ShortTest>): Promise<void> {
    const { error } = await supabase
      .from("short_tests")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id);
    throwIfError(error);
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from("short_tests").delete().eq("id", id);
    throwIfError(error);
  },

  async listItems(testIds: string[]): Promise<ShortTestItem[]> {
    if (testIds.length === 0) return [];
    const { data, error } = await supabase
      .from("short_test_items")
      .select("*")
      .in("test_id", testIds)
      .order("sort_order", { ascending: true });
    throwIfError(error);
    return ((data ?? []) as ShortTestItem[]).map((i) => ({
      ...i,
      duration_sec: i.duration_sec === null ? null : Number(i.duration_sec),
    }));
  },

  async addItem(input: {
    test_id: string;
    label: string;
    media_url: string;
    poster_url: string | null;
    duration_sec: number | null;
    sort_order: number;
    rights_status?: RightsStatus;
    rights_until?: string | null;
    rights_note?: string | null;
    params?: Record<string, unknown>;
  }): Promise<void> {
    const { error } = await supabase.from("short_test_items").insert(input);
    throwIfError(error);
  },

  /** 権利・期限・設計図の項目だけ変える（評価の比べ方は変わらないので、出している途中でも変えてよい）。 */
  async updateItemMeta(
    testId: string,
    itemId: string,
    fields: { rights_status: RightsStatus; rights_until: string | null; rights_note: string | null; params: Record<string, unknown> }
  ): Promise<void> {
    const { error } = await supabase.from("short_test_items").update(fields).eq("id", itemId).eq("test_id", testId);
    throwIfError(error);
  },

  async removeItem(testId: string, itemId: string): Promise<void> {
    const { error } = await supabase.from("short_test_items").delete().eq("id", itemId).eq("test_id", testId);
    throwIfError(error);
  },

  /** この人の評価（出すもの・受け付けの判定に使う）。テストを絞れるときは絞る。 */
  async listUserRatings(lineUserId: string, testIds?: string[]): Promise<ShortTestRating[]> {
    let q = supabase.from("short_test_ratings").select(RATING_COLS).eq("line_user_id", lineUserId);
    if (testIds) {
      if (testIds.length === 0) return [];
      q = q.in("test_id", testIds);
    }
    const { data, error } = await q;
    throwIfError(error);
    return (data ?? []) as ShortTestRating[];
  },

  async countUserRatingsSince(lineUserId: string, sinceIso: string): Promise<number> {
    const { count, error } = await supabase
      .from("short_test_ratings")
      .select("id", { count: "exact", head: true })
      .eq("line_user_id", lineUserId)
      .gte("created_at", sinceIso);
    throwIfError(error);
    return count ?? 0;
  },

  /** この人たちの直近の動画の評価（見ずに押している人の判定用）。全部のテストから。 */
  async listRecentVerdicts(
    lineUserIds: string[],
    sinceIso: string
  ): Promise<Array<Pick<ShortTestRating, "line_user_id" | "verdict" | "is_repeat">>> {
    const out: Array<Pick<ShortTestRating, "line_user_id" | "verdict" | "is_repeat">> = [];
    for (let i = 0; i < lineUserIds.length; i += 200) {
      const chunk = lineUserIds.slice(i, i + 200);
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("short_test_ratings")
          .select("line_user_id,verdict,is_repeat")
          .in("line_user_id", chunk)
          .in("verdict", ["keep", "skip"])
          .gte("created_at", sinceIso)
          .order("created_at", { ascending: true })
          .range(from, from + 999);
        throwIfError(error);
        const rows = (data ?? []) as Array<Pick<ShortTestRating, "line_user_id" | "verdict" | "is_repeat">>;
        out.push(...rows);
        if (rows.length < 1000) break;
      }
    }
    return out;
  },

  async listTestRatings(testId: string): Promise<ShortTestRating[]> {
    const out: ShortTestRating[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("short_test_ratings")
        .select(RATING_COLS)
        .eq("test_id", testId)
        .order("created_at", { ascending: true })
        .range(from, from + PAGE - 1);
      throwIfError(error);
      const rows = (data ?? []) as ShortTestRating[];
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  },

  /** 候補の数え上げ用の行（属性の焼き付け込み）。条件に合う分だけ数えるのは countInTarget。 */
  async listCountRows(testIds: string[]): Promise<
    Array<{ test_id: string; item_id: string; other_item_id: string | null; is_repeat: boolean; gender: string | null; age: number | null; prefecture: string | null; via_shop: boolean }>
  > {
    const out: Array<{ test_id: string; item_id: string; other_item_id: string | null; is_repeat: boolean; gender: string | null; age: number | null; prefecture: string | null; via_shop: boolean }> = [];
    if (testIds.length === 0) return out;
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("short_test_ratings")
        .select("test_id,item_id,other_item_id,is_repeat,gender,age,prefecture,via_shop")
        .in("test_id", testIds)
        .eq("is_repeat", false)
        .range(from, from + PAGE - 1);
      throwIfError(error);
      const rows = (data ?? []) as typeof out;
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  },

  async insertRating(input: Omit<ShortRatingLike, "created_at">): Promise<{ id: string }> {
    const { data, error } = await supabase.from("short_test_ratings").insert(input).select("id").single();
    throwIfError(error);
    return data as { id: string };
  },

  async getProfile(lineUserId: string): Promise<{ gender: string | null; birth_date: string | null; prefecture: string | null }> {
    const { data, error } = await supabase
      .from("user_profiles")
      .select("gender,birth_date,prefecture")
      .eq("line_user_id", lineUserId)
      .maybeSingle();
    throwIfError(error);
    const row = (data ?? {}) as Record<string, string | null>;
    return { gender: row.gender ?? null, birth_date: row.birth_date ?? null, prefecture: row.prefecture ?? null };
  },

  /** 評価は user_profiles への FK なので、プロフィール未入力の人にも空の行を先に作る（既存の行は壊さない）。 */
  async ensureProfileRow(lineUserId: string): Promise<void> {
    const { error } = await supabase
      .from("user_profiles")
      .upsert({ line_user_id: lineUserId }, { onConflict: "line_user_id", ignoreDuplicates: true });
    throwIfError(error);
  },

  /** 管理画面のブラウザから直接 Storage へ上げるための署名付き URL。 */
  async createUploadUrl(path: string): Promise<{ signedUrl: string; publicUrl: string }> {
    const { data, error } = await supabase.storage.from(SHORT_BUCKET).createSignedUploadUrl(path);
    throwIfError(error);
    const { data: pub } = supabase.storage.from(SHORT_BUCKET).getPublicUrl(path);
    return { signedUrl: (data as { signedUrl: string }).signedUrl, publicUrl: pub.publicUrl };
  },
};

// ── お店（ミセトモ）。第 2 段 ─────────────────────────────────

export interface ShortShop {
  id: string;
  source: string;
  shop_ref: string;
  name: string;
  reward: string | null;
  code: string;
  created_at: string;
  updated_at: string;
}

export interface ShortShopMember {
  shop_id: string;
  line_user_id: string;
  joined_at: string;
  rewarded_at: string | null;
  is_new: boolean;
}

export const shortShopRepository = {
  async findByRef(source: string, shopRef: string): Promise<ShortShop | null> {
    const { data, error } = await supabase
      .from("short_shops").select("*").eq("source", source).eq("shop_ref", shopRef).maybeSingle();
    throwIfError(error);
    return (data as ShortShop | null) ?? null;
  },

  async findByCode(code: string): Promise<ShortShop | null> {
    const { data, error } = await supabase.from("short_shops").select("*").eq("code", code).maybeSingle();
    throwIfError(error);
    return (data as ShortShop | null) ?? null;
  },

  async listByIds(ids: string[]): Promise<ShortShop[]> {
    if (ids.length === 0) return [];
    const { data, error } = await supabase.from("short_shops").select("*").in("id", ids);
    throwIfError(error);
    return (data ?? []) as ShortShop[];
  },

  async create(input: { source: string; shop_ref: string; name: string; reward: string | null; code: string }): Promise<ShortShop> {
    const { data, error } = await supabase.from("short_shops").insert(input).select("*").single();
    throwIfError(error);
    return data as ShortShop;
  },

  async update(id: string, patch: Partial<Pick<ShortShop, "name" | "reward">>): Promise<ShortShop> {
    const { data, error } = await supabase
      .from("short_shops")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .single();
    throwIfError(error);
    return data as ShortShop;
  },

  async listMemberships(lineUserId: string): Promise<ShortShopMember[]> {
    const { data, error } = await supabase.from("short_shop_members").select("*").eq("line_user_id", lineUserId);
    throwIfError(error);
    return (data ?? []) as ShortShopMember[];
  },

  async getMembership(shopId: string, lineUserId: string): Promise<ShortShopMember | null> {
    const { data, error } = await supabase
      .from("short_shop_members").select("*").eq("shop_id", shopId).eq("line_user_id", lineUserId).maybeSingle();
    throwIfError(error);
    return (data as ShortShopMember | null) ?? null;
  },

  /** 常連として記録する。もう入っていれば何もしない。 */
  async addMember(shopId: string, lineUserId: string, isNew: boolean): Promise<void> {
    const { error } = await supabase
      .from("short_shop_members")
      .upsert({ shop_id: shopId, line_user_id: lineUserId, is_new: isNew }, { onConflict: "shop_id,line_user_id", ignoreDuplicates: true });
    throwIfError(error);
  },

  /** お礼が出た日時を残す（最初の 1 回だけ）。 */
  async markRewarded(shopId: string, lineUserId: string): Promise<string | null> {
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("short_shop_members")
      .update({ rewarded_at: now })
      .eq("shop_id", shopId)
      .eq("line_user_id", lineUserId)
      .is("rewarded_at", null)
      .select("rewarded_at");
    throwIfError(error);
    const rows = (data ?? []) as Array<{ rewarded_at: string }>;
    return rows[0]?.rewarded_at ?? null;
  },

  async countMembers(shopId: string): Promise<{ members: number; newMembers: number }> {
    const [all, fresh] = await Promise.all([
      supabase.from("short_shop_members").select("line_user_id", { count: "exact", head: true }).eq("shop_id", shopId),
      supabase.from("short_shop_members").select("line_user_id", { count: "exact", head: true }).eq("shop_id", shopId).eq("is_new", true),
    ]);
    throwIfError(all.error);
    throwIfError(fresh.error);
    return { members: all.count ?? 0, newMembers: fresh.count ?? 0 };
  },

  async listShopTests(shopId: string): Promise<ShortTest[]> {
    const { data, error } = await supabase
      .from("short_tests").select("*").eq("shop_id", shopId).order("created_at", { ascending: false }).limit(20);
    throwIfError(error);
    return (data ?? []) as ShortTest[];
  },
};
