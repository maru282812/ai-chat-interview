import { Router } from "express";
import { adminAuthController } from "../controllers/adminAuthController";
import { adminController } from "../controllers/adminController";
import { missionController } from "../controllers/missionController";
import { shortTestController } from "../controllers/shortTestController";
import { testOperatorController } from "../controllers/testOperatorController";
import { asyncHandler } from "../lib/http";

export const adminRoutes = Router();

// ログイン（adminAuthMiddleware が /login のみ認証不要で通す）とログアウト。
adminRoutes.get("/login", asyncHandler(adminAuthController.loginPage));
adminRoutes.post("/login", asyncHandler(adminAuthController.login));
adminRoutes.post("/logout", asyncHandler(adminAuthController.logout));

adminRoutes.get("/", asyncHandler(adminController.dashboard));

adminRoutes.get("/projects", asyncHandler(adminController.projects));
adminRoutes.get("/projects/new", asyncHandler(adminController.newProject));
adminRoutes.post("/projects", asyncHandler(adminController.createProject));
adminRoutes.get("/projects/:projectId/edit", asyncHandler(adminController.editProject));
adminRoutes.get("/projects/:projectId/flyer", asyncHandler(adminController.projectFlyer));
adminRoutes.get("/projects/:projectId/qr.svg", asyncHandler(adminController.projectQr));
adminRoutes.post("/projects/:projectId", asyncHandler(adminController.updateProject));
adminRoutes.get("/projects/:projectId/prompt-package-history", asyncHandler(adminController.projectPromptPackageHistoryPage));
adminRoutes.post("/projects/:projectId/copy", asyncHandler(adminController.copyProject));
adminRoutes.post("/projects/:projectId/memo", asyncHandler(adminController.updateProjectMemo));
adminRoutes.post("/projects/:projectId/delete", asyncHandler(adminController.deleteProject));

adminRoutes.get("/projects/:projectId/questions", asyncHandler(adminController.questions));
adminRoutes.get("/projects/:projectId/questions/flow", asyncHandler(adminController.questionFlow));
adminRoutes.get("/projects/:projectId/questions/new", asyncHandler(adminController.newQuestion));
adminRoutes.post("/projects/:projectId/questions", asyncHandler(adminController.createQuestion));
adminRoutes.get("/projects/:projectId/respondents", asyncHandler(adminController.projectRespondents));
adminRoutes.get("/projects/:projectId/delivery", asyncHandler(adminController.projectDelivery));
adminRoutes.post(
  "/projects/:projectId/delivery/manual",
  asyncHandler(adminController.assignProjectManual)
);
adminRoutes.post(
  "/projects/:projectId/delivery/rules",
  asyncHandler(adminController.assignProjectByRules)
);
adminRoutes.post(
  "/projects/:projectId/delivery/reminders",
  asyncHandler(adminController.sendProjectReminders)
);
adminRoutes.get("/projects/:projectId/analysis", asyncHandler(adminController.projectAnalysis));
adminRoutes.post("/projects/:projectId/analysis", asyncHandler(adminController.runProjectAnalysis));
adminRoutes.get(
  "/projects/:projectId/exports/respondents.csv",
  asyncHandler(adminController.exportProjectRespondents)
);
adminRoutes.get(
  "/projects/:projectId/exports/assignments.csv",
  asyncHandler(adminController.exportProjectAssignments)
);
adminRoutes.get(
  "/projects/:projectId/exports/unanswered.csv",
  asyncHandler(adminController.exportProjectUnansweredAssignments)
);
adminRoutes.get(
  "/projects/:projectId/exports/expired.csv",
  asyncHandler(adminController.exportProjectExpiredAssignments)
);
// 統計向けエクスポート (§11)
adminRoutes.get(
  "/projects/:projectId/exports/stat/respondents-wide.csv",
  asyncHandler(adminController.exportStatRespondentsWide)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/answers-long.csv",
  asyncHandler(adminController.exportStatAnswersLong)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/codebook.csv",
  asyncHandler(adminController.exportStatCodebook)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/questionnaire-snapshot.json",
  asyncHandler(adminController.exportStatSnapshot)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/randomization-log.csv",
  asyncHandler(adminController.exportStatRandomizationLog)
);
// 集計アプリ（ai-report）向け3点セット一括DL
adminRoutes.get(
  "/projects/:projectId/exports/stat/bundle.zip",
  asyncHandler(adminController.exportStatBundleZip)
);
// ロウデータ（Freeasy水準）出力（docs/plan-rawdata-export.md）
adminRoutes.get(
  "/projects/:projectId/exports/stat/rawdata.csv",
  asyncHandler(adminController.exportRawdata)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/rawdata-layout.csv",
  asyncHandler(adminController.exportRawdataLayout)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/status-counts",
  asyncHandler(adminController.statExportStatusCounts)
);
adminRoutes.get(
  "/projects/:projectId/exports/stat/history",
  asyncHandler(adminController.statExportHistory)
);
// 送付前バリデーション (§4/§5/§6)
adminRoutes.get(
  "/projects/:projectId/validate",
  asyncHandler(adminController.validateProjectSurvey)
);
// 調査票スナップショット 確定/一覧 (§1/§14)
adminRoutes.post(
  "/projects/:projectId/snapshot",
  asyncHandler(adminController.createProjectSnapshot)
);
adminRoutes.get(
  "/projects/:projectId/snapshots",
  asyncHandler(adminController.listProjectSnapshots)
);
adminRoutes.get("/questions/:questionId/edit", asyncHandler(adminController.editQuestion));
// 設問プレビュー（回答者の実画面 liff/survey をそのまま描く・書込みなし）
// POST は編集中（未保存）のフォーム内容で描くためのもので、保存は一切しない。
adminRoutes.get("/questions/:questionId/preview", asyncHandler(adminController.previewQuestion));
adminRoutes.post("/questions/:questionId/preview", asyncHandler(adminController.previewQuestion));
adminRoutes.post("/questions/:questionId", asyncHandler(adminController.updateQuestion));

