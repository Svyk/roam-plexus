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

export const TEX_VERSION = VERSION;
export const TEX_PACKAGES = Object.freeze([
  "base", "ams", "amscd", "boldsymbol", "braket", "cancel", "centernot", "color", "enclose", "extpfeil", "gensymb",
  "mathtools", "mhchem", "newcommand", "physics", "textmacros", "upgreek",
]);

const EX_PER_EM = 0.5;
const MAX_TEX = 5000;
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;

// One MathJax document for the whole session. Strict: a TeX error throws instead of drawing red text.
export function createTexRenderer() {
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    packages: [...TEX_PACKAGES],
    formatError: (_jax, err) => { throw err; },
  });
  const svg = new SVG({ fontCache: "none" });
  const doc = mathjax.document("", { InputJax: tex, OutputJax: svg });

  return {
    version: TEX_VERSION,
    render(source, { display = true, color = "#1e1e1e", fontSize = 20 } = {}) {
      const text = String(source ?? "").trim();
      if (!text) throw texError("Type a formula first");
      if (text.length > MAX_TEX) throw texError("That formula is too long");
      let node;
      try {
        node = doc.convert(text, { display: !!display, em: 16, ex: 8, containerWidth: 1280 });
      } catch (error) {
        throw texError(String(error?.message || error));
      }
      const markup = adaptor.innerHTML(node);
      return finishSvg(markup, { color, fontSize });
    },
  };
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
  if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(out.slice(0, out.indexOf(">")))) {
    out = out.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return out;
}
