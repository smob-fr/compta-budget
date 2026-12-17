// Compta-Budget — petits utilitaires partagés

/* ---- Création d'éléments DOM ----
   el("div.card#x", { onclick: fn }, ["texte", el("span", "…")]) */
export function el(spec, props, children) {
  const [tag, ...rest] = String(spec).split(/(?=[.#])/);
  const node = document.createElement(tag || "div");
  for (const token of rest) {
    if (token[0] === "#") node.id = token.slice(1);
    else if (token[0] === ".") node.classList.add(token.slice(1));
  }
  if (props && (Array.isArray(props) || props instanceof Node || typeof props !== "object")) {
    children = props;
    props = null;
  }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className += " " + v;
      else if (k === "dataset") Object.assign(node.dataset, v);
      else if (k === "style" && typeof v === "string") node.setAttribute("style", v);
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k in node) {
        try { node[k] = v; } catch { node.setAttribute(k, v); }
      } else {
        node.setAttribute(k, v);
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  if (children == null || children === false) return;
  if (Array.isArray(children)) children.forEach((c) => appendChildren(node, c));
  else if (children instanceof Node) node.appendChild(children);
  else node.appendChild(document.createTextNode(String(children)));
}

/* ---- Montants : toujours en centimes (entiers) ---- */
const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

export function fmtCents(c) {
  return eur.format((Number(c) || 0) / 100);
}

/** "1 234,56" / "-12.5" / "12" → centimes (entier), ou null si illisible. */
export function parseCents(txt) {
  const s = String(txt ?? "").replace(/[\s €]/g, "").replace(",", ".");
  if (!/^[-+]?\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

/** Centimes → texte éditable "1234,56". */
export function centsToInput(c) {
  return ((Number(c) || 0) / 100).toFixed(2).replace(".", ",");
}

/* ---- Dates (chaînes ISO AAAA-MM-JJ, sans fuseau) ---- */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function finDeMois(iso) {
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(y, m, 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Décale un mois « AAAA-MM » de n mois. */
export function decalerMois(mois, n) {
  const [y, m] = mois.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function fmtDate(iso, opts = { day: "2-digit", month: "2-digit", year: "numeric" }) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", opts);
}

export function moisLabel(iso) {
  const s = fmtDate(iso, { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* ---- Message discret ---- */
let toastTimer;
export function toast(msg) {
  let t = document.getElementById("toast");
  if (!t) document.body.append((t = el("div.toast#toast")));
  t.textContent = msg;
  t.classList.add("toast--on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("toast--on"), 2600);
}

/** Message d'erreur lisible à partir d'une erreur Supabase ou JS. */
export function errMsg(e) {
  return e?.message || e?.error_description || String(e);
}
