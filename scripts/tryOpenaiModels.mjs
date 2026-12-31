// OpenAI の新しいモデルが動くかを 7 回だけ試す。鍵は表示も保存もしない。
import { readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
const envPath = process.argv[2] ?? "C:/work/ai-chat-interview/.env";
const key = parseEnv(readFileSync(envPath, "utf8")).OPENAI_API_KEY?.trim();
if (!key) { console.log("OPENAI_API_KEY が見つかりません"); process.exit(1); }
const clean = (s) => String(s).split(key).join("***").replace(/sk-[\w*.-]+/g, "***").slice(0, 300);
const ask = [{ role: "user", content: '架空の店の感想「店の雰囲気がよかった」を {"summary": string} の JSON で短くまとめて' }];
const schema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"], additionalProperties: false };
const tool = { type: "function", function: { name: "list_projects", description: "調査の一覧を返す", parameters: { type: "object", properties: {} } } };
const R = "responses", C = "chat/completions";
const tests = [
  ["a 古い gpt-5-mini（止まっていれば失敗が正しい）", R, { model: "gpt-5-mini", input: "はい、とだけ答えて" }],
  ["b 会話 gpt-6.1-terra", R, { model: "gpt-6.1-terra", input: "アンケートの答え「店の雰囲気がよかった」への深掘りの質問を、日本語で 1 つだけ書いて" }],
  ["c 管理ツール gpt-6-luna JSON", C, { model: "gpt-6-luna", messages: ask, response_format: { type: "json_object" }, max_completion_tokens: 2024, reasoning_effort: "low" }],
  ["d 管理チャット gpt-6-luna 道具つき", C, { model: "gpt-6-luna", messages: [{ role: "user", content: "調査の一覧を見せて" }], tools: [tool], tool_choice: "auto", max_completion_tokens: 2024, reasoning_effort: "none" }],
  ["e 投稿の文 gpt-6-luna 決まった形", C, { model: "gpt-6-luna", messages: ask, response_format: { type: "json_schema", json_schema: { name: "s", strict: true, schema } } }],
  ["f AI の露出 gpt-6-luna 検索つき", R, { model: "gpt-6-luna", tools: [{ type: "web_search" }], input: "新宿のおすすめの喫茶店は?" }],
  ["g 司令塔 gpt-6.1-terra 決まった形", R, { model: "gpt-6.1-terra", input: ask[0].content, max_output_tokens: 8000, store: false, tools: [], text: { format: { type: "json_schema", name: "s", schema, strict: true } } }],
];
const out = await Promise.all(tests.map(async ([name, path, body]) => {
  const t = Date.now();
  try {
    const res = await fetch(`https://api.openai.com/v1/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const j = await res.json();
    const sec = ((Date.now() - t) / 1000).toFixed(1);
    if (!res.ok) return `NG ${name} ${res.status} ${j.error?.code} ${sec}秒 ${clean(j.error?.message)}`;
    const m = j.choices?.[0]?.message;
    const text = m ? (m.tool_calls ? `道具: ${m.tool_calls[0].function.name}` : m.content) : (j.output ?? []).flatMap((o) => o.content ?? []).map((c) => c.text ?? "").join("");
    return `${text ? "OK" : "空"} ${name} ${sec}秒 ${clean(text)}`;
  } catch (e) { return `NG ${name} ${clean(e.message)}`; }
}));
writeFileSync(new URL("./tryOpenaiModels.result.log", import.meta.url), out.join("\n") + "\n");
console.log(out.join("\n") + "\n\n終わりました。この画面は閉じて大丈夫です。");
