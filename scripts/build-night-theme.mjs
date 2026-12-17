// Builds app/night-theme.css from app/globals.css: the black theme used on every screen while the home design
// 夜の水槽と金魚 is chosen (the <html> element then carries the class "theme-night").
//
// Every declaration that sets a colour is copied, in the same order, under `:where(html.theme-night)` (which adds no
// specificity, so the cascade between the copies is the same as between the originals), with each colour turned into
// its night counterpart: lightness is inverted in OKLab (light paper becomes near black, dark ink becomes pale) while
// hue and most of the chroma are kept, so every pair of text and background keeps its contrast and the accents keep
// their colour. Shadows and dimming scrims stay dark, and images blended with multiply (which would vanish into black) are drawn normally. The home screens of the designs are left alone (they are drawn
// for their own backgrounds already), and so is the shogi board, which keeps its wood and black pieces.
//
// Runs before every build (npm "prebuild"), so the night theme always follows the current stylesheet.
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import postcss from "postcss";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = readFileSync(root + "app/globals.css", "utf8");

/* ---------- colours ---------- */
const NAMED = {white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], whitesmoke: [245, 245, 245], ivory: [255, 255, 240]};
const toLin = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const toSrgb = c => { const v = c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055; return Math.max(0, Math.min(255, Math.round(v * 255))); };
function oklab([r, g, b]) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(.4122214708 * R + .5363325363 * G + .0514459929 * B), m = Math.cbrt(.2119034982 * R + .6806995451 * G + .1073969566 * B), s = Math.cbrt(.0883024619 * R + .2817188376 * G + .6299787005 * B);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
  return [toSrgb(4.0767416621 * l - 3.3077115913 * m + .2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - .3413193965 * s), toSrgb(-.0041960863 * l - .7034186147 * m + 1.707614701 * s)];
}
const smooth = x => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
/**
 * The night counterpart of an opaque colour for a given role (text, background, border):
 * - greys and tinted greys swap lightness: paper becomes near black, ink becomes pale; pure white surfaces (cards,
 *   panels) become a black a little lighter than the page, so they still stand out from it;
 * - colourful accents keep their lightness (gold stays gold, red stays red), and keep most of their chroma;
 * - text is never darker than a comfortably readable level on the black page.
 */
