-- 124_short_tests_queue.sql
-- ショート評価の「控え」と自動の補充（docs/spec-short-tests.md「補充」）。
-- 追加だけ（行の削除・型の変更なし）。status の CHECK に 'queued'（控え）を足すため、CHECK だけ張り替える。
--   queued = 補充を待つ控え。出しているテストのうち目標に届いていないものが少なくなったら、
--            古い順に active へ上がる（src/services/shortTestService.ts refill）。
--   source / source_ref = どこから来たか（admin = 管理画面で作った / studio = resto-sns の動画づくり など）。
--            同じ元を二重に入れないため、source_ref が入っている行は (source, source_ref) を一意にする。

ALTER TABLE short_tests DROP CONSTRAINT IF EXISTS short_tests_status_check;
ALTER TABLE short_tests
  ADD CONSTRAINT short_tests_status_check
  CHECK (status IN ('draft', 'queued', 'active', 'paused', 'closed'));

ALTER TABLE short_tests ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'admin';
ALTER TABLE short_tests ADD COLUMN IF NOT EXISTS source_ref TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_short_tests_source_ref
  ON short_tests(source, source_ref) WHERE source_ref IS NOT NULL;
