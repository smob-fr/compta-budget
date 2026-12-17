// Connexion, deuxième étape : code à 6 chiffres de l'appli d'authentification

import { el, errMsg } from "../util.js";
import { btn, field, input, erreur } from "../ui.js";
import { facteurs, verifierCode, deconnexion } from "../supa.js";

export function codeScreen() {
  const f = { code: "" };
  const msg = el("div");
  const valider = btn("Valider", { type: "submit" });
  const form = el("form.login", {
    onsubmit: async (e) => {
      e.preventDefault();
      msg.replaceChildren();
      valider.disabled = true;
      try {
        const [facteur] = (await facteurs()).verifies;
        await verifierCode(facteur.id, f.code);
        location.reload();
      } catch (err) {
        msg.replaceChildren(erreur(/invalid|code/i.test(errMsg(err)) ? "Code incorrect ou expiré : saisis le code affiché en ce moment." : errMsg(err)));
        valider.disabled = false;
      }
    },
  }, [
    el("div.login__logo", "€"),
    el("h1", "Code de sécurité"),
    el("p.sub", "Saisis le code à 6 chiffres affiché par ton appli d'authentification."),
    field("Code", input("", (v) => (f.code = v), { inputmode: "numeric", autocomplete: "one-time-code", required: true, placeholder: "123 456" })),
    msg,
    valider,
    el("button.btn.btn--ghost", { type: "button", onclick: () => deconnexion() }, "Se déconnecter"),
  ]);
  return el("div.login-wrap", form);
}
