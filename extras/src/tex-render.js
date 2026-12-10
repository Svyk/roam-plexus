// TeX to SVG with MathJax, all in memory: a lite DOM adaptor, no fonts fetched, glyphs written as paths (no font cache,
// so the SVG holds no <use> links). Loaded lazily by the companion on the first formula.
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { VERSION } from "mathjax-full/js/components/version.js";
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/braket/BraketConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/centernot/CenternotConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/enclose/EncloseConfiguration.js";
import "mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js";
import "mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/physics/PhysicsConfiguration.js";
import "mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js";
import "mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js";
import "mathjax-full/js/input/tex/action/ActionConfiguration.js";
import "mathjax-full/js/input/tex/bbox/BboxConfiguration.js";
import "mathjax-full/js/input/tex/bussproofs/BussproofsConfiguration.js";
import "mathjax-full/js/input/tex/cases/CasesConfiguration.js";
import "mathjax-full/js/input/tex/colortbl/ColortblConfiguration.js";
import "mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js";
import "mathjax-full/js/input/tex/empheq/EmpheqConfiguration.js";
import "mathjax-full/js/input/tex/html/HtmlConfiguration.js";
import "mathjax-full/js/input/tex/noerrors/NoErrorsConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import "mathjax-full/js/input/tex/setoptions/SetOptionsConfiguration.js";
import "mathjax-full/js/input/tex/tagformat/TagFormatConfiguration.js";
import "mathjax-full/js/input/tex/textcomp/TextcompConfiguration.js";
import "mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js";
import "mathjax-full/js/input/tex/verb/VerbConfiguration.js";

export const TEX_VERSION = VERSION;
export const TEX_PACKAGES = Object.freeze([
  "base", "ams", "amscd", "boldsymbol", "braket", "cancel", "centernot", "color", "enclose", "extpfeil", "gensymb",
  "mathtools", "mhchem", "newcommand", "physics", "textmacros", "upgreek",
  "action", "bbox", "bussproofs", "cases", "colortbl", "configmacros", "empheq", "html", "noerrors", "noundefined",
  "setoptions", "tagformat", "textcomp", "unicode", "verb",
]);

const EX_PER_EM = 0.5;
const MAX_TEX = 5000;
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;

const MAX_PREAMBLE = 20000;

// One MathJax document per preamble: macros a preamble defines stay in the document, so a changed or removed preamble
// gets a fresh one. Strict: a TeX error throws instead of drawing red text.
export function createTexRenderer() {
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  // \toggle (the action package) hooks a click listener on its SVG node; a lite node has none, and an image has no clicks.
  const nodeProto = Object.getPrototypeOf(adaptor.node("g"));
  if (typeof nodeProto.addEventListener !== "function") nodeProto.addEventListener = () => {};
  let current = null;

  const documentFor = (preamble) => {
    if (current && current.preamble === preamble) return current.doc;
    const tex = new TeX({
      packages: [...TEX_PACKAGES],
      formatError: (_jax, err) => { throw err; },
    });
    const svg = new SVG({ fontCache: "none" });
    const doc = mathjax.document("", { InputJax: tex, OutputJax: svg });
    current = { preamble, doc };
    return doc;
  };
  const convert = (preamble, text, display) => {
    const doc = documentFor(preamble);
    return doc.convert(preamble ? `${preamble}\n${text}` : text, { display: !!display, em: 16, ex: 8, containerWidth: 1280 });
  };

  return {
    version: TEX_VERSION,
    render(source, { display = true, color = "#1e1e1e", fontSize = 20, preamble = "" } = {}) {
      const text = String(source ?? "").trim();
      if (!text) throw texError("Type a formula first");
      if (text.length > MAX_TEX) throw texError("That formula is too long");
      const pre = typeof preamble === "string" ? preamble.trim() : "";
      if (pre.length > MAX_PREAMBLE) throw preambleError("it is too long");
      let node;
      try {
        node = convert(pre, text, display);
      } catch (error) {
        // A broken preamble must not read as a broken formula: check the preamble alone before blaming the formula.
        if (pre) {
          try { convert(pre, "{}", false); } catch (inPreamble) { throw preambleError(String(inPreamble?.message || inPreamble)); }
        }
        throw texError(String(error?.message || error));
      }
      const markup = adaptor.innerHTML(node);
      return finishSvg(markup, { color, fontSize });
    },
  };
}