adminRoutes.get("/respondents", asyncHandler(adminController.respondents));
adminRoutes.get("/respondents/:respondentId", asyncHandler(adminController.respondentDetail));
// 一覧は :sessionId より前に定義する（Express はルート順序依存）
adminRoutes.get("/sessions", asyncHandler(adminController.sessions));
adminRoutes.get("/sessions/:sessionId", asyncHandler(adminController.sessionDetail));
adminRoutes.post("/respondents/:respondentId/points", asyncHandler(adminController.adjustPoints));
adminRoutes.get("/posts", asyncHandler(adminController.posts));
adminRoutes.get("/posts/:postId", asyncHandler(adminController.postDetail));
adminRoutes.get("/post-analysis", asyncHandler(adminController.postAnalysis));

adminRoutes.get("/points", asyncHandler(adminController.points));
adminRoutes.post("/user-points/:lineUserId/adjust", asyncHandler(adminController.adjustUserPoints));
adminRoutes.get("/badges", asyncHandler(adminController.badgesPage));
adminRoutes.patch("/badges/:badgeId/status", asyncHandler(adminController.updateBadgeStatus));
// テスト運営者（migration 119）: 回答済みのアンケートを何度でも回答し直せる LINE アカウント
adminRoutes.get("/test-operators", asyncHandler(testOperatorController.index));
adminRoutes.post("/test-operators", asyncHandler(testOperatorController.create));
adminRoutes.post("/test-operators/delete", asyncHandler(testOperatorController.remove));
adminRoutes.get("/ranks", asyncHandler(adminController.ranks));
adminRoutes.post("/ranks/:rankId", asyncHandler(adminController.updateRank));

adminRoutes.get("/exports/answers.csv", asyncHandler(adminController.exportAnswers));
adminRoutes.get("/exports/messages.csv", asyncHandler(adminController.exportMessages));
adminRoutes.get("/exports/analysis.csv", asyncHandler(adminController.exportAnalysis));
adminRoutes.get("/exports/points.csv", asyncHandler(adminController.exportPoints));
adminRoutes.get("/exports/ranks.csv", asyncHandler(adminController.exportRanks));
adminRoutes.get("/exports/user-posts.csv", asyncHandler(adminController.exportUserPosts));
adminRoutes.get("/exports/post-analysis.csv", asyncHandler(adminController.exportPostAnalysis));

