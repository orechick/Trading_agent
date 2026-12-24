/**
 * Runs inside a site's page (Playwright serialises it), so it must not use anything from outside its own body.
 * It only looks at the page: it never presses, submits or changes anything on the site.
 */
export function dom({ op, path, label }) {
  const LETTERS = /[^\p{L}]+/gu;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };

  // One CSS path per shadow root on the way down, so that components with open shadow roots work too.
  const pathOf = (el) => {
    const hops = [];
    for (let node = el; node; ) {
      const root = node.getRootNode();
      const parts = [];
      for (let n = node; n && n.nodeType === 1; n = n.parentElement) {
        if (n.id && !/\d{3,}|[:]/.test(n.id) && root.querySelectorAll(`#${CSS.escape(n.id)}`).length === 1) {
          parts.unshift(`#${CSS.escape(n.id)}`);
          break;
        }
        const same = n.parentNode ? [...n.parentNode.children].filter((c) => c.localName === n.localName) : [n];
        parts.unshift(`${CSS.escape(n.localName)}:nth-of-type(${same.indexOf(n) + 1})`);
      }
      hops.unshift(parts.join(" > "));
      node = root.host ?? null;
    }
    return hops;
  };
  const find = (hops) => {
    let root = document;
    let el = null;
    for (const hop of hops) {
      if (!root) return null;
      el = root.querySelector(hop);
      if (!el) return null;
      root = el.shadowRoot;
    }
    return el;
  };
  const textOf = (el) => (el.innerText ?? el.textContent ?? "").trim();
  // The words around the number (its row or card). If they change, the page changed and the number is not trusted.
  const labelOf = (el) => {
    for (let n = el; n; n = n.parentElement ?? n.getRootNode().host ?? null) {
      const words = textOf(n).replace(LETTERS, " ").trim();
      if (words.length >= 3) return words.slice(0, 160);
    }
    return "";
  };

  if (op === "find") return find(path);
  if (op === "read") {
    const el = find(path);
    if (!el || !visible(el)) return { state: "missing" };
    return labelOf(el) === label ? { state: "ok", text: textOf(el) } : { state: "changed" };
  }
  if (op === "cancel") {
    window.__hubCancel?.();
    return null;
  }
  if (op === "login") {
    const inputs = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.localName === "input") inputs.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    return inputs
      .filter((el) => ["text", "email", "tel", "number", "password"].includes(el.type) && visible(el))
      .filter((el) => el.autocomplete !== "one-time-code" && !/otp|one.?time|captcha|sms/i.test(`${el.name} ${el.id} ${el.placeholder}`))
      .map((el) => ({ path: pathOf(el), secret: el.type === "password", filled: el.value !== "", value: el.value }));
  }
  if (op === "pick") {
    window.__hubCancel?.();
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #0f766e;border-radius:6px;background:rgba(15,118,110,.12)";
      document.documentElement.append(box);
      const target = (e) => e.composedPath().find((n) => n.nodeType === 1);
      const move = (e) => {
        const r = target(e)?.getBoundingClientRect();
        if (r) Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      };
      const block = (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const BLOCKED = ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick"];
      const end = (result) => {
        box.remove();
        window.removeEventListener("mousemove", move, true);
        window.removeEventListener("click", click, true);
        window.removeEventListener("keydown", key, true);
        for (const t of BLOCKED) window.removeEventListener(t, block, true);
        delete window.__hubCancel;
        resolve(result);
      };
      const click = (e) => {
        block(e);
        const el = target(e);
        end({ path: pathOf(el), label: labelOf(el), text: textOf(el).slice(0, 200) });
      };
      const key = (e) => {
        if (e.key === "Escape") {
          block(e);
          end(null);
        }
      };
      window.__hubCancel = () => end(null);
      window.addEventListener("mousemove", move, true);
      window.addEventListener("click", click, true);
      window.addEventListener("keydown", key, true);
      for (const t of BLOCKED) window.addEventListener(t, block, true);
    });
  }
  return null;
}
