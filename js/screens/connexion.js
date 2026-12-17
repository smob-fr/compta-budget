// Écran de connexion (e-mail + mot de passe ; comptes créés dans Supabase)

import { el, errMsg } from "../util.js";
import { btn, field, input, erreur } from "../ui.js";
import { connexion } from "../supa.js";

export function connexionScreen() {
  const f = { email: "", mdp: "" };
  const msg = el("div");
  const valider = btn("Se connecter", { type: "submit" });
  const form = el("form.login", {
    onsubmit: async (e) => {
      e.preventDefault();
      msg.replaceChildren();
      valider.disabled = true;
      try {
        await connexion(f.email.trim(), f.mdp);
      } catch (err) {
        msg.replaceChildren(erreur(/invalid/i.test(errMsg(err)) ? "E-mail ou mot de passe incorrect." : errMsg(err)));
        valider.disabled = false;
      }
    },
  }, [
    el("div.login__logo", "€"),
    el("h1", "Compta-Budget"),
    el("p.sub", "Connecte-toi pour retrouver tes comptes."),
    field("E-mail", input("", (v) => (f.email = v), { type: "email", autocomplete: "email", required: true })),
    field("Mot de passe", input("", (v) => (f.mdp = v), { type: "password", autocomplete: "current-password", required: true })),
    msg,
    valider,
  ]);
  return el("div.login-wrap", form);
}