// ページグループ管理 (survey_page モード)
adminRoutes.get("/projects/:projectId/page-groups",           asyncHandler(adminController.listPageGroups));
adminRoutes.post("/projects/:projectId/page-groups",          asyncHandler(adminController.createPageGroup));
adminRoutes.post("/projects/:projectId/page-groups/:pageGroupId", asyncHandler(adminController.updatePageGroup));
adminRoutes.post("/projects/:projectId/page-groups/:pageGroupId/delete", asyncHandler(adminController.deletePageGroup));
// コンセプト・ローテーション（L1）
adminRoutes.get("/projects/:projectId/concepts",                       asyncHandler(adminController.conceptsPage));
adminRoutes.post("/projects/:projectId/concept-rotation",             asyncHandler(adminController.setConceptRotationMode));
adminRoutes.post("/projects/:projectId/concepts",                     asyncHandler(adminController.createConcept));
adminRoutes.post("/projects/:projectId/concepts/:conceptId",          asyncHandler(adminController.updateConcept));
adminRoutes.post("/projects/:projectId/concepts/:conceptId/delete",   asyncHandler(adminController.deleteConcept));
// ブロック自動設計（AI提案＋プレビュー）
adminRoutes.get("/projects/:projectId/blocks",          asyncHandler(adminController.blockDesigner));
adminRoutes.post("/projects/:projectId/blocks/suggest", asyncHandler(adminController.suggestBlocks));
adminRoutes.post("/projects/:projectId/blocks/preview", asyncHandler(adminController.previewBlocks));
adminRoutes.post("/projects/:projectId/blocks/apply",   asyncHandler(adminController.applyBlocks));

// 管理画面AIチャット（partials/ai-chat-panel.ejs から呼び出される）
adminRoutes.post("/api/ai-chat", asyncHandler(adminController.aiChatApi));
// Tier C（配信・公開など不可逆な操作）を承認カード経由で実行する唯一の入口
adminRoutes.post("/api/ai-chat/approve", asyncHandler(adminController.aiChatApproveApi));

// Tag API (formV3.ejs から呼び出される)
adminRoutes.post("/api/parse-tags",    asyncHandler(adminController.parseTagsApi));
adminRoutes.post("/api/generate-tags", asyncHandler(adminController.generateTagsApi));

// フローデザイナー用 JSON API
adminRoutes.post("/api/questions/:questionId",                 asyncHandler(adminController.apiUpdateQuestionFlow));
adminRoutes.post("/api/questions/:questionId/delete",          asyncHandler(adminController.apiDeleteQuestion));
adminRoutes.post("/api/questions/:questionId/suggest-options", asyncHandler(adminController.apiSuggestAnswerOptions));
adminRoutes.post("/api/projects/:projectId/questions",         asyncHandler(adminController.apiCreateQuestionFlow));
// 並べ替え（一覧のドラッグ&ドロップ／フロー設計のノード移動が共通で使う）
adminRoutes.post("/api/projects/:projectId/questions/reorder", asyncHandler(adminController.apiReorderQuestions));

// フロー流用・自動生成 API
adminRoutes.get("/api/projects-for-import",                               asyncHandler(adminController.apiListProjectsForImport));
adminRoutes.get("/api/projects/:sourceProjectId/flow-preview",            asyncHandler(adminController.apiGetProjectFlowPreview));
adminRoutes.post("/api/projects/:projectId/flow/import-from-project",     asyncHandler(adminController.apiImportFlowFromProject));
adminRoutes.post("/api/projects/:projectId/flow/generate",                asyncHandler(adminController.apiGenerateFlow));
adminRoutes.get("/api/projects/:projectId/option-sets",                   asyncHandler(adminController.apiGetOptionSets));

// 画像アップロード
adminRoutes.post("/api/upload/image", asyncHandler(adminController.uploadImage));

// Phase 2-B: 属性管理
adminRoutes.get("/attributes", asyncHandler(adminController.attributesPage));
adminRoutes.post("/attributes/definitions", asyncHandler(adminController.createAttributeDefinition));
adminRoutes.post("/attributes/definitions/:defId/delete", asyncHandler(adminController.deleteAttributeDefinition));

