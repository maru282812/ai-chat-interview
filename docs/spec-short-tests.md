# ショート評価（動画・サムネの判定）

作成: 2026-12-11。企画ページ: https://claude.ai/artifact/3R744BRq6yof1W9LjCj8sU

## 何をするか

自前の動画・サムネの候補を、見てほしい人（性別・年齢・都道府県）の回答者に縦スワイプで判定してもらう。
- 動画: 1 本ずつ流して「続けて見たい / 飛ばす」。見た秒数も取る
- サムネ: 同じテストの 2 枚を並べて「押したくなる方」を選ぶ（総当たりの組み合わせ）
- 1 評価 = reward_points（既定 1pt = 1 円）。ポイントは 1 人 1 日 30 件まで（`SHORT_DAILY_CAP`）
- 条件に合う人向けのテストを先に出す（ポイントあり）。条件に合わない人も、そのあとにポイントなしで判定できる（2026-12-12 YOTTO）。ポイントなしの判定に上限はない
- 集計の本体は評価したときの属性が条件に合う人だけ。条件外の人の結果は管理画面に「参考」として別に出す。目標件数も条件に合う人だけで数える

## 決まり（2026-12-11 YOTTO 決定）

- 回答者に見せるのは**こちらに権利がある動画・画像だけ**（YOTTO・企業の候補、studio で流行りの型をまねて作った自前の見本、許可をくれた作り手のもの）
- 他人の YouTube を埋め込んで報酬を出すのは YouTube API ポリシー III.F.3.c（視聴・反応への報酬の禁止）に反するので扱わない
- 回答者にはテスト名・企業・目的を返さない

## 置き場所

| もの | 場所 |
|---|---|
| DB | migration 123（short_tests / short_test_items / short_test_ratings、Storage バケット short-tests、point_histories の CHECK に short_test） |
| 純関数（誰に出すか・受け付け・集計） | src/lib/shortTest.ts（テスト: src/tests/shortTest.test.ts） |
| 回答者の画面 | /liff/shorts（src/views/liff/shorts.ejs）。下のタブ「動画」と、案件一覧の上の入口（出せるカードがある人だけ） |
| 管理画面 | /admin/short-tests（作る・候補を上げる・出す/止める・結果） |

## 補充（2026-12-12 YOTTO「候補がなくなる前に補充する」）

- 状態に「控え（queued）」がある。集め中（出していて目標に届いていない）が `SHORT_MIN_OPEN`（2）本を切ると、控えが古い順に自動で出る。目標に届いたテストは自動で「終わり」（`planRefill`。画面を開いたときに 1 分に 1 回）
- 控えの入れ方: 管理画面の「控えに入れる」、または `POST /api/short-tests/intake`（`Authorization: Bearer SHORT_INTAKE_TOKEN`）。動画づくり（resto-sns studio）が、冒頭違いの 3 本を書き出したときに広告の候補として入れる。ファイルはこちらの Storage に写す。同じ `source` + `sourceRef` は二重に入らない
- 本文: `{ source, sourceRef, title, kind, medium, question?, target?, goalPerItem?, note?, items: [{ label, url, durationSec? }] }`。migration 124

## 手抜き・ぶれの外し方

- ボタンは 2 秒（短い動画は 9 割）見るまで押せない。サーバーも 1 秒未満は受け付けない
- 集計では「3 秒未満かつ動画の半分未満」の評価を外す
- 同じテストで 3 本評価した人に、最初の 1 本をもう一度出す（2 回目）。答えが変わった人の評価はそのテストの集計から外す。2 回目そのものは数えない

## お店（第 2 段・2026-12-13）

YOTTO 12-13「ミセトモで Hibi の会員を増やす」。ミセトモ（smart-line）のお店が、自分の常連に「どっちがいい？」を聞く。

