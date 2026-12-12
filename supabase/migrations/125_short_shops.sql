-- 125_short_shops.sql
-- ショート評価 第 2 段: ミセトモ（smart-line）のお店が、自分の常連に「どっちがいい？」を聞く。
-- 常連はお店の LINE のリンク・QR から Hibi に入り、そのお店の常連として記録される（short_shop_members）。
-- お店のテスト（short_tests.shop_id）は、そのお店の常連に一番先に出し、ポイントも付く。
-- ほかの Hibi 会員にはポイントなしで出す（集計は別。お店には「常連」と「ほかの人」を分けて返す）。
-- 追加だけ（行の削除・型の変更なし）。docs/spec-short-tests.md「お店（第 2 段）」。

CREATE TABLE IF NOT EXISTS short_shops (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- どこのお店か（misetomo = ミセトモの店。shop_ref = ミセトモの shops.id）
  source      TEXT        NOT NULL DEFAULT 'misetomo',
  shop_ref    TEXT        NOT NULL,
  name        TEXT        NOT NULL,
  -- 答えてくれた常連へのお店からのお礼（例: ドリンク 1 杯サービス）。空ならお礼なし。
  reward      TEXT,
  -- 常連が Hibi に入るリンク・QR の印（推測できない長さ）
  code        TEXT        NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]{10,24}$'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, shop_ref)
);

CREATE TABLE IF NOT EXISTS short_shop_members (
  shop_id      UUID        NOT NULL REFERENCES short_shops(id) ON DELETE CASCADE,
  line_user_id TEXT        NOT NULL REFERENCES user_profiles(line_user_id) ON DELETE CASCADE,
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- そのお店の質問に全部答えてお礼が出た日時（お店で見せる画面に出す）
  rewarded_at  TIMESTAMPTZ,
  -- Hibi に入ったのがこのお店から（初めての会員）か
  is_new       BOOLEAN     NOT NULL DEFAULT false,
  PRIMARY KEY (shop_id, line_user_id)
);

CREATE INDEX IF NOT EXISTS idx_short_shop_members_user ON short_shop_members(line_user_id);

ALTER TABLE short_tests ADD COLUMN IF NOT EXISTS shop_id UUID REFERENCES short_shops(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_short_tests_shop ON short_tests(shop_id) WHERE shop_id IS NOT NULL;

ALTER TABLE short_test_ratings ADD COLUMN IF NOT EXISTS via_shop BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE short_shops        ENABLE ROW LEVEL SECURITY;
ALTER TABLE short_shop_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON short_shops, short_shop_members FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON short_shops        TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON short_shop_members TO service_role;