// Phase 2-B: セグメント管理
adminRoutes.get("/segments", asyncHandler(adminController.segmentsPage));
adminRoutes.get("/segments/new", asyncHandler(adminController.newSegmentPage));
adminRoutes.post("/segments", asyncHandler(adminController.createSegment));
// Phase 2-D: キャンペーン管理（静的パスを :segmentId より先に定義）
adminRoutes.get("/segments/campaigns", asyncHandler(adminController.campaignsPage));
adminRoutes.get("/segments/campaigns/new", asyncHandler(adminController.newCampaignPage));
adminRoutes.post("/segments/campaigns", asyncHandler(adminController.createCampaign));
adminRoutes.get("/segments/campaigns/:campaignId/edit", asyncHandler(adminController.editCampaignPage));
adminRoutes.post("/segments/campaigns/:campaignId", asyncHandler(adminController.updateCampaign));
adminRoutes.post("/segments/campaigns/:campaignId/cancel", asyncHandler(adminController.cancelCampaign));
adminRoutes.post("/api/campaigns/:campaignId/execute", asyncHandler(adminController.executeCampaign));
// 動的パスは静的パスの後
adminRoutes.get("/segments/:segmentId/edit", asyncHandler(adminController.editSegmentPage));
adminRoutes.post("/segments/:segmentId", asyncHandler(adminController.updateSegment));
adminRoutes.post("/segments/:segmentId/delete", asyncHandler(adminController.deleteSegment));
adminRoutes.post("/api/segments/preview", asyncHandler(adminController.previewSegment));
adminRoutes.post("/api/segments/:segmentId/evaluate", asyncHandler(adminController.evaluateSegment));

// Phase 2-B: AI分析ダッシュボード
adminRoutes.get("/ai-analysis", asyncHandler(adminController.aiAnalysisPage));

// Phase 2-C: AI拡張分析
adminRoutes.get("/ai-analysis/report", asyncHandler(adminController.aiReportPage));
adminRoutes.post("/api/ai/analyze-post/:postId", asyncHandler(adminController.runExtendedPostAnalysis));
adminRoutes.post("/api/ai/generate-user-tags/:respondentId", asyncHandler(adminController.runUserTagGeneration));

// Phase 2-D: データ管理（NGワード・カテゴリ）
adminRoutes.get("/data-management", asyncHandler(adminController.dataManagementPage));
adminRoutes.post("/data-management/ng-words", asyncHandler(adminController.createNgWord));
adminRoutes.post("/data-management/ng-words/bulk", asyncHandler(adminController.bulkCreateNgWords));
adminRoutes.post("/data-management/ng-words/:id/toggle", asyncHandler(adminController.toggleNgWord));
adminRoutes.post("/data-management/ng-words/:id/delete", asyncHandler(adminController.deleteNgWord));
adminRoutes.post("/data-management/categories", asyncHandler(adminController.createCategory));
adminRoutes.post("/data-management/categories/:id/toggle", asyncHandler(adminController.toggleCategory));
adminRoutes.post("/data-management/categories/:id/delete", asyncHandler(adminController.deleteCategory));

// スクリーニング条件管理
adminRoutes.get("/projects/:projectId/screening", asyncHandler(adminController.screeningPage));
adminRoutes.post("/projects/:projectId/screening/conditions", asyncHandler(adminController.addScreeningCondition));
adminRoutes.post("/projects/:projectId/screening/conditions/:condId/delete", asyncHandler(adminController.deleteScreeningCondition));

// USERプロファイル管理
// 以前はここに独自のパスワード認証（/user-profiles/login）があったが、
// 固定トークンの Cookie で守りとして機能していなかったため削除し、
// /admin 全体のログイン（adminAuthMiddleware）へ一本化した。
adminRoutes.get("/user-profiles", asyncHandler(adminController.userProfilesAdmin));
adminRoutes.get("/user-profiles/export.csv", asyncHandler(adminController.userProfilesExportCsv));

// 通知テンプレート管理
adminRoutes.get("/notification-templates", asyncHandler(adminController.notificationTemplates));
adminRoutes.get("/notification-templates/new", asyncHandler(adminController.newNotificationTemplate));
adminRoutes.post("/notification-templates", asyncHandler(adminController.createNotificationTemplate));
adminRoutes.get("/notification-templates/:templateId/edit", asyncHandler(adminController.editNotificationTemplate));
adminRoutes.post("/notification-templates/:templateId", asyncHandler(adminController.updateNotificationTemplate));
adminRoutes.post("/notification-templates/:templateId/delete", asyncHandler(adminController.deleteNotificationTemplate));
adminRoutes.post("/notification-templates/:templateId/toggle-active", asyncHandler(adminController.toggleNotificationTemplateActive));
adminRoutes.post("/notification-templates/:templateId/set-default", asyncHandler(adminController.setNotificationTemplateDefault));

