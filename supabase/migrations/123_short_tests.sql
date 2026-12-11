-- 123_short_tests.sql
-- ショート評価（動画・サムネの判定）。docs/spec-short-tests.md。
-- 回答者に見せるのは「自前（YOTTO・企業）が権利を持つ動画・画像」だけ。
-- 他人の YouTube 等を埋め込んで報酬を出すのは YouTube API ポリシー III.F.3.c に反するので扱わない
-- （2026-12-11 YOTTO 決定）。ファイルは Storage の short-tests バケットか、自前の https URL。

CREATE TABLE IF NOT EXISTS short_tests (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT        NOT NULL,
  kind            TEXT        NOT NULL DEFAULT 'video' CHECK (kind IN ('video', 'thumbnail')),
  medium          TEXT        NOT NULL DEFAULT 'instagram'
                              CHECK (medium IN ('instagram', 'youtube', 'tiktok', 'other')),
  question_text   TEXT,
  -- 見てほしい人: {"genders":["female"],"age_min":20,"age_max":39,"prefectures":["宮城県"]}
  -- 空の配列・null は「しぼらない」。
  target          JSONB       NOT NULL DEFAULT '{}'::jsonb,
  -- 1 候補あたり集めたい評価の数。届いたら出さない。
  goal_per_item   INTEGER     NOT NULL DEFAULT 100 CHECK (goal_per_item BETWEEN 1 AND 5000),
  reward_points   INTEGER     NOT NULL DEFAULT 1 CHECK (reward_points BETWEEN 0 AND 3),
  status          TEXT        NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'active', 'paused', 'closed')),
  client_id       UUID        REFERENCES clients(id) ON DELETE SET NULL,
  note            TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_short_tests_status ON short_tests(status, created_at);

CREATE TABLE IF NOT EXISTS short_test_items (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id       UUID        NOT NULL REFERENCES short_tests(id) ON DELETE CASCADE,
  label         TEXT        NOT NULL,
  media_url     TEXT        NOT NULL CHECK (media_url ~ '^https://'),
  poster_url    TEXT        CHECK (poster_url IS NULL OR poster_url ~ '^https://'),
  duration_sec  NUMERIC(6,2),
  sort_order    INTEGER     NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_short_test_items_test ON short_test_items(test_id, sort_order);

-- 評価 1 件。動画は item_id に keep / skip。サムネは 2 枚の比較で、選んだ方を item_id、
-- 選ばなかった方を other_item_id に入れて verdict = 'pick'。
-- is_repeat = 同じ動画を 2 回目に出したときの答え（ぶれの確認用）。
CREATE TABLE IF NOT EXISTS short_test_ratings (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id        UUID        NOT NULL REFERENCES short_tests(id) ON DELETE CASCADE,
  item_id        UUID        NOT NULL REFERENCES short_test_items(id) ON DELETE CASCADE,
  other_item_id  UUID        REFERENCES short_test_items(id) ON DELETE CASCADE,
  line_user_id   TEXT        NOT NULL REFERENCES user_profiles(line_user_id) ON DELETE CASCADE,
  verdict        TEXT        NOT NULL CHECK (verdict IN ('keep', 'skip', 'pick')),
  watch_ms       INTEGER     CHECK (watch_ms IS NULL OR watch_ms BETWEEN 0 AND 600000),
  is_repeat      BOOLEAN     NOT NULL DEFAULT false,
  -- 同じ人・同じ組み合わせを二重に数えない。動画は pair_key = item_id、サムネは小さい id と大きい id を連結。
  pair_key       TEXT        NOT NULL,
  -- 回答時点の属性（集計の切り口。後でプロフィールが変わっても結果が動かない）
  gender         TEXT,
  age            INTEGER,
  prefecture     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (test_id, line_user_id, pair_key, is_repeat)
);

CREATE INDEX IF NOT EXISTS idx_short_ratings_user_day ON short_test_ratings(line_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_short_ratings_item ON short_test_ratings(item_id);
CREATE INDEX IF NOT EXISTS idx_short_ratings_test ON short_test_ratings(test_id);

ALTER TABLE short_tests        ENABLE ROW LEVEL SECURITY;
ALTER TABLE short_test_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE short_test_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON short_tests, short_test_items, short_test_ratings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON short_tests        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON short_test_items   TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON short_test_ratings TO service_role;

-- 動画・画像の置き場（公開読み取り。書き込みは管理画面の署名付き URL だけ）。
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('short-tests', 'short-tests', true, 104857600,
        ARRAY['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- point_histories の CHECK に short_test / short_test_rating を追加。
-- 下のリストは 082 時点の全値（082 が最後にこの CHECK を再構築した migration）＋今回の追加。
ALTER TABLE point_histories
  DROP CONSTRAINT IF EXISTS point_histories_transaction_type_check;
ALTER TABLE point_histories
  ADD CONSTRAINT point_histories_transaction_type_check
  CHECK (transaction_type IN (
    'daily_survey', 'interview_complete', 'project_completion', 'streak_bonus',
    'birthday_bonus', 'campaign_bonus', 'attribute_update', 'first_bonus',
    'continuity_bonus', 'project_bonus', 'manual_adjustment', 'redemption',
    'exchange_request', 'exchange_cancel', 'exchange_refund',
    'pool_question',
    'short_test'
  ));

ALTER TABLE point_histories
  DROP CONSTRAINT IF EXISTS point_histories_reference_type_check;
ALTER TABLE point_histories
  ADD CONSTRAINT point_histories_reference_type_check
  CHECK (reference_type IN (
    'daily_survey_answer', 'project_assignment', 'campaign', 'session', 'manual',
    'exchange_request',
    'pool_question_answer',
    'short_test_rating'
  ));