/** Colours given a night colour of their own: the deep green of the main actions becomes the gold of the goldfish design. */
const NIGHT_COLORS = {"3c4938": [201, 163, 90], "2e3b2b": [220, 184, 113]};
function night(rgb, role = "plain") {
  const hex = rgb.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  if (NIGHT_COLORS[hex]) return NIGHT_COLORS[hex];
  const [L, a, b] = oklab(rgb), C = Math.hypot(a, b);
  const inverted = L >= .985 ? .205 : .1 + (1 - L) * 1.02;
  const vivid = smooth((C - .035) / .08);
  let L2 = inverted * (1 - vivid) + L * vivid;
  if (role === "text") L2 = Math.max(L2, .7);
  if (role === "border") L2 = Math.max(L2, .34);           // lines and field edges stay visible on black
  return fromOklab([Math.min(.97, L2), a * .95, b * .95]);
}
const luminance = rgb => rgb.reduce((s, v, i) => s + [.2126, .7152, .0722][i] * toLin(v), 0);
const contrast = (x, y) => { const p = luminance(x) + .05, q = luminance(y) + .05; return Math.max(p, q) / Math.min(p, q); };
function parseColor(s) {
  let m;
  if ((m = /^#([0-9a-f]{3,8})$/i.exec(s))) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return {rgb: [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1};
  }
  if ((m = /^rgba?\(([^)]*)\)$/i.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    if (p.length < 3) return null;
    const ch = p.slice(0, 3).map(v => v.endsWith("%") ? parseFloat(v) * 2.55 : parseFloat(v));
    const a = p[3] === undefined ? 1 : p[3].endsWith("%") ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
    return ch.some(Number.isNaN) ? null : {rgb: ch, a};
  }
  if ((m = /^hsla?\(([^)]*)\)$/i.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const h = parseFloat(p[0]) / 360, sat = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100, a = p[3] === undefined ? 1 : p[3].endsWith("%") ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
    const f = n => { const k = (n + h * 12) % 12, x = sat * Math.min(l, 1 - l); return 255 * (l - x * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return {rgb: [f(0), f(8), f(4)], a};
  }
  if (NAMED[s.toLowerCase()]) return {rgb: NAMED[s.toLowerCase()], a: 1};
  return null;
}
const fmt = ({rgb, a}) => a >= 1 ? "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("") : `rgba(${rgb.join(",")},${+a.toFixed(3)})`;
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|hsla?\([^()]*\)|\b(?:white|black|whitesmoke|ivory|silver|gr[ae]y)\b/g;

/** Turns every colour in a declaration's value into its night counterpart for its role (text, background, shadow...). */
function convert(value, role) {
  return value.replace(COLOR, token => {
    const c = parseColor(token);
    if (!c) return token;
    const [L] = oklab(c.rgb);
    if (role === "shadow") {
      // shadows stay shadows (dark), a touch stronger to show on black; white glows behind text become dark halos
      return L < .6 ? fmt({rgb: [0, 0, 0], a: Math.min(1, c.a * 1.8)}) : fmt({rgb: night(c.rgb, "background"), a: c.a});
    }
    if (role === "background" && L < .35 && c.a >= .18 && c.a < 1) {
      // a dark see-through layer is a scrim dimming what is behind it (dialogs): it stays dark
      return fmt({rgb: [0, 0, 0], a: Math.min(.85, c.a + .15)});
    }
    return fmt({rgb: night(c.rgb, role), a: c.a});
  });
}
const roleOf = (prop, value) => {
  if (/shadow/i.test(prop)) return "shadow";
  if (/^background/i.test(prop)) return "background";
  if (/^(color|-webkit-text-fill-color|caret-color|text-decoration(-color)?)$/i.test(prop)) return "text";
  if (/^(border|outline|column-rule)/i.test(prop)) return "border";
  if (prop.startsWith("--")) {
    if (/ink|text|muted|fg|label|title|accent-text/i.test(prop)) return "text";
    if (/line|border|rule/i.test(prop)) return "border";
    if (/paper|surface|bg|back|panel|card|fill|sheet/i.test(prop)) return "background";
  }
  return "plain";
};
/** Night values of the stylesheet's colour variables (the last definition wins), for checking text against them. */
const nightVars = new Map();
/** Variables given a colour of their own at night: the main action colour becomes the gold of the goldfish design. */
const NIGHT_VARS = {"--action": "#c9a35a", "--action-hover": "#dcb871", "--action-text": "#141310", "--tsume-choice-active": "#c9a35a",
  // text fields and selects: a recessed field with a visible edge, so they do not melt into the panel around them
  "--field-line": "#6f695c", "--field-bg": "#0f0e0b"};
/** A single plain colour in a value (no gradient), or null; `var(--x)` is resolved to the variable's night value. */
const solid = value => {
  const v = /^\s*var\((--[\w-]+)\)\s*$/.exec(value);
  if (v) return nightVars.get(v[1]) ?? null;
  const m = value.match(COLOR); COLOR.lastIndex = 0;
  if (!m || m.length !== 1 || /gradient|url\(|var\(/i.test(value)) return null;
  const c = parseColor(m[0]); return c && c.a >= .95 ? c.rgb : null;
};

/* ---------- which rules ---------- */
const COLOR_PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left|block|inline)(-(start|end))?|border(-(top|right|bottom|left))?-color|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|text-decoration-color|column-rule|column-rule-color|scrollbar-color|-webkit-text-fill-color|-webkit-tap-highlight-color)$/i;
// left as they are: the design home screens (already drawn for their own background) and the shogi board and pieces
const KEEP = /home-screen|home-ocean|home-card-animal|home-animal|fish-|whale|goldfish|jellyfish|shallows|pond|\.(square|piece)\b|\.board-(grid|wrap)\b|hand-piece-shape|promotion-piece|research-start-(piece|cell|board)/i;

function scope(selector) {
  return selector.split(",").map(s => {
    const t = s.trim();
    if (/^html\b/.test(t)) return t.replace(/^html/, "html:where(.theme-night)");
    if (/^:root\b/.test(t)) return t.replace(/^:root/, ":root:where(.theme-night)");
    return ":where(html.theme-night) " + t;
  }).join(",");
}

const out = postcss.root();
out.append(postcss.comment({text: " Generated by scripts/build-night-theme.mjs from app/globals.css. Do not edit by hand. "}));
out.append(postcss.rule({selector: ":root:where(.theme-night)", nodes: [postcss.decl({prop: "color-scheme", value: "dark"})]}));
let copied = 0;
function walk(container, target) {
  container.each(node => {
    if (node.type === "atrule") {
      if (/keyframes|font-face|import|charset/i.test(node.name)) return;
      const at = postcss.atRule({name: node.name, params: node.params});
      walk(node, at);
      if (at.nodes && at.nodes.length) target.append(at);
      return;
    }
    if (node.type !== "rule" || KEEP.test(node.selector)) return;
    const decls = [];
    node.each(d => {
      if (d.type !== "decl") return;
      if (/^mix-blend-mode$/i.test(d.prop) && /multiply/i.test(d.value)) { decls.push(postcss.decl({prop: d.prop, value: "normal"})); return; }
      const custom = d.prop.startsWith("--");
      if (custom ? !COLOR.test(d.value) : !COLOR_PROPS.test(d.prop)) { COLOR.lastIndex = 0; return; }
      COLOR.lastIndex = 0;
      const value = NIGHT_VARS[d.prop] ?? convert(d.value, roleOf(d.prop, d.value));
      if (d.prop.startsWith("--")) { const c = solid(value); if (c) nightVars.set(d.prop, c); }
      decls.push(postcss.decl({prop: d.prop, value, important: d.important}));
    });
    if (!decls.length) return;
    // a rule that sets both its background and its text (buttons, badges, chips): make sure the text stays readable
    const bg = decls.filter(d => /^background(-color)?$/i.test(d.prop)).map(d => solid(d.value)).find(Boolean);
    const fg = decls.find(d => /^color$/i.test(d.prop));
    const fgRgb = fg && solid(fg.value);
    if (bg && fgRgb && contrast(bg, fgRgb) < 4.5) {
      const light = [244, 238, 226], dark = [20, 19, 16], useLight = contrast(bg, light) >= contrast(bg, dark);
      fg.value = fmt({rgb: useLight ? light : dark, a: 1});
      // a coloured badge or button whose text is still faint: shift the colour a little (deeper under light text,
      // lighter under dark text) until the text reads well
      const bgDecl = decls.find(d => /^background(-color)?$/i.test(d.prop) && solid(d.value) && !/var\(/.test(d.value));
      const text = useLight ? light : dark;
      if (bgDecl && contrast(bg, text) < 4.5) {
        let [L, A, B] = oklab(bg), shifted = bg;
        while (contrast(shifted, text) < 4.5 && L > .2 && L < .95) { L += useLight ? -.02 : .02; shifted = fromOklab([L, A, B]); }
        bgDecl.value = bgDecl.value.replace(COLOR, () => fmt({rgb: shifted, a: 1})); COLOR.lastIndex = 0;
      }
    }
    target.append(postcss.rule({selector: scope(node.selector), nodes: decls}));
    copied += decls.length;
  });
}
const parsed = postcss.parse(source);
walk(parsed, postcss.root());          // first pass: learn the night values of the colour variables
copied = 0;
walk(parsed, out);
writeFileSync(root + "app/night-theme.css", out.toString() + "\n");
console.log(`night theme: ${copied} colour declarations`);