// 通知スケジューラ設定
adminRoutes.get("/scheduler-settings", asyncHandler(adminController.schedulerSettings));
adminRoutes.post("/scheduler-settings", asyncHandler(adminController.updateSchedulerSettings));
adminRoutes.post("/scheduler-settings/run/:job", asyncHandler(adminController.runSchedulerJob));

// 報酬キャンペーン管理
adminRoutes.get("/reward-campaigns", asyncHandler(adminController.rewardCampaigns));

// ミッション Phase 1: 招待実績（不正の目視・取消）
adminRoutes.get("/mission/invites",            asyncHandler(missionController.adminInvitesPage));
adminRoutes.post("/mission/invites/:id/revoke", asyncHandler(missionController.adminRevokeInvite));

// ミッション Phase 2: ミッション定義（ステージ・テーマ・期間）
adminRoutes.get("/mission",            asyncHandler(missionController.adminMissionsPage));
adminRoutes.get("/mission/:id",        asyncHandler(missionController.adminMissionFormPage));
adminRoutes.post("/mission",           asyncHandler(missionController.adminMissionSave));
adminRoutes.get("/reward-campaigns/new", asyncHandler(adminController.newRewardCampaign));
adminRoutes.post("/reward-campaigns", asyncHandler(adminController.createRewardCampaign));
adminRoutes.get("/reward-campaigns/:id/edit", asyncHandler(adminController.editRewardCampaign));
adminRoutes.post("/reward-campaigns/:id", asyncHandler(adminController.updateRewardCampaign));
adminRoutes.post("/reward-campaigns/:id/delete", asyncHandler(adminController.deleteRewardCampaign));
adminRoutes.post("/reward-campaigns/:id/toggle", asyncHandler(adminController.toggleRewardCampaign));

// デイリー設問優先度管理
adminRoutes.get("/daily-question-priorities", asyncHandler(adminController.dailyQuestionPriorities));
adminRoutes.get("/daily-question-priorities/new", asyncHandler(adminController.newDailyQuestionPriority));
adminRoutes.post("/daily-question-priorities", asyncHandler(adminController.createDailyQuestionPriority));
adminRoutes.get("/daily-question-priorities/:id/edit", asyncHandler(adminController.editDailyQuestionPriority));
adminRoutes.post("/daily-question-priorities/:id", asyncHandler(adminController.updateDailyQuestionPriority));
adminRoutes.post("/daily-question-priorities/:id/delete", asyncHandler(adminController.deleteDailyQuestionPriority));
adminRoutes.post("/daily-question-priorities/:id/toggle", asyncHandler(adminController.toggleDailyQuestionPriority));

// デイリーアンケート管理
adminRoutes.get("/delivery-calendar", asyncHandler(adminController.deliveryCalendar));
adminRoutes.get("/daily-surveys", asyncHandler(adminController.dailySurveys));
adminRoutes.get("/daily-surveys/new", asyncHandler(adminController.newDailySurvey));
adminRoutes.post("/daily-surveys", asyncHandler(adminController.createDailySurvey));
// 配信キュー / 日付スロット（migration 079）。:surveyId ルートより先に置く。
adminRoutes.post("/daily-surveys/queue/reorder", asyncHandler(adminController.reorderDailySurveyQueue));
adminRoutes.post("/daily-surveys/:surveyId/schedule", asyncHandler(adminController.scheduleDailySurvey));
adminRoutes.post("/daily-surveys/:surveyId/enqueue", asyncHandler(adminController.enqueueDailySurvey));
adminRoutes.get("/daily-surveys/:surveyId", asyncHandler(adminController.showDailySurvey));
adminRoutes.get("/daily-surveys/:surveyId/analytics", asyncHandler(adminController.dailySurveyAnalytics));
adminRoutes.get("/daily-surveys/:surveyId/edit", asyncHandler(adminController.editDailySurvey));
adminRoutes.post("/daily-surveys/:surveyId", asyncHandler(adminController.updateDailySurvey));
adminRoutes.post("/daily-surveys/:surveyId/delete", asyncHandler(adminController.deleteDailySurvey));
adminRoutes.post("/daily-surveys/:surveyId/status/:action", asyncHandler(adminController.updateDailySurveyStatus));
adminRoutes.post("/daily-surveys/:surveyId/deliver", asyncHandler(adminController.deliverDailySurvey));
adminRoutes.post("/daily-surveys/:surveyId/questions", asyncHandler(adminController.createDailySurveyQuestion));
adminRoutes.post("/daily-surveys/:surveyId/questions/:questionId", asyncHandler(adminController.updateDailySurveyQuestion));
adminRoutes.post("/daily-surveys/:surveyId/questions/:questionId/delete", asyncHandler(adminController.deleteDailySurveyQuestion));

