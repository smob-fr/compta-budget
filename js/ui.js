// Compta-Budget — briques d'interface réutilisables

import { el, fmtCents } from "./util.js";
import { niveauSeuil } from "./db.js";

export function screen(titre, { sub = null, actions = [], children = [], back = false } = {}) {
  return el("div.screen", [
    back ? el("button.back-link", { type: "button", onclick: () => history.back() }, "‹ Retour") : null,
    el("div.pagehead", [
      el("div", [el("h1", titre), sub ? el("div.sub", sub) : null]),
      actions.length ? el("div.pagehead__actions", actions) : null,
    ]),
    el("div.screen__body", children),
  ]);
}

export function btn(label, { onClick, variant = "primary", type = "button", disabled = false } = {}) {
  return el("button.btn", { type, class: `btn--${variant}`, onclick: onClick, disabled }, label);
}

export function field(label, input, aide = null) {
  return el("label.field", [el("span.field__label", label), input, aide ? el("span.field__aide", aide) : null]);
}

export function input(value, onInput, opts = {}) {
  return el("input.input", {
    type: opts.type || "text",
    value: value ?? "",
    placeholder: opts.placeholder || "",
    inputmode: opts.inputmode || null,
    autocomplete: opts.autocomplete || null,
    required: opts.required || null,
    oninput: (e) => onInput(e.target.value),
  });
}

export function select(value, options, onChange) {
  return el("select.input", { onchange: (e) => onChange(e.target.value) },
    options.map(([v, l]) => el("option", { value: v, selected: v === value }, l)));
}

export function checkbox(label, checked, onChange) {
  return el("label.check", [
    el("input", { type: "checkbox", checked, onchange: (e) => onChange(e.target.checked) }),
    el("span", label),
  ]);
}

export function box(children, cls = "") {
  return el("div.box", { class: cls || null }, children);
}

/**
 * Solde prévisionnel coloré selon les seuils du compte : classe du chiffre et pastille
 * qui dit en toutes lettres où il se situe (la couleur n'est jamais la seule information).
 */
export function seuilSolde(compte, cents) {
  const n = niveauSeuil(compte, cents);
  if (!n) return { cls: cents < 0 ? "neg" : null, pastille: null };
  const r = compte.seuil_rouge_cents, v = compte.seuil_vert_cents;
  const texte = {
    rouge: `Sous ${fmtCents(r)}`,
    orange: `Entre ${fmtCents(r)} et ${fmtCents(v)}`,
    vert: `${fmtCents(v)} ou plus`,
  }[n];
  const nom = { rouge: "Rouge", orange: "Orange", vert: "Vert" }[n];
  return { cls: `seuil-${n}`, pastille: el("span.seuil", { class: `seuil--${n}`, title: `${nom} : ${texte} (seuils du compte)` }, [el("i", { "aria-hidden": "true" }), texte]) };
}

export function erreur(msg) {
  return el("div.banner.banner--warn", msg);
}
