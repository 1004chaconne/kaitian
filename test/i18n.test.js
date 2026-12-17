const test = require("node:test");
const assert = require("node:assert/strict");
const { language, translate, translateDocument } = require("../app/i18n");

test("Korean regional variants select Korean and unsupported UI locales fall back to English", () => {
  for (const locale of ["ko", "ko-KR", "ko_KR", "KO-kp"])
    assert.equal(language(locale), "ko");
  for (const locale of ["en", "ja-JP", "kok", undefined])
    assert.equal(language(locale), "en");
  assert.equal(translate("en", "Start listening"), "Start listening");
  assert.equal(translate("ko", "Start listening"), "듣기 시작");
  assert.equal(translate("ko", "External diagnostic"), "External diagnostic");
});

test("Chinese UI honors the script before the region and survives a second lookup", () => {
  for (const locale of [
    "zh",
    "zh-CN",
    "zh_SG",
    "zh-MY",
    "ZH-hans-TW",
    "zh-Hans-HK",
  ])
    assert.equal(language(locale), "zh-Hans");
  for (const locale of ["zh-TW", "zh_hk", "ZH-MO", "zh_Hant_CN", "zh-Hant-TW"])
    assert.equal(language(locale), "zh-Hant");
  for (const locale of ["zh-Hans", "zh-Hant"])
    assert.equal(language(language(locale)), locale);
  for (const locale of ["zhx", "en-ZH", "en-HK", "ja-TW", null])
    assert.equal(language(locale), "en");
});

test("Chinese privacy and review prompts preserve recipients, consent and diagnostics", () => {
  const notice =
    "Opening Opensky will stream your mic and primary screen to {provider} until you stop. API charges may apply.";
  for (const [locale, privacy, allow] of [
    [
      "zh-Hans",
      /麦克风音频和主屏幕画面.*OpenRouter 和 Google.*直到你停止监听.*API 费用/,
      "仅允许一次",
    ],
    [
      "zh-Hant",
      /麥克風音訊和主螢幕畫面.*OpenRouter 和 Google.*直到你停止聆聽.*API 費用/,
      "僅允許一次",
    ],
  ]) {
    const provider = translate(locale, "OpenRouter and Google");
    assert.match(translate(locale, notice, { provider }), privacy);
    assert.equal(translate(locale, "Allow once"), allow);
    assert.match(
      translate(locale, "{permission} access failed. {error}", {
        permission: translate(locale, "Screen"),
        error: "NotAllowedError {provider}",
      }),
      /NotAllowedError \{provider\}$/,
    );
    assert.equal(
      translate(locale, "External diagnostic"),
      "External diagnostic",
    );
  }
});

test("the action approval warning covers the risks in every UI language", () => {
  const html = require("node:fs").readFileSync(
    require.resolve("../app/bar.html"),
    "utf8",
  );
  const warning = html
    .match(/<p id="reviewHint">([^<]+)<\/p>/)[1]
    .trim()
    .replace(/\s+/g, " ");
  for (const [locale, risks] of [
    [
      "en",
      /type.*keyboard shortcuts.*record your screen.*clipboard.*Numbered selections/,
    ],
    ["ko", /텍스트.*단축키.*녹화.*클립보드.*번호/],
    ["zh-Hans", /输入.*快捷键.*录制.*剪贴板.*编号/],
    ["zh-Hant", /輸入.*快速鍵.*錄製.*剪貼簿.*編號/],
  ]) {
    const text = translate(locale, warning);
    assert.match(text, risks, locale);
    assert(text.includes(translate(locale, "Ask for clicks only")), locale);
    assert(text.includes(translate(locale, "Never ask")), locale);
  }
});

test("provider notices preserve dynamic values and privacy details", () => {
  const notice =
    "Opening Opensky will stream your mic and primary screen to {provider} until you stop. API charges may apply.";
  assert.equal(
    translate("en", notice, { provider: "Google" }),
    "Opening Opensky will stream your mic and primary screen to Google until you stop. API charges may apply.",
  );
  const ko = translate("ko", notice, { provider: "OpenRouter와 Google" });
  assert.match(ko, /중지할 때까지 마이크 음성과 주 화면/);
  assert.match(ko, /OpenRouter와 Google/);
  assert.match(ko, /API 요금/);
});

test("static localization updates text and ARIA, but not option values or scripts", () => {
  const label = { parentElement: { closest: () => null } };
  const script = { data: "Stop", parentElement: { closest: () => true } };
  const attrs = new Map([["value", "Settings"]]);
  const element = {
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name),
  };
  const doc = {
    documentElement: {},
    body: {},
    createTreeWalker: () => {
      const nodes = [label, script];
      return { nextNode: () => nodes.shift() };
    },
    querySelectorAll: () => [element],
  };
  for (const [locale, settings, voice] of [
    ["ko", "설정", "음성 시작"],
    ["zh-Hans", "设置", "启动语音"],
    ["zh-Hant", "設定", "啟動語音"],
  ]) {
    label.data = "  Settings\n";
    attrs.set("aria-label", "Start voice");
    attrs.set("title", "Settings");
    attrs.set("placeholder", "Settings");
    translateDocument(doc, locale);
    assert.equal(doc.documentElement.lang, locale);
    assert.equal(label.data, settings);
    assert.equal(script.data, "Stop");
    assert.equal(attrs.get("aria-label"), voice);
    assert.equal(attrs.get("title"), settings);
    assert.equal(attrs.get("placeholder"), settings);
    assert.equal(attrs.get("value"), "Settings");
  }
});