// ついでスワイプ（設問プール）管理。静的セグメント（new / bulk）を :id より先に置く。
// 体験設定（若年層体験パック Phase 0・グローバル既定）
adminRoutes.get("/experience-settings", asyncHandler(adminController.experienceSettings));
adminRoutes.post("/experience-settings", asyncHandler(adminController.updateExperienceSettings));

// 品質係数（品質ファースト構想）。設定と、効き具合の確認。
adminRoutes.get("/quality-scoring", asyncHandler(adminController.qualityScoringSettings));
adminRoutes.get("/quality-scoring/recent", asyncHandler(adminController.qualityScoringRecent));
adminRoutes.post("/quality-scoring", asyncHandler(adminController.updateQualityScoringSettings));

// 画面カタログ（src/lib/adminScreenCatalog.ts）を素材にした迷子対策。どちらも LLM 非依存。
// - screen-search: ヘッダー検索ボックスの候補（JSON。`/api/` 配下なので画面扱いしない）
// - screen-index:  「設定 → 画面」の逆引き索引ページ（カタログにエントリ有り）
adminRoutes.get("/api/screen-search", asyncHandler(adminController.screenSearchApi));
adminRoutes.get("/screen-index", asyncHandler(adminController.screenIndex));

adminRoutes.get("/pool-questions", asyncHandler(adminController.poolQuestions));
adminRoutes.get("/pool-questions/new", asyncHandler(adminController.newPoolQuestion));
adminRoutes.get("/pool-questions/bulk", asyncHandler(adminController.newPoolQuestionsBulk));
adminRoutes.post("/pool-questions/bulk", asyncHandler(adminController.createPoolQuestionsBulk));
adminRoutes.post("/pool-questions", asyncHandler(adminController.createPoolQuestion));
adminRoutes.get("/pool-questions/:id/edit", asyncHandler(adminController.editPoolQuestion));
adminRoutes.post("/pool-questions/:id/status/:action", asyncHandler(adminController.updatePoolQuestionStatus));
adminRoutes.post("/pool-questions/:id/delete", asyncHandler(adminController.deletePoolQuestion));
adminRoutes.post("/pool-questions/:id", asyncHandler(adminController.updatePoolQuestion));

// ショート評価（動画・サムネの判定）。docs/spec-short-tests.md
adminRoutes.get("/short-tests", asyncHandler(shortTestController.adminIndex));
adminRoutes.get("/short-tests/new", asyncHandler(shortTestController.adminNew));
adminRoutes.post("/short-tests", asyncHandler(shortTestController.adminCreate));
adminRoutes.get("/short-tests/:id", asyncHandler(shortTestController.adminDetail));
adminRoutes.post("/short-tests/:id", asyncHandler(shortTestController.adminUpdate));
adminRoutes.post("/short-tests/:id/status/:status", asyncHandler(shortTestController.adminStatus));
adminRoutes.post("/short-tests/:id/delete", asyncHandler(shortTestController.adminDelete));
adminRoutes.post("/short-tests/:id/items", asyncHandler(shortTestController.adminAddItem));
adminRoutes.post("/short-tests/:id/items/:itemId/delete", asyncHandler(shortTestController.adminRemoveItem));
adminRoutes.post("/short-tests/:id/items/:itemId/meta", asyncHandler(shortTestController.adminItemMeta));
adminRoutes.get("/short-tests/:id/ratings.csv", asyncHandler(shortTestController.adminCsv));
adminRoutes.post("/short-tests/:id/upload-url", asyncHandler(shortTestController.adminUploadUrl));

// AI 不足属性自動判定 API
adminRoutes.get("/api/missing-attributes/coverage", asyncHandler(adminController.apiMissingAttributeCoverage));
adminRoutes.get("/api/missing-attributes/suggest", asyncHandler(adminController.apiMissingAttributeSuggest));

