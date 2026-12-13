import express from "express";
import { env } from "./config/env";
import { adminAuthMiddleware } from "./middleware/adminAuth";
import { adminActionLog } from "./middleware/adminActionLog";
import { adminCsrfMiddleware } from "./middleware/adminCsrf";
import { adminLocals } from "./middleware/adminLocals";
import { perfTiming } from "./middleware/perfTiming";
import { shortTestController } from "./controllers/shortTestController";
import { asyncHandler, errorHandler } from "./lib/http";
import { adminRoutes } from "./routes/adminRoutes";
import { liffRoutes } from "./routes/liffRoutes";
import { webhookRoutes } from "./routes/webhookRoutes";
import { cronRoutes } from "./routes/cronRoutes";
import { mentalProxyRoutes } from "./routes/mentalProxyRoutes";
import { partnerAdminRoutes } from "./routes/partnerAdminRoutes";
import { surveyPreviewController } from "./controllers/surveyPreviewController";
import { partnerRoutes } from "./routes/partnerRoutes";
import { registerAdminChatTools } from "./services/adminChat/registerTools";
import { renderCompiled } from "./lib/compiledViews";
import { assetUrl, serveCompiledAsset } from "./lib/compiledAssets";

/**
 * express が view の絶対パスを組み立てるための基準ディレクトリ。
 * プリコンパイル済みビューを使うので実際にこの場所を読みには行かないが、
 * express の内部処理（パス結合）に必要なので名目上の値を渡す。
 */
const VIEWS_ROOT = "/views";

/**
 * express が渡してくる絶対パス（VIEWS_ROOT + "/" + name + ".ejs"）を、
 * compiledViews のキー（views ルートからの相対パス・拡張子なし）へ戻す。
 */
function toViewKey(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\.ejs$/, "");
  const idx = normalized.indexOf(`${VIEWS_ROOT}/`);
  return idx >= 0 ? normalized.slice(idx + VIEWS_ROOT.length + 1) : normalized.replace(/^\//, "");
}

/**
 * express 既定の View クラスは、描画前に `fs.existsSync` でテンプレートの実在を確認し、
 * 見つからなければ「Failed to lookup view」で失敗する（express/lib/application.js:558）。
 * プリコンパイル済みビューは FS 上に無いので、その探索を丸ごと差し替える。
 *
 * ここで `path` を素通しし、実際の解決は app.engine 側（toViewKey → renderCompiled）に任せる。
 */
class CompiledView {
  public readonly name: string;
  public readonly path: string;
  private readonly engineFn: (
    filePath: string,
    options: unknown,
    callback: (e: Error | null, rendered?: string) => void
  ) => void;

  constructor(
    name: string,
    opts: {
      defaultEngine?: string;
      root?: string | string[];
      engines: Record<string, CompiledView["engineFn"]>;
    }
  ) {
    this.name = name;
    const ext = name.endsWith(".ejs") ? "" : ".ejs";
    this.path = `${VIEWS_ROOT}/${name}${ext}`;
    const engine = opts.engines[".ejs"];
    if (!engine) throw new Error("ejs engine is not registered");
    this.engineFn = engine;
  }

  render(options: unknown, callback: (e: Error | null, rendered?: string) => void): void {
    this.engineFn(this.path, options, callback);
  }
}