function preambleError(message) {
  const error = new Error(`The LaTeX preamble has an error: ${message}`);
  error.code = "PREAMBLE_ERROR";
  return error;
}

function texError(message) {
  const error = new Error(message);
  error.code = "TEX_ERROR";
  return error;
}

// MathJax sizes the SVG in ex; an image needs pixels. One ex is half the font size. currentColor becomes the colour
// asked for, because an SVG drawn as an image has no CSS colour to inherit.
export function finishSvg(markup, { color = "#1e1e1e", fontSize = 20 } = {}) {
  const start = markup.indexOf("<svg");
  if (start < 0) throw texError("MathJax returned no SVG");
  let out = markup.slice(start, markup.lastIndexOf("</svg>") + 6);
  const size = Number.isFinite(Number(fontSize)) && Number(fontSize) > 0 ? Math.min(400, Number(fontSize)) : 20;
  const ex = size * EX_PER_EM;
  const px = (attr) => {
    const m = new RegExp(`\\s${attr}="([0-9.]+)ex"`).exec(out.slice(0, out.indexOf(">")));
    return m ? Math.max(1, Math.round(Number(m[1]) * ex * 100) / 100) : null;
  };
  if (/\swidth="100%"/.test(out.slice(0, out.indexOf(">")))) throw texError("Equation tags (\\tag, numbered equations) cannot be drawn as an image yet");
  const width = px("width");
  const height = px("height");
  if (!width || !height) throw texError("MathJax returned no size");
  const head = out.slice(0, out.indexOf(">"))
    .replace(/\swidth="[^"]*"/, ` width="${width}"`)
    .replace(/\sheight="[^"]*"/, ` height="${height}"`)
    .replace(/\sstyle="[^"]*"/, "");
  out = head + out.slice(out.indexOf(">"));
  const paint = COLOR.test(String(color)) ? String(color) : "#1e1e1e";
  out = out.replace(/currentColor/g, paint);
  out = makeInert(out);
  if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(out.slice(0, out.indexOf(">")))) {
    out = out.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return out;
}

// The html package adds \href, \class, \style and \cssId. The SVG is drawn as an image and uploaded as a file, so it is
// made inert first: no links, scripts, event handlers or external loads. A \style keeps only plain paint and font
// properties; class and id stay (they do nothing in an image).
const STYLE_OK = new Set(["color", "fill", "stroke", "opacity", "background", "background-color", "font-style", "font-weight", "font-family", "font-size", "text-decoration"]);
const STYLE_BAD = /url\(|expression|javascript|@|\\|&|<|>/i;

function cleanStyle(value) {
  const kept = [];
  for (const part of String(value).split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const name = part.slice(0, at).trim().toLowerCase();
    const val = part.slice(at + 1).trim();
    if (STYLE_OK.has(name) && val && !STYLE_BAD.test(val)) kept.push(`${name}: ${val}`);
  }
  return kept.join("; ");
}

export function makeInert(markup) {
  let out = String(markup);
  out = out.replace(/<(script|style|foreignObject|iframe|object|embed|image|use)\b[\s\S]*?<\/\1\s*>/gi, "");
  out = out.replace(/<(script|style|foreignObject|iframe|object|embed|image|use)\b[^>]*\/?>/gi, "");
  out = out.replace(/<\/?a\b[^>]*>/gi, "");
  out = out.replace(/\s(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, a, b) => {
    const clean = cleanStyle(a ?? b ?? "");
    return clean ? ` style="${clean.replace(/"/g, "&quot;")}"` : "";
  });
  return out;
}