// 配信テンプレート管理
adminRoutes.get("/delivery-templates",                       asyncHandler(adminController.listDeliveryTemplates));
adminRoutes.get("/delivery-templates/new",                   asyncHandler(adminController.newDeliveryTemplate));
adminRoutes.post("/delivery-templates",                      asyncHandler(adminController.createDeliveryTemplate));
adminRoutes.get("/delivery-templates/:id/edit",              asyncHandler(adminController.editDeliveryTemplate));
adminRoutes.post("/delivery-templates/:id",                  asyncHandler(adminController.updateDeliveryTemplate));
adminRoutes.post("/delivery-templates/:id/delete",           asyncHandler(adminController.deleteDeliveryTemplate));
adminRoutes.post("/delivery-templates/:id/run",              asyncHandler(adminController.runDeliveryTemplate));

// 配信オペレーション
adminRoutes.get("/delivery-operations",                      asyncHandler(adminController.deliveryOperationsPage));
adminRoutes.post("/api/delivery-operations/update-project",  asyncHandler(adminController.apiDeliveryOperationsUpdateProject));

// 書類管理
adminRoutes.get("/documents",                                     asyncHandler(adminController.documentsList));
adminRoutes.get("/documents/new",                                 asyncHandler(adminController.newDocumentPage));
adminRoutes.post("/documents",                                    asyncHandler(adminController.createDocument));
adminRoutes.get("/documents/exports/consents.csv",                asyncHandler(adminController.exportDocumentConsents));
adminRoutes.get("/documents/:documentId",                         asyncHandler(adminController.showDocument));
adminRoutes.get("/documents/:documentId/edit",                    asyncHandler(adminController.editDocumentPage));
adminRoutes.post("/documents/:documentId",                        asyncHandler(adminController.updateDocument));
adminRoutes.get("/documents/:documentId/versions/new",            asyncHandler(adminController.newDocumentVersionPage));
adminRoutes.post("/documents/:documentId/versions",               asyncHandler(adminController.createDocumentVersion));
adminRoutes.get("/documents/:documentId/consent-audit",           asyncHandler(adminController.documentConsentAudit));

// 応募管理（案件検索サイト）
adminRoutes.get("/applications",                        asyncHandler(adminController.applications));
adminRoutes.post("/applications/bulk-decide",           asyncHandler(adminController.bulkDecideApplications));
adminRoutes.post("/applications/:id/accept",            asyncHandler(adminController.acceptApplication));
adminRoutes.post("/applications/:id/reject",            asyncHandler(adminController.rejectApplication));

// 店舗専用アンケート管理
adminRoutes.get("/stores",                              asyncHandler(adminController.storesPage));
adminRoutes.post("/stores",                             asyncHandler(adminController.createStore));
adminRoutes.post("/stores/:storeId",                    asyncHandler(adminController.updateStore));
adminRoutes.get("/cycles",                              asyncHandler(adminController.cycleFunnel));
adminRoutes.post("/cycles/:groupId",                     asyncHandler(adminController.updateCycleGroup));
adminRoutes.get("/store-surveys",                       asyncHandler(adminController.storeSurveys));
adminRoutes.get("/store-surveys/:projectId/flyer",      asyncHandler(adminController.storeSurveyFlyer));
adminRoutes.get("/store-surveys/:projectId/qr.svg",     asyncHandler(adminController.storeSurveyQr));
adminRoutes.post("/store-surveys/mark",                 asyncHandler(adminController.markProjectAsStore));
adminRoutes.post("/store-surveys/:projectId",           asyncHandler(adminController.updateStoreSurvey));
adminRoutes.get("/clients/:clientId/overview",          asyncHandler(adminController.clientOverview));
adminRoutes.post("/store-clients",                      asyncHandler(adminController.createClient));
adminRoutes.post("/store-clients/:clientId",            asyncHandler(adminController.updateClient));
adminRoutes.post("/store-clients/:clientId/delete",     asyncHandler(adminController.deleteClient));

