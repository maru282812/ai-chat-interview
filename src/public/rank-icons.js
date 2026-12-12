/* ============================================================
 * rank-icons.js — ランクアイコンのインライン SVG ビルダー（LIFF 共有）
 *
 * window.RankIcons.badge(rankCode, tier, size)  … ブロンズ〜マスターのメダル（画像。下の IMG_VER を参照）
 * window.RankIcons.grandmaster(pos, size)        … グランドマスター #pos のメダル
 * window.RankIcons.colors                        … ランク色（base / light / dark）
 *
 * デザイン（2026-12-12 作り直し・案 A「クリームに刻印」）:
 *   Hibi の画面（クリームの地・ゴールド・ティール・平らな線）に合わせ、
 *   地はクリーム、ランク色は輪と線の月桂冠と中央の印だけに使う。段位 I〜III は葉の数（3・4・5 枚）と下の点 3 つ。
 *   以前の「暗い七宝のつやメダル」は画面の中でそこだけゲームの色になっていたのでやめた。
 * 外部リクエストゼロ（CSP 安全）。
 * ============================================================ */
(function () {
  "use strict";

  // base = 輪と線、light = 葉の薄い塗り・演出の光、dark = 文字に使える濃さ
  var RANK_COLORS = {
    bronze:   { base: "#B0713A", light: "#F3E1CF", dark: "#7E4F26" },
    silver:   { base: "#8A93A6", light: "#E7EAF0", dark: "#5D6576" },
    gold:     { base: "#C9911F", light: "#FAF0D2", dark: "#A97814" },
    platinum: { base: "#2E9E90", light: "#DDF1EE", dark: "#1D6F65" },
    emerald:  { base: "#1E8A55", light: "#DCF0E5", dark: "#156139" },
    diamond:  { base: "#3C78C8", light: "#E0EAF8", dark: "#28558F" },
    master:   { base: "#7A4FC2", light: "#ECE4F8", dark: "#563489" }
  };
  var CREAM = "#FFFDF6";
  var GOLD = RANK_COLORS.gold;

  function f(n) { return n.toFixed(1); }
  function polar(cx, cy, r, deg) { var a = deg * Math.PI / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }

  // 線の月桂冠。下から上へ小さくなる。葉の数は段位で増える（I=3・II=4・III=5 枚ずつ）。
  function laurel(c, light, sw, n) {
    n = n || 5;
    var out = "", cx = 32, cy = 32, rad = 16.5;
    for (var side = -1; side <= 1; side += 2) {
      var a0 = side < 0 ? 132 : 48, step = side < 0 ? 22 : -22;
      // 茎
      var s0 = polar(cx, cy, rad, a0), s1 = polar(cx, cy, rad, a0 + step * (n - 0.7));
      out += '<path d="M' + f(s0[0]) + " " + f(s0[1]) + " A" + rad + " " + rad + " 0 0 " + (side < 0 ? 1 : 0) + " " + f(s1[0]) + " " + f(s1[1]) +
        '" fill="none" stroke="' + c + '" stroke-width="' + (sw * 0.7) + '" stroke-linecap="round"/>';
      for (var i = 0; i < n; i++) {
        var deg = a0 + step * i, p = polar(cx, cy, rad, deg), sc = 1 - i * 0.09;
        var rot = deg - side * 32;
        out += '<ellipse cx="' + f(p[0]) + '" cy="' + f(p[1]) + '" rx="' + f(2.2 * sc) + '" ry="' + f(4.6 * sc) +
          '" transform="rotate(' + f(rot) + " " + f(p[0]) + " " + f(p[1]) + ')" fill="' + light + '" stroke="' + c + '" stroke-width="' + sw + '"/>';
      }
    }
    return out;
  }

  // 中央の印。ランクが上がるほど形が増える（色だけに意味を載せない）。
  function emblem(code, c, light) {
    var s = 'stroke="' + c + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"';
    switch (code) {
      case "bronze":   return '<circle cx="32" cy="31" r="5" fill="' + light + '" ' + s + "/>";
      case "silver":   return '<circle cx="32" cy="31" r="6" fill="' + light + '" ' + s + '/><circle cx="32" cy="31" r="2.2" fill="' + c + '"/>';
      case "gold":     return '<path d="M32 23.5 L34.3 28.6 L39.8 29.2 L35.7 32.9 L36.8 38.3 L32 35.6 L27.2 38.3 L28.3 32.9 L24.2 29.2 L29.7 28.6 Z" fill="' + light + '" ' + s + "/>";
      case "platinum": return '<path d="M32 23 L39 31 L32 39 L25 31 Z" fill="' + light + '" ' + s + '/><path d="M28.5 31 H35.5" ' + s + "/>";
      case "emerald":  return '<path d="M28 23.5 H36 L40 27.5 V34.5 L36 38.5 H28 L24 34.5 V27.5 Z" fill="' + light + '" ' + s + '/><path d="M28.5 27.5 H35.5 V34.5 H28.5 Z" fill="none" stroke="' + c + '" stroke-width="1.2"/>';
      case "diamond":  return '<path d="M26 26 H38 L41 30 L32 40 L23 30 Z" fill="' + light + '" ' + s + '/><path d="M23 30 H41 M29 26 L32 30 L35 26 M32 30 V40" fill="none" stroke="' + c + '" stroke-width="1.2" stroke-linejoin="round"/>';
      default:         return "";
    }
  }

  // 段位の点（I〜III）
  function tierDots(c, tier) {
    var out = "";
    for (var i = 0; i < 3; i++) {
      var x = 26 + i * 6;
      out += i < tier
        ? '<circle cx="' + x + '" cy="54" r="2" fill="' + c + '"/>'
        : '<circle cx="' + x + '" cy="54" r="1.6" fill="none" stroke="' + c + '" stroke-width="1" opacity=".5"/>';
    }
    return out;
  }

  function svg(size, body) {
    return '<span class="rk-badge" style="display:inline-block;line-height:0">' +
      '<svg width="' + size + '" height="' + size + '" viewBox="0 0 64 64" role="img" aria-hidden="true">' + body + "</svg></span>";
  }

  function disc(c, ringW) {
    return '<circle cx="32" cy="32" r="29" fill="' + CREAM + '" stroke="' + c + '" stroke-width="' + ringW + '"/>' +
      '<circle cx="32" cy="32" r="24.6" fill="none" stroke="' + c + '" stroke-width="1" opacity=".35"/>';
  }

  function badgeMedal(code, tier, size) {
    var r = RANK_COLORS[code] || RANK_COLORS.bronze;
    return svg(size, disc(r.base, 3) + laurel(r.base, r.light, 1.2, tier + 2) + emblem(code, r.base, r.light) + tierDots(r.base, tier));
  }

  // マスター：二重の輪＋王冠
  function badgeMaster(tier, size) {
    var r = RANK_COLORS.master;
    var crown = '<path d="M23.5 37 L25.5 25.5 L30 31 L32 23.5 L34 31 L38.5 25.5 L40.5 37 Z" fill="' + r.light +
      '" stroke="' + r.base + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M24.5 40 H39.5" stroke="' + r.base + '" stroke-width="2" stroke-linecap="round"/>';
    return svg(size, disc(r.base, 3) + '<circle cx="32" cy="32" r="31" fill="none" stroke="' + r.base + '" stroke-width="1"/>' +
      laurel(r.base, r.light, 1.2, tier + 2) + crown + tierDots(r.base, tier));
  }

  // グランドマスター：ゴールドの二重輪＋順位
  function badgeGrandmaster(pos, size) {
    var c = GOLD.base, n = String(pos == null ? "" : pos);
    var fs = n.length >= 3 ? 12 : n.length === 2 ? 15 : 18;
    return svg(size, disc(c, 3) + '<circle cx="32" cy="32" r="31" fill="none" stroke="' + c + '" stroke-width="1"/>' +
      laurel(c, GOLD.light, 1.2) +
      '<text x="32" y="' + (32 + fs * 0.36) + '" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="' + fs +
      '" fill="' + GOLD.dark + '">' + (n ? "#" + n.replace(/[^0-9]/g, "") : "") + "</text>");
  }

  function normTier(t) { return (t === 1 || t === 2 || t === 3) ? t : 1; }

  // 2026-12-12: ランクの絵は画像（src/public/ranks/<rank>_<tier>.webp）。
  // fal（flux-pro v1.1）で描いた 7 枚に、段位の印（I=札の宝石 1 / II=ランク色の輪 / III=輪＋光）を重ねたもの。
  // 出どころ: resto-sns の非公開ブランチ claude/project-thread-b6s38n の rank-candidates/v2/（gen.mjs・tiers.mjs）。
  var IMG_VER = "2";
  var RANK_NAMES = { bronze: "ブロンズ", silver: "シルバー", gold: "ゴールド", platinum: "プラチナ", emerald: "エメラルド", diamond: "ダイヤモンド", master: "マスター" };
  function img(code, tier, size, extra) {
    var c = RANK_COLORS[code] ? code : "bronze";
    return '<span class="rk-badge" style="display:inline-block;position:relative;line-height:0;width:' + size + "px;height:" + size + 'px">' +
      '<img src="/public/ranks/' + c + "_" + tier + ".webp?v=" + IMG_VER + '" width="' + size + '" height="' + size +
      '" alt="' + RANK_NAMES[c] + " " + ["I", "II", "III"][tier - 1] + '" decoding="async" draggable="false" style="width:' + size + "px;height:" + size + 'px;display:block">' +
      (extra || "") + "</span>";
  }

  window.RankIcons = {
    colors: RANK_COLORS,
    badge: function (rankCode, tier, size) {
      return img(rankCode, normTier(tier), size || 64);
    },
    // 線で描いた版（旧）。画像が読めない環境の予備として残す。
    vector: function (rankCode, tier, size) {
      tier = normTier(tier);
      size = size || 64;
      return rankCode === "master" ? badgeMaster(tier, size) : badgeMedal(rankCode, tier, size);
    },
    wreath: function (rankCode, tier, size) { return this.badge(rankCode, tier, size); },
    // グランドマスター: マスター III の絵に順位を重ねる
    grandmaster: function (pos, size) {
      size = size || 64;
      var n = String(pos == null ? "" : pos).replace(/[^0-9]/g, "");
      var tag = n ? '<span style="position:absolute;left:50%;top:6%;transform:translateX(-50%);background:#0E6B5A;color:#fff;border-radius:999px;padding:0 .5em;font:800 ' +
        Math.max(9, Math.round(size * 0.16)) + 'px/1.5 system-ui,sans-serif">#' + n + "</span>" : "";
      return img("master", 3, size, tag);
    }
  };
})();