export function createApp() {
  const app = express();

  // 管理画面AIチャットが使えるツールを登録する（docs/impl-admin-ai-chat.md）
  registerAdminChatTools();

  // ビューはプリコンパイル済みのものを使う（src/views/_compiled.ts）。
  // 実行時に FS からテンプレートを読まないため、Cloudflare Workers でも動く。
  // Vercel / ローカルでも同じ経路を通す（環境で描画方式を変えると片方だけ壊れるため）。
  // 再生成: npm run build:views
  app.set("view engine", "ejs");
  app.engine("ejs", (filePath, options, callback) => {
    try {
      // express は views ルート + 拡張子を付けた絶対パスを渡してくる。
      // compiledViews 側のキー（views からの相対パス・拡張子なし）へ戻す。
      const key = toViewKey(filePath);
      callback(null, renderCompiled(key, options as Record<string, unknown>));
    } catch (e) {
      callback(e as Error);
    }
  });
  // express が絶対パスを組み立てるための基準（実際に読みには行かない）
  app.set("views", VIEWS_ROOT);
  // 既定の View は FS 実在チェックをするので、プリコンパイル用に差し替える
  app.set("view", CompiledView);

  app.use((_req, res, next) => {
    const originalRender = res.render.bind(res);
    res.render = ((view: string, options?: unknown, callback?: unknown) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return originalRender(view, options as never, callback as never);
    }) as typeof res.render;
    // 静的資産のキャッシュ破棄用 URL を全ビューへ配る（admin も LIFF も使う）。
    // ⚠ `/public/styles.css` を直書きすると、デプロイ直後に
    // 「新しい HTML ＋ 1時間キャッシュされた古い CSS」でレイアウトが崩れる。
    res.locals.assetUrl = assetUrl;
    // LIFF の画面が「開いた LIFF アプリと違う ID」で失敗したときに試し直す候補（liff-auth.ejs）。
    // 同じチャネルの公開 ID だけ（秘密ではない）。
    res.locals.knownLiffIds = [env.LINE_LIFF_ID_MYPAGE, env.LINE_LIFF_ID_SURVEY, env.LINE_LIFF_ID].filter(
      (v, i, a): v is string => Boolean(v) && a.indexOf(v) === i
    );
    next();
  });

  // 静的ファイルは埋め込み済みのものを返す（src/public/_compiled.ts）。
  // Workers には FS が無く express.static が使えないため。
  // Node でも同じ経路を通す（環境で配信方式を変えると片方だけ壊れるため）。
  // 再生成: npm run build:assets
  app.use("/public", serveCompiledAsset);
  app.use("/webhooks/line", express.raw({ type: "application/json" }));
  // ⚠ raw で読み終えたパスに後続のボディパーサを通してはいけない。
  //
  // Node ではストリームが消費済みなら express.json() は素通りするが、
  // Cloudflare Workers ではそうならない。アダプタ（workers/expressAdapter.ts）は
  // body-parser の誤判定を避けるため req.complete=false / socket.readable=true を
  // 意図的に維持しており、その状態だと json() が「まだ読める」と判断して
  // 二度目の読み取りに入り、永久に end を待って**ハングする**。
  // 結果 res.end が呼ばれず、Workers ランタイムがリクエストを強制終了して 500
  // （error code: 1101）を返す＝LINE Webhook が全滅する。
  //
  // 2026-08-29 に workerd（wrangler dev --local）で再現・修正を実測。
  // 最小構成では raw 単体は正常。raw の直後に「パス限定なしの」json を置いた
  // ときだけ再現する。Node 側の挙動は変わらない（元から素通りしていた）。
  const rawBodyPaths = ["/webhooks/line"];
  const jsonParser = express.json({ limit: "10mb" });
  app.use((req, res, next) => {
    if (rawBodyPaths.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  // 計測ビーコンだけは「壊れた JSON でも 204」を守る。express.json() はパース失敗を
  // throw し、それはルートの try/catch より前で起きるためルート側では捕まえられない。
  // ここで本ルートのパースエラーだけを body={} に丸め、計測が 500 を出さないようにする
  // （他のエンドポイントの 400/500 挙動は変えない）。
  app.use((err: unknown, req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if ((req.path === "/liff/behavior-beacon" || req.path === "/liff/auth-beacon") && err instanceof SyntaxError) {
      req.body = {};
      next();
      return;
    }
    next(err);
  });
  // urlencoded も json と同じ理由で raw 済みパスを避ける（上のコメント参照）。
  const urlencodedParser = express.urlencoded({ extended: true, limit: "10mb" });
  app.use((req, res, next) => {
    if (rawBodyPaths.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
      next();
      return;
    }
    urlencodedParser(req, res, next);
  });

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      environment: env.NODE_ENV
    });
  });

  app.use("/webhooks", webhookRoutes);
  app.use("/api/cron", cronRoutes);
  // ショート評価の補充（動画づくりなどが控えの候補を入れる）。鍵は SHORT_INTAKE_TOKEN。docs/spec-short-tests.md
  app.post("/api/short-tests/intake", asyncHandler(shortTestController.intake));
  // ミセトモのお店が常連に聞く（第 2 段）。鍵は同じ SHORT_INTAKE_TOKEN。docs/spec-short-tests.md「お店（第 2 段）」
  app.post("/api/short-shops/upsert", asyncHandler(shortTestController.shopUpsert));
  app.post("/api/short-shops/upload-url", asyncHandler(shortTestController.shopUploadUrl));
  app.post("/api/short-shops/tests", asyncHandler(shortTestController.shopCreateTest));
  app.post("/api/short-shops/youtube-tests", asyncHandler(shortTestController.shopCreateYoutubeTest));
  app.post("/api/short-shops/summary", asyncHandler(shortTestController.shopSummary));
  app.post("/api/short-shops/tests/close", asyncHandler(shortTestController.shopCloseTest));
  app.use("/api/mental", mentalProxyRoutes);
  // 調査票プレビュー（読み取り専用・HTML を返す）。
  // **partnerRoutes より先に置く**。partnerRoutes はルータ全体に JSON 前提の
  // 認証ミドルウェアを掛けており、iframe からの GET（ヘッダを付けられない）を
  // 通せないため、このルートだけ独自に鍵とスコープを検証する。
  app.get(
    "/api/partner/surveys/:id/preview",
    asyncHandler(surveyPreviewController.preview)
  );
  // 会員ポータル（hibi-portal）向けパートナーAPI（docs/partner-api.md）。
  // 認証は X-Partner-Key（partnerRoutes 内でルータ全体に適用）。
  app.use("/api/partner", partnerRoutes);
  // 運営専用API（docs/partner-api.md §8）。ポータルの /ops から案件を店舗へ割り当てる。
  // 認証は X-Partner-Admin-Key（PARTNER_ADMIN_API_KEY・店舗用の鍵とは別物）。
  app.use("/api/partner-admin", partnerAdminRoutes);
  // 管理画面の HTML はキャッシュさせない。
  // 一覧の「ロウデータ列」「Code」「Next」はサーバーが並び順から計算して描くため、
  // 並べ替えたあと読み直したときに古いものを返されると「並べ替えたのに列が
  // 直っていない」ように見える（ETag だけ付いていて Cache-Control が無かった）。
  // 配信物(/public)は指紋付きURLで別管理なのでここには含めない。
  app.use("/admin", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, must-revalidate");
    next();
  }, adminAuthMiddleware, adminCsrfMiddleware, adminActionLog, adminLocals, adminRoutes);
  app.use("/liff", perfTiming, liffRoutes);

  app.get("/", (_req, res) => {
    res.redirect("/admin");
  });

  app.use(errorHandler);
  return app;
}