// 交換申請管理
adminRoutes.get("/exchange-requests",                             asyncHandler(adminController.exchangeRequestsPage));
adminRoutes.get("/exchange-requests/pending-count",               asyncHandler(adminController.pendingExchangeCount));
adminRoutes.get("/exchange-requests/export.csv",                  asyncHandler(adminController.exportExchangeRequestsCsv));
adminRoutes.post("/exchange-requests/:id/approve",                asyncHandler(adminController.approveExchange));
adminRoutes.post("/exchange-requests/:id/reject",                 asyncHandler(adminController.rejectExchange));
adminRoutes.post("/exchange-requests/:id/fulfill",                asyncHandler(adminController.fulfillExchange));
adminRoutes.post("/exchange-requests/:id/notify",                 asyncHandler(adminController.resendExchangeNotification));

// AIプロンプト管理 API
adminRoutes.post("/api/projects/:projectId/prompt-preview", asyncHandler(adminController.apiPreviewPrompt));
adminRoutes.post("/api/projects/:projectId/prompt-test",    asyncHandler(adminController.apiTestRunPrompt));

// AIログ閲覧
adminRoutes.get("/ai-logs",        asyncHandler(adminController.aiLogsPage));
adminRoutes.get("/ai-logs/:logId", asyncHandler(adminController.aiLogDetailPage));

// プロンプトパッケージ管理
adminRoutes.get("/prompt-packages",                                                            asyncHandler(adminController.promptPackagesPage));
adminRoutes.get("/prompt-packages/new",                                                        asyncHandler(adminController.newPromptPackagePage));
// Phase G: 移行レポート（:packageId より前に登録する必要あり）
adminRoutes.get("/prompt-packages/migration",                                                  asyncHandler(adminController.promptMigrationReportPage));
adminRoutes.post("/prompt-packages/migration/execute",                                         asyncHandler(adminController.executePromptMigration));
adminRoutes.post("/prompt-packages",                                                           asyncHandler(adminController.createPromptPackage));
adminRoutes.get("/prompt-packages/:packageId/compare",                                         asyncHandler(adminController.comparePromptPackageVersionsPage));
adminRoutes.get("/prompt-packages/:packageId",                                                 asyncHandler(adminController.showPromptPackage));
adminRoutes.get("/prompt-packages/:packageId/edit",                                            asyncHandler(adminController.editPromptPackagePage));
adminRoutes.post("/prompt-packages/:packageId",                                                asyncHandler(adminController.updatePromptPackage));
adminRoutes.post("/prompt-packages/:packageId/clone",                                          asyncHandler(adminController.clonePromptPackage));
adminRoutes.post("/prompt-packages/:packageId/apply",                                          asyncHandler(adminController.applyPackageToProject));
adminRoutes.get("/prompt-packages/:packageId/versions/new",                                    asyncHandler(adminController.newPromptPackageVersionPage));
adminRoutes.post("/prompt-packages/:packageId/versions/copy",                                  asyncHandler(adminController.createPromptPackageVersionFromCopy));
adminRoutes.post("/prompt-packages/:packageId/versions",                                       asyncHandler(adminController.createPromptPackageVersion));
adminRoutes.get("/prompt-packages/:packageId/versions/:versionId/edit",                        asyncHandler(adminController.editPromptPackageVersionPage));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId",                            asyncHandler(adminController.updatePromptPackageVersion));
adminRoutes.get("/prompt-packages/:packageId/versions/:versionId/publish-confirm",             asyncHandler(adminController.publishConfirmPromptPackageVersion));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId/publish",                    asyncHandler(adminController.publishPromptPackageVersion));
adminRoutes.get("/prompt-packages/:packageId/versions/:versionId/archive-confirm",             asyncHandler(adminController.archiveConfirmPromptPackageVersion));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId/archive",                    asyncHandler(adminController.archivePromptPackageVersion));
adminRoutes.get("/api/prompt-package-versions/:versionId/preview",                             asyncHandler(adminController.promptPackageVersionPreview));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId/prompt-preview",             asyncHandler(adminController.promptPackageVersionPromptPreview));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId/prompt-test",                asyncHandler(adminController.promptPackageVersionPromptTest));
adminRoutes.post("/prompt-packages/:packageId/versions/:versionId/probe-playground",          asyncHandler(adminController.promptPackageVersionProbePlayground));
adminRoutes.post("/prompt-packages/:packageId/generate-templates",                            asyncHandler(adminController.generatePromptPackageVersionTemplates));
adminRoutes.post("/prompt-packages/:packageId/preview-behavior",                              asyncHandler(adminController.previewPromptPackageBehavior));
