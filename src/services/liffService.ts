import { env } from "../config/env";
import { logger } from "../lib/logger";
import { liffEntrypointRepository } from "../repositories/liffEntrypointRepository";
import type { LineMenuAction, LiffEntrypoint } from "../types/domain";

interface ResolveLaunchInput {
  liffPath?: string | null;
  defaultEntryKey?: string | null;
  params?: Record<string, string | null | undefined>;
}

export interface ResolvedLiffLaunch {
  entryKey: string | null;
  title: string;
  path: string;
  url: string;
  liffId: string | null;
  requiresLiffAuth: boolean;
  settings: Record<string, unknown> | null;
}

type ManagedLiffEntryKey = "rant" | "diary" | "personality" | "mypage" | "survey";

const fallbackEntrypoints: Record<ManagedLiffEntryKey, LiffEntrypoint> = {
  rant: {
    id: "fallback-rant",
    entry_key: "rant",
    title: "本音・悩み",
    path: "/liff/rant",
    entry_type: "rant",
    settings_json: {},
    is_active: true,
    created_at: "",
    updated_at: ""
  },
  diary: {
    id: "fallback-diary",
    entry_key: "diary",
    title: "今日の気持ち",
    path: "/liff/diary",
    entry_type: "diary",
    settings_json: {},
    is_active: true,
    created_at: "",
    updated_at: ""
  },
  personality: {
    id: "fallback-personality",
    entry_key: "personality",
    title: "性格診断",
    path: "/liff/personality",
    entry_type: "personality",
    settings_json: {},
    is_active: true,
    created_at: "",
    updated_at: ""
  },
  mypage: {
    id: "fallback-mypage",
    entry_key: "mypage",
    title: "マイページ",
    path: "/liff/mypage",
    entry_type: "mypage",
    settings_json: {},
    is_active: true,
    created_at: "",
    updated_at: ""
  },
  survey: {
    id: "fallback-survey",
    entry_key: "survey",
    title: "アンケート",
    path: "/liff/survey",
    entry_type: "survey_support",
    settings_json: {},
    is_active: true,
    created_at: "",
    updated_at: ""
  }
};

const canonicalTitles: Partial<Record<ManagedLiffEntryKey, string>> = {
  rant: "本音・悩み投稿",
  diary: "今日の気持ち・日記",
  personality: "性格診断",
  mypage: "マイページ",
  survey: "アンケート"
};

function trimToNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function inferEntryKeyFromPath(path: string): string | null {
  const match = /^\/liff\/([^/?#]+)/.exec(path);
  return match?.[1]?.trim() ?? null;
}

function getLiffId(entry: LiffEntrypoint | null): string | null {
  const entryKey = entry?.entry_key ?? null;
  if (entryKey === "rant" && env.LINE_LIFF_ID_RANT) {
    return env.LINE_LIFF_ID_RANT;
  }
  if (entryKey === "diary" && env.LINE_LIFF_ID_DIARY) {
    return env.LINE_LIFF_ID_DIARY;
  }
  if (entryKey === "personality" && env.LINE_LIFF_ID_PERSONALITY) {
    return env.LINE_LIFF_ID_PERSONALITY;
  }
  if (entryKey === "survey" && (env.LINE_LIFF_ID_MYPAGE || env.LINE_LIFF_ID_SURVEY)) {
    // 回答も Hibi の 1 本の LIFF（マイページ用・endpoint は /liff）に寄せる（2026-12-12）
    return env.LINE_LIFF_ID_MYPAGE ?? env.LINE_LIFF_ID_SURVEY ?? null;
  }
  if (entryKey === "mypage" && env.LINE_LIFF_ID_MYPAGE) {
    return env.LINE_LIFF_ID_MYPAGE;
  }

  const configured = entry?.settings_json?.liffId;
  if (typeof configured === "string" && configured.trim()) {
    return configured.trim();
  }

  if (env.LINE_LIFF_ID) {
    logger.warn("liff.getLiffId.fallback_to_generic", {
      entryKey,
      warning: "entryKey に対応する専用 LIFF ID が未設定のため LINE_LIFF_ID にフォールバックしています。LINE Developers で専用 LIFF App を作成してください。"
    });
    return env.LINE_LIFF_ID;
  }

  logger.warn("liff.getLiffId.no_liff_id", {
    entryKey,
    warning: "LIFF ID が見つかりません。LIFF URL ではなく絶対 URL にフォールバックします。"
  });
  return null;
}

/**
 * survey / mypage 用の LIFF ID が設定されているか確認する。
 * 未設定でも動作はするが、LIFF 認証（ID token 取得）ができないため本人確認不可になる。
 */
export function getSurveyLiffId(): string | null {
  // 2026-12-12: 回答用とマイページ用の 2 つの LIFF アプリを行き来すると LINE が "Invalid LIFF ID" で断るため、
  // 新しく作るリンク・画面はマイページ用（endpoint は {APP_BASE_URL}/liff）に揃える。回答用の ID は
  // 配布済みの QR・通知のために残す（liff-auth.ejs が開いたアプリの ID に合わせて開き直す）。
  return env.LINE_LIFF_ID_MYPAGE ?? env.LINE_LIFF_ID_SURVEY ?? env.LINE_LIFF_ID ?? null;
}

export function getMypageLiffId(): string | null {
  return env.LINE_LIFF_ID_MYPAGE ?? env.LINE_LIFF_ID ?? null;
}

/**
 * 案件選択後の LIFF 開始 URL を生成する。
 * LINE_LIFF_ID_SURVEY が設定されていれば LIFF URL、未設定なら絶対 URL を返す。
 * survey ページは ?assignment_id= クエリパラムにも対応済み。
 */
export function buildProjectStartUrl(assignmentId: string): {
  url: string;
  hasLiffId: boolean;
} {
  const liffId = getSurveyLiffId();
  if (liffId) {
    return {
      url: buildLiffUrl(liffId, { assignment_id: assignmentId }),
      hasLiffId: true
    };
  }
  return {
    url: buildAbsoluteUrl(`/liff/survey/${assignmentId}`),
    hasLiffId: false
  };
}

/**
 * ユーザーへ渡す LIFF リンクの唯一の生成口（恒久ルール）。
 *
 * LINE トーク・QR・Flex などに埋めるリンクは、必ずここで生成した
 * liff.line.me 恒久URLを使うこと。サイト直URL（APP_BASE_URL/liff/...）を
 * LINE メッセージに埋めると、LIFF ブラウザではなく in-app ブラウザで開かれて
 * Web 版 LINE Login のリダイレクト往復が必須になり、iOS の in-app ブラウザでは
 * ストレージ制約で OAuth が完了せず、liff-auth.ejs のログインループガード発動
 * （「LINEログインを完了できませんでした」）の温床になる。
 * liff.line.me 経由なら LIFF ブラウザがログイン済みで開き、リダイレクト自体が
 * 発生しない。LIFF ID 未設定の環境でのみ絶対URLにフォールバックする。
 *
 * パス付きディープリンク（liff.line.me/{id}/projects 等）は、LIFF endpoint が
 * /liff のため liffRoutes.ts の玄関（liff.state 配管）でそのまま各ページに解決される。
 */
function buildLiffDeepLink(
  path: string,
  liffId: string | null,
  params?: Record<string, string | null | undefined>
): string {
  if (!liffId) {
    return buildAbsoluteUrl(`/liff${path}`, params);
  }
  const url = new URL(`https://liff.line.me/${liffId}${path}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

/** 店舗流入（entry_code）の回答URL。/liff/store 導線に着地する。 */
export function buildStoreEntryLiffUrl(entryCode: string): string {
  const liffId = getSurveyLiffId();
  if (liffId) {
    // entry_code はルートで受けて liffRoutes の玄関が /liff/store へ 302 する
    return buildLiffDeepLink("", liffId, { entry_code: entryCode });
  }
  return buildAbsoluteUrl("/liff/store", { entry_code: entryCode });
}

/**
 * ブラウザ回答者（LINE の外）が完了後に Hibi 会員になる入口。LIFF 内の会員登録と同じ同意フロー
 * （/liff/consent?mode=initial）を、LINE アプリで開く恒久URLにして渡す。
 */
export function buildMemberJoinLiffUrl(): string {
  return buildLiffDeepLink("/consent", getMypageLiffId(), { mode: "initial", redirect: "/liff/mypage" });
}

/**
 * デモ案件 (Migration 120) の配布用URL。店舗QRと同じ形でルートが受けて /liff/demo へ 302 する。
 * entry_code があれば ?demo=<コード> にして案件ID（UUID）を URL に出さない（短くもなる）。
 * 未設定なら従来どおり UUID の ?demo_project= で出す（配布済みQRもこの形で生き続ける）。
 */
export function buildDemoEntryLiffUrl(projectId: string, entryCode?: string | null): string {
  const code = entryCode?.trim() || null;
  const liffId = getSurveyLiffId();
  if (liffId) {
    return buildLiffDeepLink("", liffId, code ? { demo: code } : { demo_project: projectId });
  }
  return buildAbsoluteUrl("/liff/demo", code ? { code } : { project_id: projectId });
}

/**
 * 案件ページ（一覧・詳細）は既定でマイページ用 LIFF ID で liff.init する。回答用 LIFF の
 * 恒久URLで開くと LIFF アプリと ID が食い違って "Invalid LIFF ID" になるため、
 * 開く LIFF の ID を liff_ctx で渡し、liff-auth.ejs の resolveLiffId に優先させる。
 */
function buildProjectsAreaLiffUrl(path: string): string {
  const liffId = getSurveyLiffId();
  return buildLiffDeepLink(path, liffId, { liff_ctx: liffId });
}

/** 案件詳細ページのURL。 */
export function buildProjectDetailLiffUrl(projectId: string): string {
  return buildProjectsAreaLiffUrl(`/projects/${projectId}`);
}

/** 案件一覧（探す）のURL。 */
export function buildProjectsListLiffUrl(): string {
  return buildProjectsAreaLiffUrl("/projects");
}

/** デイリーアンケート（survey_id）の起動URL。 */
export function buildDailySurveyLiffUrl(surveyId: string): string {
  const liffId = getSurveyLiffId();
  if (liffId) {
    return buildLiffDeepLink("", liffId, { survey_id: surveyId });
  }
  return buildAbsoluteUrl("/liff", { survey_id: surveyId });
}

/**
 * マイページのURL。
 * mypage LIFF の endpoint は {APP_BASE_URL}/liff（素で開くと探す一覧へ 302）なので、/mypage を付ける。
 * 2026-12-12 本番で確認（liff.line.me/{MYPAGE} → /liff/projects）。
 */
export function buildMypageLiffUrl(): string {
  const liffId = getMypageLiffId();
  if (liffId) {
    return `https://liff.line.me/${liffId}/mypage`;
  }
  return buildAbsoluteUrl("/liff/mypage");
}

/**
 * 招待ランディングの共有URL（ミッション Phase 1）。
 * 被招待者は**未登録＝LINE友だちですらない**ので、LIFF ディープリンクではなく
 * どのブラウザでも開ける絶対URLを配る。LP の CTA が LINE ログインへ誘導する。
 */
export function buildAbsoluteInviteUrl(token: string): string {
  return buildAbsoluteUrl(`/liff/invite/${token}`);
}

/**
 * survey の LIFF 設定状態を返す。
 * LINE Developers 側で以下が必要:
 *   - LINE_LIFF_CHANNEL_ID: LIFF チャネル ID
 *   - LINE_LIFF_ID_SURVEY: survey 専用 LIFF App ID
 * どちらかが未設定の場合、liffAuthAvailable = false になる。
 *
 * authRequired: LIFF_AUTH_REQUIRED=true のとき、設定不足ならエラー画面を表示する
 * skipAllowed:  ALLOW_LIFF_AUTH_SKIP=false のとき、クライアント側スキップを禁止する
 */
export function getSurveyLiffConfig(opts?: { forceAuthConfigMissing?: boolean }): {
  liffId: string | null;
  liffAuthAvailable: boolean;
  missingEnvVars: string[];
  authRequired: boolean;
  skipAllowed: boolean;
} {
  // テスト到達用 seam: 非本番限定で「authRequired かつ LIFF設定不足」の 503 分岐を再現する。
  // 本番では呼び出し側がこのフラグを立てないため一切影響しない。
  if (opts?.forceAuthConfigMissing && env.NODE_ENV !== "production") {
    return {
      liffId: getSurveyLiffId(),
      liffAuthAvailable: false,
      missingEnvVars: ["__TEST_FORCED_MISSING__"],
      authRequired: true,
      skipAllowed: false,
    };
  }

  const missing: string[] = [];
  if (!env.LINE_LIFF_CHANNEL_ID) missing.push("LINE_LIFF_CHANNEL_ID");
  if (!env.LINE_LIFF_ID_SURVEY && !env.LINE_LIFF_ID) missing.push("LINE_LIFF_ID_SURVEY");
  return {
    liffId: getSurveyLiffId(),
    liffAuthAvailable: missing.length === 0,
    missingEnvVars: missing,
    authRequired: env.LIFF_AUTH_REQUIRED === true,
    skipAllowed: env.ALLOW_LIFF_AUTH_SKIP !== false,
  };
}

function buildAbsoluteUrl(path: string, params?: Record<string, string | null | undefined>): string {
  const url = new URL(path, env.APP_BASE_URL);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function buildLiffUrl(liffId: string, params?: Record<string, string | null | undefined>): string {
  const url = new URL(`https://liff.line.me/${liffId}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function buildLaunchUrl(input: {
  path: string;
  liffId: string | null;
  requiresLiffAuth: boolean;
  params?: Record<string, string | null | undefined>;
}): string {
  if (input.requiresLiffAuth && input.liffId) {
    return buildLiffUrl(input.liffId, input.params);
  }
  return buildAbsoluteUrl(input.path, input.params);
}

async function resolveEntrypoint(entryKey: string): Promise<LiffEntrypoint | null> {
  return (
    (await liffEntrypointRepository.getByEntryKey(entryKey)) ??
    fallbackEntrypoints[entryKey as ManagedLiffEntryKey] ??
    null
  );
}

function buildManagedLaunch(
  entry: LiffEntrypoint,
  params?: Record<string, string | null | undefined>
): ResolvedLiffLaunch {
  const liffId = getLiffId(entry);
  const url = buildLaunchUrl({ path: entry.path, liffId, requiresLiffAuth: true, params });

  logger.info("liff.buildManagedLaunch", {
    entryKey: entry.entry_key,
    entryPath: entry.path,
    selectedLiffId: liffId,
    params,
    generatedUrl: url
  });

  return {
    entryKey: entry.entry_key,
    title: canonicalTitles[entry.entry_key as ManagedLiffEntryKey] ?? entry.title,
    path: entry.path,
    url,
    liffId,
    requiresLiffAuth: true,
    settings: entry.settings_json ?? null
  };
}

export const liffService = {
  async getPage(entryKey: string): Promise<ResolvedLiffLaunch | null> {
    const entry = await resolveEntrypoint(entryKey);
    if (!entry) {
      return null;
    }

    return buildManagedLaunch(entry);
  },

  async resolveLaunch(input: ResolveLaunchInput): Promise<ResolvedLiffLaunch | null> {
    const rawPath = trimToNull(input.liffPath);

    if (rawPath?.startsWith("http://") || rawPath?.startsWith("https://")) {
      const url = new URL(rawPath);
      for (const [key, value] of Object.entries(input.params ?? {})) {
        if (value) {
          url.searchParams.set(key, value);
        }
      }

      const inferredEntryKey = inferEntryKeyFromPath(url.pathname);
      const inferredEntry = inferredEntryKey ? await resolveEntrypoint(inferredEntryKey) : null;
      const liffId = getLiffId(inferredEntry);
      const requiresLiffAuth = url.pathname.startsWith("/liff/");
      return {
        entryKey: inferredEntry?.entry_key ?? inferredEntryKey,
        title:
          (inferredEntry?.entry_key
            ? canonicalTitles[inferredEntry.entry_key as ManagedLiffEntryKey]
            : null) ??
          inferredEntry?.title ??
          "LIFF",
        path: url.pathname,
        url: requiresLiffAuth
          ? buildLaunchUrl({
              path: url.pathname,
              liffId,
              requiresLiffAuth,
              params: Object.fromEntries(url.searchParams.entries())
            })
          : url.toString(),
        liffId,
        requiresLiffAuth,
        settings: inferredEntry?.settings_json ?? null
      };
    }

    if (rawPath?.startsWith("/")) {
      const inferredEntryKey = inferEntryKeyFromPath(rawPath);
      const inferredEntry = inferredEntryKey ? await resolveEntrypoint(inferredEntryKey) : null;
      const liffId = getLiffId(inferredEntry);
      const requiresLiffAuth = rawPath.startsWith("/liff/");
      return {
        entryKey: inferredEntry?.entry_key ?? inferredEntryKey,
        title:
          (inferredEntry?.entry_key
            ? canonicalTitles[inferredEntry.entry_key as ManagedLiffEntryKey]
            : null) ??
          inferredEntry?.title ??
          "LIFF",
        path: rawPath,
        url: buildLaunchUrl({
          path: rawPath,
          liffId,
          requiresLiffAuth,
          params: input.params
        }),
        liffId,
        requiresLiffAuth,
        settings: inferredEntry?.settings_json ?? null
      };
    }

    if (rawPath) {
      const directEntry = await resolveEntrypoint(rawPath);
      if (directEntry) {
        return buildManagedLaunch(directEntry, input.params);
      }
    }

    const fallbackEntryKey = trimToNull(input.defaultEntryKey);
    if (!fallbackEntryKey) {
      return null;
    }

    const fallbackEntry = await resolveEntrypoint(fallbackEntryKey);
    if (!fallbackEntry) {
      return null;
    }

    return buildManagedLaunch(fallbackEntry, input.params);
  },

  async resolveMenuActionLaunch(
    action: LineMenuAction,
    input?: {
      defaultEntryKey?: string | null;
      params?: Record<string, string | null | undefined>;
    }
  ): Promise<ResolvedLiffLaunch | null> {
    return this.resolveLaunch({
      liffPath: action.liff_path,
      defaultEntryKey: input?.defaultEntryKey ?? null,
      params: input?.params
    });
  }
};
