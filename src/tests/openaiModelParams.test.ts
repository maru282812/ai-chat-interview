import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chatCompletionParams } from "../config/openaiModelParams";

const base = { maxTokens: 1200, temperature: 0.3 };

// gpt-6 系: temperature / max_tokens を渡さない
assert.deepEqual(chatCompletionParams({ ...base, model: "gpt-6-luna" }), {
  max_completion_tokens: 2224,
  reasoning_effort: "low",
});
// tools つきは "none" でないと API に断られる
assert.deepEqual(chatCompletionParams({ ...base, model: "gpt-6-luna", usesTools: true }), {
  max_completion_tokens: 2224,
  reasoning_effort: "none",
});
assert.equal(
  (chatCompletionParams({ ...base, model: "gpt-6.1-terra" }) as { reasoning_effort: string }).reasoning_effort,
  "low"
);
// gpt-5 系は "none" を受け付けない
assert.deepEqual(chatCompletionParams({ ...base, model: "gpt-5.4-mini", usesTools: true }), {
  max_completion_tokens: 2224,
  reasoning_effort: "low",
});
// 従来のモデル
assert.deepEqual(chatCompletionParams({ ...base, model: "gpt-4o-mini", usesTools: true }), {
  temperature: 0.3,
  max_tokens: 1200,
});

// 停止した・停止日が決まっているモデルを、本番の設定と既定値に戻さない
const RETIRED = /["=\s](gpt-5(-mini|-nano|-pro)?|gpt-4o(-mini)?|gpt-4\.1(-mini|-nano)?)["\s]/;
for (const file of ["wrangler.toml", ".env.example", "src/config/env.ts"]) {
  const lines = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => /OPENAI_(TOOL_)?MODEL|ADMIN_CHAT_MODEL/.test(line) && !/^\s*(\/\/|#)/.test(line));
  assert.ok(lines.length > 0, `${file} にモデルの設定が見つからない`);
  for (const line of lines) assert.ok(!RETIRED.test(`${line} `), `${file}: 停止したモデル: ${line.trim()}`);
}

console.log("openaiModelParams.test: ok");