- 流れ: ミセトモの画面で写真 2〜4 枚か動画 1〜4 本を上げる → お店の LINE で常連に送る（または店頭の QR）→ 常連は `https://liff.line.me/<マイページの LIFF>/shorts?shop=<印>` で Hibi に入る（会員になる・そのお店の常連として記録）→ そのお店の質問が一番先に出る（1pt）→ 全部答えるとお店のお礼の画面（日時つき・お店で見せる）→ ほかの動画へ（Hibi の友だちでなければ友だち追加のボタン）
- DB: migration 125（short_shops・short_shop_members・short_tests.shop_id・short_test_ratings.via_shop）
- お店のテストの「見てほしい人」はそのお店の常連（属性の条件は見ない）。常連でない Hibi 会員にもポイントなしで後ろに出し、お店には「常連」と「ほかの人」を分けて返す。目標は 1 候補 30（届いたら自動で終わり）。補充の「出している本数」には数えない
- 受け口（ミセトモのサーバーから・`Authorization: Bearer SHORT_INTAKE_TOKEN`）: `POST /api/short-shops/upsert {shopRef,name,reward?}` → 印・リンク・常連の数 / `upload-url {shopRef,mimeType}` → 署名付き URL（Storage の short-tests/shops/<お店>/）/ `tests {shopRef,title?,question?,items:[{url,label?,durationSec?}]}`（候補はそのお店の置き場の URL だけ）/ `summary {shopRef}` / `tests/close {shopRef,testId}`
- 回答者: `POST /liff/shorts/join {shop}`、`GET /liff/shorts-data?shop=<印>`（お店の残り・お礼）。お礼は景品表示法の総付景品の上限の中でお店が決める（ミセトモの画面に注意書き）

### YouTube の動画（2026-12-13 YOTTO「検索して選んだ動画をそのまま見せる」）

- ミセトモの画面で YouTube のショートを言葉で探して 1〜4 本選ぶ → `POST /api/short-shops/youtube-tests {shopRef,question?,videos:[{videoId,durationSec?}]}` → 候補は `https://www.youtube.com/shorts/<ID>`、回答者の画面は IFrame API の埋め込みで見せ、再生中の時間を見た秒数にする
- YouTube API 開発者ポリシー III.F.3.c（埋め込みの視聴・反応への報酬の禁止）のため reward_points = 0。今日のポイントの残りを使わず、お店のお礼の数え上げにも入れない（12-13 に YOTTO へ説明済み）

## まだやらないこと

- 企業が自分で依頼する画面・支払い（第 3 段）
- 回答者への LINE 通知

## 権利・期限・設計図（Phase 1、2026-12-13、migration 126）

YOTTO の方針（12-13）: 企業・お店が用意した動画・サムネを Hibi で自前配信して見てもらい、ポイントを返す。将来は YOTTO が「動画設計図」から検証動画を作り、企業が選べるようにする。

- 候補ごとに `rights_status`（own 依頼主のもの / licensed 許諾あり / yotto_original YOTTO 制作 / reference 参考）・`rights_until`（日本時間のその日まで。過ぎたら回答者に出さず、受け付けもしない）・`rights_note`
- reference は他人の公開動画（YouTube の埋め込み）。ポイントは付けない（YouTube API 開発者ポリシー III.F.3.c）。reference が入ったテストは保存のたびに reward_points = 0
- `params` = 動画設計図の項目（blueprint_id・variant_id・industry・objective・hook_type・hook_copy・actor_type・visual_style・offer・cta・brand_name・test_variable・message_order・duration_sec）。知らないキーは捨てる（`cleanParams`）
- `short_tests.compare` = このテストで比べるもの（例 hook_copy・actor_type・広告まるごと）
- 受け口 `/api/short-tests/intake` の items に `rightsStatus`（既定 yotto_original、reference は受けない）・`rightsUntil`・`rightsNote`・`params`、テストに `compare`
- 管理画面: 候補ごとの「権利・設計図」で変える（出している途中でも可）。結果の「CSV」は LINE の ID を出さずテストの中の通し番号（BOM 付き・式にならないよう ' を前に付ける）
- 配信は今の Supabase Storage（自前配信）。重くなったら Cloudflare Stream へ移す（未着手）

## 比べて読む（Phase 2、2026-12-13・migration なし）

- 結果の上に「差があると言えるか」: 1 位と 2 位の率の差を 2 標本の比率の検定（95%、z ≥ 1.96）で見る。どちらかが 20 件未満なら判定しない。言えないときは「今の率のままなら 1 候補あたり約 N 件で言えそう」（目安）
- 各候補の棒に 95% のぶれの幅（Wilson）
- テストの「比べるもの」（冒頭のセリフ・人物・構成など）を選ぶと、候補の設計図の値が同じものを足し合わせて表示（値が 1 種類なら出さない）
- 属性別に都道府県（多い 8 つ）
- 見ずに押す人を外す: 直近 30 日・全部のテストの動画の評価が 12 件以上あって、全部「見たい」か全部「飛ばす」の人。少ない人は判定しない
