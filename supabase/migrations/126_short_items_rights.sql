-- 126_short_items_rights.sql
-- ショート評価の候補ごとに「権利」「使える期限」「設計図の項目」を持つ（Phase 1、2026-12-13）。
-- rights_status:
--   own            = 依頼した企業・お店が自分で持っている動画・画像（ポイントの対象）
--   licensed       = 作り手から調査に使う許諾をもらったもの（ポイントの対象）
--   yotto_original = YOTTO が設計図から作った検証動画（ポイントの対象）
--   reference      = 他人の公開動画（YouTube の埋め込み）。参考として見るだけ・ポイントなし
-- rights_until: この日（日本時間）を過ぎたら回答者に出さない。null は期限なし。
-- params: 動画設計図の項目（何を比べるか・人物・冒頭・構成・CTA など）。docs/spec-short-tests.md「設計図」
-- short_tests.compare: このテストで比べるもの（例 hook_copy・actor_type・whole）。

ALTER TABLE short_test_items
  ADD COLUMN IF NOT EXISTS rights_status TEXT NOT NULL DEFAULT 'own',
  ADD COLUMN IF NOT EXISTS rights_until  DATE,
  ADD COLUMN IF NOT EXISTS rights_note   TEXT,
  ADD COLUMN IF NOT EXISTS params        JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$ BEGIN
  ALTER TABLE short_test_items ADD CONSTRAINT short_test_items_rights_status_chk
    CHECK (rights_status IN ('own', 'licensed', 'yotto_original', 'reference'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE short_test_items ADD CONSTRAINT short_test_items_params_obj_chk
    CHECK (jsonb_typeof(params) = 'object');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- いまある YouTube の候補は参考に寄せる
UPDATE short_test_items i SET rights_status = 'reference'
  FROM short_tests t
 WHERE i.test_id = t.id AND t.medium = 'youtube' AND i.media_url LIKE 'https://www.youtube.com/%'
   AND i.rights_status = 'own';

ALTER TABLE short_tests ADD COLUMN IF NOT EXISTS compare TEXT;
