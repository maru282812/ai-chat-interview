import type { Request, Response } from "express";
import { env } from "../config/env";
import { HttpError } from "../lib/http";
import {
  aggregate,
  countInTarget,
  estimateCost,
  GENDER_LABELS,
  MEDIUM_LABELS,
  parseTarget,
  SHORT_MIN_OPEN,
  type ShortTestKind,
  type ShortTestMedium,
  type ShortTestStatus,
  cleanParams,
  dateOrNull,
  PARAM_LABELS,
  RIGHTS_LABELS,
  ratingsCsv,
  readResult,
  groupByParam,
  straightLiners,
  rightsStatusOr,
} from "../lib/shortTest";
import { jstDateString } from "../lib/dailyQueue";
import { shortTestRepository } from "../repositories/shortTestRepository";
import { liffAuthService } from "../services/liffAuthService";
import { secureEquals } from "../lib/secureCompare";
import { isShopCode } from "../lib/shortShop";
import { shortShopRepository } from "../repositories/shortTestRepository";
import { shortShopService } from "../services/shortShopService";
import { type IntakeInput, shortTestService } from "../services/shortTestService";

/**
 * ショート評価（動画・サムネの判定）のコントローラ。docs/spec-short-tests.md。
 * 回答者: /liff/shorts（縦スワイプ）。管理: /admin/short-tests。
 * liffController（3,500 行）に足さず別ファイル（missionController と同じ理由）。
 */

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function bearerToken(req: Request): string {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOr404(value: unknown, message = "見つかりません。"): string {
  const s = str(value).trim();
  if (!UUID_RE.test(s)) throw new HttpError(404, message);
  return s;
}

const KINDS: ShortTestKind[] = ["video", "thumbnail"];
const MEDIUMS: ShortTestMedium[] = ["instagram", "youtube", "tiktok", "other"];
const STATUSES: ShortTestStatus[] = ["draft", "queued", "active", "paused", "closed"];
const STATUS_LABELS: Record<ShortTestStatus, string> = { draft: "下書き", queued: "控え", active: "出している", paused: "止めている", closed: "終わり" };

export const PREFECTURES = [
  "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県",
  "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県",
  "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
  "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県",
  "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
];

function httpsUrlOrNull(v: unknown): string | null {
  const s = str(v).trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function testFields(body: Record<string, unknown>) {
  const kind = KINDS.includes(body.kind as ShortTestKind) ? (body.kind as ShortTestKind) : "video";
  const medium = MEDIUMS.includes(body.medium as ShortTestMedium) ? (body.medium as ShortTestMedium) : "instagram";
  const title = str(body.title).trim().slice(0, 120);
  if (!title) throw new HttpError(400, "名前を入れてください。");
  return {
    title,
    kind,
    medium,
    question_text: str(body.question_text).trim().slice(0, 60) || null,
    target: parseTarget(body),
    goal_per_item: clampInt(body.goal_per_item, 1, 5000, 100),
    reward_points: clampInt(body.reward_points, 0, 3, 1),
    note: str(body.note).trim().slice(0, 2000) || null,
    compare: str(body.compare).trim().slice(0, 40) || null,
  };
}

/** ミセトモ・動画づくりからの受け口の鍵。合わなければ 401 / 503 を返して false。 */
function checkIntakeToken(req: Request, res: Response): boolean {
  const token = env.SHORT_INTAKE_TOKEN;
  if (!token) {
    res.status(503).json({ ok: false, error: "SHORT_INTAKE_TOKEN is not configured" });
    return false;
  }
  if (!secureEquals(req.headers.authorization ?? "", `Bearer ${token}`)) {
    res.status(401).json({ ok: false, error: "unauthorized" });
    return false;
  }
  return true;
}

export const shortTestController = {
  // ── 回答者（LIFF）────────────────────────────────────────────

  async liffPage(_req: Request, res: Response): Promise<void> {
    res.render("liff/shorts", {
      title: "ショート評価",
      // 案件一覧（/liff/projects）と同じ LIFF アプリで開く。別の LIFF（SURVEY）だと、
      // そのエンドポイントの外にある /liff/projects へのリンクが LINE の外（Safari）で開き、
      // 「LINEアプリで開いてください」に飛ばされる（2026-12-12 実機で発生）。
      initialData: { liffId: env.LINE_LIFF_ID_MYPAGE || env.LINE_LIFF_ID || "" },
    });
  },

  async feed(req: Request, res: Response): Promise<void> {
    const user = await liffAuthService.verifyIdToken(bearerToken(req));
    const code = str(req.query.shop).trim();
    const shop = isShopCode(code) ? await shortShopRepository.findByCode(code) : null;
    const feed = await shortTestService.getFeed(user.userId, shop?.id ?? null);
    res.json({ ok: true, ...feed });
  },

  /**
   * お店（ミセトモ）のリンクで来た人を、Hibi の会員にしてそのお店の常連として記録する。
   * body: { shop: 印 }。Hibi の公式アカウントの友だちでなければ、友だち追加の URL も返す。
   */
  async join(req: Request, res: Response): Promise<void> {
    const user = await liffAuthService.verifyIdToken(bearerToken(req));
    const code = str((req.body ?? {}).shop).trim();
    if (!isShopCode(code)) throw new HttpError(404, "このリンクは使えません。お店の LINE からもう一度開いてください。");
    const { shop, isNew } = await shortShopService.join(code, user.userId, user.displayName ?? null);
    const friend = await shortShopService.friendState(user.userId);
    res.json({ ok: true, shopName: shop.name, reward: shop.reward, isNew, ...friend });
  },

  async available(req: Request, res: Response): Promise<void> {
    const user = await liffAuthService.verifyIdToken(bearerToken(req));
    const has = await shortTestService.hasCards(user.userId);
    res.json({ ok: true, available: has });
  },

  async rate(req: Request, res: Response): Promise<void> {
    const user = await liffAuthService.verifyIdToken(bearerToken(req));
    const b = (req.body ?? {}) as Record<string, unknown>;
    const watchMs =
      typeof b.watchMs === "number" && Number.isFinite(b.watchMs) ? Math.min(600000, Math.max(0, Math.round(b.watchMs))) : null;
    const otherItemId = b.otherItemId ? uuidOr404(b.otherItemId) : null;
    const result = await shortTestService.rate(user.userId, {
      testId: uuidOr404(b.testId),
      itemId: uuidOr404(b.itemId),
      otherItemId,
      verdict: str(b.verdict),
      watchMs,
      isRepeat: b.isRepeat === true,
    });
    res.json({ ok: true, ...result });
  },

  // ── 管理画面 ──────────────────────────────────────────────

  // ── ミセトモ（お店）から。Authorization: Bearer SHORT_INTAKE_TOKEN ──────────────

  async shopUpsert(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    res.json({ ok: true, shop: await shortShopService.upsert(req.body ?? {}) });
  },

  async shopUploadUrl(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    res.json({ ok: true, ...(await shortShopService.uploadUrl(req.body ?? {})) });
  },

  async shopCreateTest(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    res.status(201).json({ ok: true, ...(await shortShopService.createTest(req.body ?? {})) });
  },

  async shopCreateYoutubeTest(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    res.status(201).json({ ok: true, ...(await shortShopService.createYoutubeTest(req.body ?? {})) });
  },

  async shopSummary(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    res.json({ ok: true, ...(await shortShopService.summary(req.body ?? {})) });
  },

  async shopCloseTest(req: Request, res: Response): Promise<void> {
    if (!checkIntakeToken(req, res)) return;
    await shortShopService.closeTest(req.body ?? {});
    res.json({ ok: true });
  },

  /** 補充の受け口。Authorization: Bearer SHORT_INTAKE_TOKEN。 */
  async intake(req: Request, res: Response): Promise<void> {
    const token = env.SHORT_INTAKE_TOKEN;
    if (!token) {
      res.status(503).json({ ok: false, error: "SHORT_INTAKE_TOKEN is not configured" });
      return;
    }
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }
    const body = (req.body ?? {}) as IntakeInput;
    const out = await shortTestService.intake(body);
    res.status(out.duplicate ? 200 : 201).json({ ok: true, ...out });
  },

  async adminIndex(_req: Request, res: Response): Promise<void> {
    await shortTestService.refillIfDue(true);
    const tests = await shortTestRepository.list();
    const items = await shortTestRepository.listItems(tests.map((t) => t.id));
    const counts = countInTarget(tests, await shortTestRepository.listCountRows(tests.map((t) => t.id)));
    const rows = tests.map((t) => {
      const its = items.filter((i) => i.test_id === t.id);
      const got = its.reduce((s, i) => s + (counts.get(i.id) ?? 0), 0);
      const goal = its.length * t.goal_per_item;
      return { ...t, itemCount: its.length, got, goal };
    });
    const openCount = rows.filter((r) => r.status === "active" && r.got < r.goal).length;
    const queuedCount = rows.filter((r) => r.status === "queued").length;
    res.render("admin/short-tests/index", {
      title: "ショート評価",
      rows,
      openCount,
      queuedCount,
      SHORT_MIN_OPEN,
      MEDIUM_LABELS,
      STATUS_LABELS,
    });
  },

  async adminNew(_req: Request, res: Response): Promise<void> {
    res.render("admin/short-tests/form", {
      title: "ショート評価を作る",
      test: null,
      MEDIUM_LABELS,
      GENDER_LABELS,
      PREFECTURES,
    });
  },

  async adminCreate(req: Request, res: Response): Promise<void> {
    const created = await shortTestRepository.create({ ...testFields(req.body ?? {}), status: "draft" });
    res.redirect(`/admin/short-tests/${created.id}`);
  },

  async adminDetail(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const test = await shortTestRepository.getById(id);
    const [items, ratings] = await Promise.all([
      shortTestRepository.listItems([id]),
      shortTestRepository.listTestRatings(id),
    ]);
    // 見ずに押している人（直近 30 日の動画の評価が全部同じ）を外す
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const history = test.kind === "video"
      ? await shortTestRepository.listRecentVerdicts([...new Set(ratings.map((r) => r.line_user_id))], since)
      : [];
    const result = aggregate(test.kind, items, ratings, test.target, test.shop_id, straightLiners(history));
    const read = readResult(result.items);
    const groups = test.compare ? groupByParam(items, result.items, test.compare) : null;
    const est = estimateCost(test.kind, items.length, test.goal_per_item, test.reward_points);
    res.render("admin/short-tests/detail", {
      title: `ショート評価: ${test.title}`,
      test,
      items,
      result,
      read,
      groups,
      est,
      MEDIUM_LABELS,
      GENDER_LABELS,
      STATUS_LABELS,
      PREFECTURES,
      RIGHTS_LABELS,
      PARAM_LABELS,
      todayJst: jstDateString(),
    });
  },

  async adminUpdate(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const test = await shortTestRepository.getById(id);
    const fields = testFields(req.body ?? {});
    // 種類（動画 / サムネ）は評価が入った後に変えると集計が壊れるので、下書きのときだけ変えられる。
    if (test.status !== "draft") fields.kind = test.kind;
    // 参考（他人の動画）が入っているテストにはポイントを付けない（YouTube API ポリシー III.F.3.c）
    const items = await shortTestRepository.listItems([id]);
    if (items.some((i) => i.rights_status === "reference")) fields.reward_points = 0;
    await shortTestRepository.update(id, fields);
    res.redirect(`/admin/short-tests/${id}`);
  },

  async adminStatus(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const next = str(req.params.status) as ShortTestStatus;
    if (!STATUSES.includes(next)) throw new HttpError(400, "状態が不正です。");
    if (next === "active" || next === "queued") {
      const test = await shortTestRepository.getById(id);
      const items = await shortTestRepository.listItems([id]);
      const need = test.kind === "thumbnail" ? 2 : 1;
      if (items.length < need) throw new HttpError(400, `候補を ${need} つ以上入れてからにしてください。`);
    }
    await shortTestRepository.update(id, { status: next });
    res.redirect(`/admin/short-tests/${id}`);
  },

  async adminDelete(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const test = await shortTestRepository.getById(id);
    if (test.status !== "draft") throw new HttpError(400, "消せるのは下書きだけです。止めるか終わりにしてください。");
    await shortTestRepository.remove(id);
    res.redirect("/admin/short-tests");
  },

  async adminAddItem(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const mediaUrl = httpsUrlOrNull(b.media_url);
    if (!mediaUrl) throw new HttpError(400, "動画か画像の https の URL が要ります。");
    const items = await shortTestRepository.listItems([id]);
    const label = str(b.label).trim().slice(0, 60) || `候補 ${String.fromCharCode(65 + (items.length % 26))}`;
    const dur = Number(b.duration_sec);
    await shortTestRepository.addItem({
      test_id: id,
      label,
      media_url: mediaUrl,
      poster_url: httpsUrlOrNull(b.poster_url),
      duration_sec: Number.isFinite(dur) && dur > 0 ? Math.min(600, Math.round(dur * 100) / 100) : null,
      sort_order: items.length,
    });
    if (str(b.via) === "fetch") {
      res.json({ ok: true });
      return;
    }
    res.redirect(`/admin/short-tests/${id}`);
  },

  /** 候補の権利・使える期限・設計図の項目（migration 126）。 */
  async adminItemMeta(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const itemId = uuidOr404(req.params.itemId);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const test = await shortTestRepository.getById(id);
    const items = await shortTestRepository.listItems([id]);
    const item = items.find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, "候補がありません。");
    let rights = rightsStatusOr(b.rights_status, item.rights_status);
    // ポイント付きのテストに参考（他人の動画）は入れない。YouTube の埋め込みは参考のまま
    if (item.media_url.startsWith("https://www.youtube.com/")) rights = "reference";
    else if (rights === "reference" && test.reward_points > 0) throw new HttpError(400, "ポイント付きのテストに参考（他人の動画）は入れられません。");
    await shortTestRepository.updateItemMeta(id, itemId, {
      rights_status: rights,
      rights_until: dateOrNull(b.rights_until),
      rights_note: str(b.rights_note).trim().slice(0, 200) || null,
      params: cleanParams(b),
    });
    res.redirect(`/admin/short-tests/${id}#item-${itemId}`);
  },

  /** 評価の CSV（LINE の ID は出さず、テストごとの通し番号にする）。 */
  async adminCsv(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const test = await shortTestRepository.getById(id);
    const [items, ratings] = await Promise.all([shortTestRepository.listItems([id]), shortTestRepository.listTestRatings(id)]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="short-test-${id.slice(0, 8)}.csv"`);
    res.send(ratingsCsv(test, items, ratings));
  },

  async adminRemoveItem(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const itemId = uuidOr404(req.params.itemId);
    await shortTestRepository.removeItem(id, itemId);
    res.redirect(`/admin/short-tests/${id}`);
  },

  /** ブラウザから Storage へ直接上げる署名付き URL（大きい動画を Worker に通さない）。 */
  async adminUploadUrl(req: Request, res: Response): Promise<void> {
    const id = uuidOr404(req.params.id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const mime = str(b.mimeType);
    const ext = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[mime];
    if (!ext) throw new HttpError(400, "mp4 / mov / webm / jpg / png / webp だけ上げられます。");
    const rand = Math.random().toString(36).slice(2, 10);
    const path = `${id}/${Date.now()}-${rand}.${ext}`;
    const urls = await shortTestRepository.createUploadUrl(path);
    res.json({ ok: true, ...urls });
  },
};
