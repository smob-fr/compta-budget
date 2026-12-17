// Compta-Budget — briques d'interface réutilisables

import { el } from "./util.js";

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

export function erreur(msg) {
  return el("div.banner.banner--warn", msg);
}
