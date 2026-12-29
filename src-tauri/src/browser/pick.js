// What the host reads of the element a person picked (`pick.rs`): run by CDP in a world of its own, so nothing a page's
// script replaced (a prototype, `JSON`) is used here. `this` is the element (or, for "secrets" and "frame", a frame's).
// Values the person typed are never read: a field that may hold a secret gives neither its value nor its place's pixels
// ("secrets": the places the picture is blanked at). What comes back is checked again by the host (`picked.rs`).
function (what) {
  const HTML_MOST = 4000, TEXT_MOST = 400, ATTRIBUTE_MOST = 160, NODES_MOST = 100000;
  const tagOf = (el) => el.localName.toLowerCase();
  const attr = (el, name) => el.getAttribute(name) ?? "";
  const words = (text) => text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ").toLowerCase();
  const SECRET =
    /\b(pass ?(word|code|phrase|wd)?|pwd|pin|otp|totp|secret|token|api ?key|cvv ?2?|cvc ?2?|csc|cc ?(num|number|no|name|csc|exp|month|year)|security ?code|verification ?code|card ?(number|num|no|holder|name|code|cvc|cvv|expiry|exp)|(credit|debit) ?card|name ?on ?card|iban|bic|account ?(number|no)|routing ?(number|no)|sort ?code|expiry|expiration|exp ?(date|month|year)|ssn)\b/;

  /** A field, or anything that carries a value, that may hold a secret: a password, a hidden field, a payment's. */
  const isSecret = (el) => {
    const tag = tagOf(el);
    const field = tag === "input" || tag === "textarea" || tag === "select";
    if (!field && !el.hasAttribute("value") && !el.isContentEditable) return false;
    const type = attr(el, "type").toLowerCase();
    if (type === "password" || type === "hidden") return true;
    const fills = attr(el, "autocomplete").toLowerCase();
    if (/(^|\s)(cc-\S+|current-password|new-password|one-time-code)(\s|$)/.test(fills)) return true;
    const labels = field && el.labels ? [...el.labels].slice(0, 4).map((label) => (label.textContent ?? "").slice(0, 200)) : [];
    return SECRET.test(words([attr(el, "name"), el.id, attr(el, "placeholder"), attr(el, "aria-label"), attr(el, "title"), attr(el, "data-testid"), field ? "" : tag, ...labels].join(" ")));
  };
  const SAFE_ON_SECRET = new Set(["type", "name", "id", "class", "placeholder", "autocomplete", "role", "aria-label", "required", "disabled", "inputmode", "maxlength"]);
  const UNREAD = new Set(["script", "style", "noscript", "template", "iframe", "frame", "object", "embed", "head"]);

  const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const shortened = (value) => {
    if (/^\s*(data|blob|javascript):/i.test(value)) return value.trim().split(/[;,:]/)[0] + ":…";
    return value.length > ATTRIBUTE_MOST ? value.slice(0, ATTRIBUTE_MOST) + "…" : value;
  };
  /** The element as HTML, cut short: written out here, never by cloning it, which would run a custom element's code. */
  const htmlOf = (el) => {
    let out = "";
    const visit = (node, depth) => {
      if (out.length >= HTML_MOST) return;
      if (node.nodeType === 3) {
        const text = node.data.replace(/\s+/g, " ");
        if (text !== " " || out.at(-1) !== " ") out += escaped(text.slice(0, HTML_MOST));
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = tagOf(node);
      const secret = isSecret(node);
      out += "<" + tag;
      for (const { name, value } of [...node.attributes].slice(0, 40)) {
        if (/^on/i.test(name) || name === "nonce" || name === "srcdoc" || name === "integrity") continue;
        if (secret && !SAFE_ON_SECRET.has(name)) continue;
        out += value === "" ? " " + name : ` ${name}="${escaped(shortened(value)).replace(/"/g, "&quot;")}"`;
      }
      out += ">";
      if (secret || UNREAD.has(tag) || tag === "svg" || depth > 40) {
        if (node.firstChild) out += "…";
      } else {
        for (const child of node.shadowRoot?.childNodes ?? []) visit(child, depth + 1);
        for (const child of node.childNodes) visit(child, depth + 1);
      }
      if (!/^(area|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(tag)) out += `</${tag}>`;
    };
    visit(el, 0);
    return out.length > HTML_MOST ? out.slice(0, HTML_MOST) + "…" : out;
  };

  /** The words a person sees in it: no field's value, no hidden part. */
  const textOf = (el, most = TEXT_MOST) => {
    let out = "";
    const visit = (node, depth) => {
      if (out.length >= most || depth > 60) return;
      if (node.nodeType === 3) out += node.data;
      if (node.nodeType !== 1) return;
      const tag = tagOf(node);
      if (UNREAD.has(tag) || tag === "textarea" || tag === "select" || isSecret(node)) return;
      if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return;
      for (const child of node.shadowRoot?.childNodes ?? []) visit(child, depth + 1);
      for (const child of node.childNodes) visit(child, depth + 1);
      out += " ";
    };
    visit(el, 0);
    return out.replace(/\s+/g, " ").trim().slice(0, most);
  };

  const roleOf = (el) => {
    const given = attr(el, "role").trim().split(/\s+/)[0];
    if (given) return given;
    const tag = tagOf(el);
    if (tag === "input") {
      const type = attr(el, "type").toLowerCase() || "text";
      return { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox" }[type] ?? "textbox";
    }
    if (tag === "a") return el.hasAttribute("href") ? "link" : null;
    if (/^h[1-6]$/.test(tag)) return "heading";
    return { button: "button", img: "image", nav: "navigation", main: "main", header: "banner", footer: "contentinfo", aside: "complementary", form: "form", dialog: "dialog", table: "table", tr: "row", td: "cell", th: "columnheader", ul: "list", ol: "list", li: "listitem", select: "combobox", textarea: "textbox", article: "article", section: "region", progress: "progressbar", summary: "button" }[tag] ?? null;
  };
  const nameOf = (el) => {
    const by = attr(el, "aria-labelledby").split(/\s+/).filter(Boolean).slice(0, 8);
    const said = by.map((id) => el.getRootNode().getElementById?.(id)).filter(Boolean).map((one) => textOf(one, 120)).join(" ").trim();
    const labels = el.labels ? [...el.labels].slice(0, 4).map((label) => textOf(label, 120)).join(" ").trim() : "";
    const own = ["button", "a", "summary", "label", "option", "h1", "h2", "h3", "h4", "h5", "h6"].includes(tagOf(el)) || /^(button|link|tab|menuitem|option|heading)$/.test(attr(el, "role")) ? textOf(el, 120) : "";
    const kind = attr(el, "type").toLowerCase();
    const pressed = tagOf(el) === "input" && (kind === "submit" || kind === "button" || kind === "reset") ? attr(el, "value") : "";
    return (said || attr(el, "aria-label") || labels || attr(el, "alt") || own || pressed || (isSecret(el) ? "" : attr(el, "title")) || attr(el, "placeholder")).trim().slice(0, 160) || null;
  };

  /** A selector that finds it from its document, or from its shadow root after `>>>`. */
  const selectorOf = (el) => {
    const parts = [];
    for (let at = el; at; ) {
      const root = at.getRootNode();
      const only = (selector) => {
        try {
          return root.querySelectorAll(selector).length === 1;
        } catch {
          return false;
        }
      };
      const steps = [];
      for (let node = at; node && node.nodeType === 1; node = node.parentElement) {
        const tag = CSS.escape(node.localName);
        const known = [node.id && `#${CSS.escape(node.id)}`, ...["data-testid", "data-test", "name", "aria-label"].map((name) => attr(node, name) && attr(node, name).length < 80 && `${tag}[${name}="${CSS.escape(attr(node, name))}"]`)].filter(Boolean);
        const sole = known.find(only);
        if (sole) {
          steps.unshift(sole);
          break;
        }
        const alike = node.parentNode ? [...node.parentNode.children].filter((one) => one.localName === node.localName) : [node];
        steps.unshift(alike.length > 1 ? `${tag}:nth-of-type(${alike.indexOf(node) + 1})` : tag);
        if (only(steps.join(" > "))) break;
      }
      parts.unshift(steps.join(" > "));
      at = root.host ?? null;
    }
    return parts.join(" >>> ").slice(0, 1000);
  };

  const STYLES = ["display", "position", "color", "background-color", "background-image", "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align", "margin", "padding", "gap", "flex-direction", "align-items", "justify-content", "grid-template-columns", "border", "border-radius", "box-shadow", "opacity", "overflow", "z-index", "cursor", "transform"];
  const PLAIN = /^(none|normal|auto|0px|start|visible|1|static|row|rgba\(0, 0, 0, 0\)|0px none .*)$/;
  const stylesOf = (el) => {
    const style = getComputedStyle(el);
    return STYLES.flatMap((name) => {
      const value = style.getPropertyValue(name);
      return !value || PLAIN.test(value) ? [] : [`${name}: ${shortened(value.replace(/url\((["']?)(data|blob):[^)]*\)/gi, "url($2:…)"))};`];
    }).join("\n");
  };

  const placeOf = (rect) => ({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
  /** What shows of it: cut by the window and by each part of the page that scrolls. */
  const shownOf = (el) => {
    const rect = el.getBoundingClientRect();
    let [left, top, right, bottom] = [Math.max(0, rect.left), Math.max(0, rect.top), Math.min(innerWidth, rect.right), Math.min(innerHeight, rect.bottom)];
    if (getComputedStyle(el).position !== "fixed")
      for (let up = el.parentElement ?? el.getRootNode().host; up && up !== document.body && up !== document.documentElement; up = up.parentElement ?? up.getRootNode().host) {
        const style = getComputedStyle(up);
        const box = up.getBoundingClientRect();
        if (style.overflowX !== "visible") [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
        if (style.overflowY !== "visible") [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
      }
    return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
  };
  /** Where a frame's page lies in the page that holds it, and how much it is scaled there. */
  const frameOf = (frame) => {
    const rect = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    const [sx, sy] = [frame.offsetWidth ? rect.width / frame.offsetWidth : 1, frame.offsetHeight ? rect.height / frame.offsetHeight : 1];
    return { x: rect.left + (frame.clientLeft + parseFloat(style.paddingLeft)) * sx, y: rect.top + (frame.clientTop + parseFloat(style.paddingTop)) * sy, sx, sy };
  };

  /** The places of this page that may show a secret, those of frames it cannot look into, whole. Null: too large to tell. */
  const secretsOf = (through) => {
    const places = [];
    let seen = 0;
    const walk = (root, at) => {
      for (const el of root.querySelectorAll("*")) {
        if (++seen > NODES_MOST) return false;
        const add = () => {
          const { x, y, w, h } = placeOf(el.getBoundingClientRect());
          if (w > 0 && h > 0) places.push({ x: at.x + x * at.sx, y: at.y + y * at.sy, w: w * at.sx, h: h * at.sy });
        };
        const tag = el.localName;
        if (tag === "iframe" || tag === "frame" || tag === "object" || tag === "embed") {
          if (el === through) continue;
          let inside = null;
          try {
            inside = el.contentDocument;
          } catch {}
          if (!inside) add();
          else {
            const frame = frameOf(el);
            if (!walk(inside, { x: at.x + frame.x * at.sx, y: at.y + frame.y * at.sy, sx: at.sx * frame.sx, sy: at.sy * frame.sy })) return false;
          }
          continue;
        }
        if (isSecret(el)) add();
        if (el.shadowRoot && !walk(el.shadowRoot, at)) return false;
      }
      return true;
    };
    return walk(document, { x: 0, y: 0, sx: 1, sy: 1 }) ? places.slice(0, 2000) : null;
  };

  const el = this.nodeType === 1 ? this : (this.parentElement ?? document.documentElement);
  // A node resolves in the world of any frame of its origin: this one is its own only when the document is.
  if (what === "mine") return String(el.ownerDocument === document);
  if (what === "secrets") return JSON.stringify(secretsOf(el));
  if (what === "frame") return JSON.stringify({ ...frameOf(el), selector: selectorOf(el) });
  if (what === "view") return JSON.stringify({ w: innerWidth, h: innerHeight, x: visualViewport.offsetLeft, y: visualViewport.offsetTop, scale: visualViewport.scale });
  const rect = el.getBoundingClientRect();
  return JSON.stringify({ tag: tagOf(el), role: roleOf(el), name: nameOf(el), text: textOf(el), selector: selectorOf(el), html: htmlOf(el), styles: stylesOf(el), width: rect.width, height: rect.height, shown: shownOf(el) });
}
