// Choisir un nouveau mot de passe : après le lien « mot de passe oublié », ou depuis les Paramètres

import { el, errMsg } from "../util.js";
import { screen, btn, field, input, erreur } from "../ui.js";
import { changerMotDePasse } from "../supa.js";

export const MIN = 10;

/** Formulaire ; `apres` est appelé une fois le mot de passe changé. */
export function formMotDePasse(apres) {
  const f = { a: "", b: "" };
  const msg = el("div");
  const valider = btn("Enregistrer le mot de passe", { type: "submit" });
  return el("form.stack", {
    onsubmit: async (e) => {
      e.preventDefault();
      msg.replaceChildren();
      if (f.a.length < MIN) return msg.replaceChildren(erreur(`Au moins ${MIN} caractères.`));
      if (f.a !== f.b) return msg.replaceChildren(erreur("Les deux saisies ne sont pas identiques."));
      valider.disabled = true;
      try {
        await changerMotDePasse(f.a);
        apres();
      } catch (err) {
        const m = errMsg(err);
        msg.replaceChildren(erreur(/aal2|AAL2|assurance/i.test(m) ? "Saisis d'abord ton code de double authentification (recharge la page)." : /same|different/i.test(m) ? "Choisis un mot de passe différent de l'ancien." : m));
        valider.disabled = false;
      }
    },
  }, [
    field("Nouveau mot de passe", input("", (v) => (f.a = v), { type: "password", autocomplete: "new-password", required: true }), `Au moins ${MIN} caractères.`),
    field("Encore une fois", input("", (v) => (f.b = v), { type: "password", autocomplete: "new-password", required: true })),
    msg,
    valider,
  ]);
}

/** Écran plein, à l'arrivée par le lien de l'e-mail. */
export function nouveauMotDePasseScreen(apres) {
  return el("div.login-wrap", el("div.login", [
    el("div.login__logo", "€"),
    el("h1", "Nouveau mot de passe"),
    el("p.sub", "Choisis ton nouveau mot de passe pour Compta-Budget."),
    formMotDePasse(apres),
  ]));
}

/** Depuis les Paramètres. */
export function motDePasseScreen() {
  const zone = el("div.box");
  zone.append(formMotDePasse(() => zone.replaceChildren(el("p", "✓ Mot de passe changé. Utilise-le à ta prochaine connexion."))));
  return screen("Changer le mot de passe", { back: true, children: [zone] });
}
