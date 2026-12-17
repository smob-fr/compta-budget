// Paramètres › Comptes : liste et fiche d'un compte (solde de départ, import, membres)

import { el, fmtCents, fmtDate, parseCents, centsToInput, errMsg, toast } from "../util.js";
import { screen, btn, box, field, input, select, checkbox, erreur } from "../ui.js";
import { listComptes, getCompte, saveCompte, deleteCompte, membresCompte, ajouterMembre, TYPES } from "../db.js";
import { navigate } from "../router.js";

export async function comptesScreen() {
  const comptes = await listComptes();
  return screen("Comptes", {
    back: true,
    actions: [btn("+ Ajouter", { variant: "ghost", onClick: () => navigate("/comptes/nouveau") })],
    children: [el("div.list", comptes.map((c) => el("button.row", { onclick: () => navigate(`/comptes/${c.id}`) }, [
      el("span.dot", { style: `--c:${TYPES[c.type].couleur}` }),
      el("span.row__main", [el("b", c.nom), el("small", `${c.banque} · départ ${fmtCents(c.solde_depart_cents)} le ${fmtDate(c.date_depart)}`)]),
      el("span.go", "›"),
    ])))],
  });
}

export async function compteFormScreen({ id }) {
  const nouveau = id === "nouveau";
  const c = nouveau
    ? { nom: "", type: "commun", banque: "SG", numero_fin: "", debit_differe: false, solde_depart_cents: 0, date_depart: new Date().toISOString().slice(0, 10), motifs_virement: [] }
    : await getCompte(id);
  const f = { ...c, solde: centsToInput(c.solde_depart_cents), motifs: (c.motifs_virement || []).join("\n") };
  const msg = el("div");

  const enregistrer = btn("Enregistrer", {
    onClick: async () => {
      msg.replaceChildren();
      const cents = parseCents(f.solde);
      if (cents == null) return msg.replaceChildren(erreur("Solde de départ illisible."));
      if (!f.nom.trim()) return msg.replaceChildren(erreur("Le nom est obligatoire."));
      enregistrer.disabled = true;
      try {
        await saveCompte({
          id: nouveau ? undefined : c.id, nom: f.nom.trim(), type: f.type, banque: f.banque.trim(),
          numero_fin: f.numero_fin?.trim() || null, debit_differe: f.debit_differe,
          solde_depart_cents: cents, date_depart: f.date_depart,
          motifs_virement: f.motifs.split("\n").map((s) => s.trim()).filter(Boolean),
        });
        toast("Compte enregistré");
        navigate("/comptes");
      } catch (e) {
        msg.replaceChildren(erreur(errMsg(e)));
        enregistrer.disabled = false;
      }
    },
  });

  const form = box([
    el("div.form-grid", [
      field("Nom", input(f.nom, (v) => (f.nom = v))),
      field("Type", select(f.type, Object.entries(TYPES).map(([k, t]) => [k, t.label]), (v) => (f.type = v))),
      field("Banque", input(f.banque, (v) => (f.banque = v))),
      field("4 derniers chiffres du n° de compte", input(f.numero_fin, (v) => (f.numero_fin = v.replace(/\D/g, "").slice(-4)), { inputmode: "numeric", placeholder: "ex. 3272" }),
        "Reconnaît le compte à l'import, et les virements vers lui. Le numéro complet n'est jamais enregistré."),
      field("Solde de départ (€)", input(f.solde, (v) => (f.solde = v), { inputmode: "decimal" }),
        "Solde affiché par la banque au soir de la date de départ."),
      field("Date de départ", input(f.date_depart, (v) => (f.date_depart = v), { type: "date" })),
    ]),
    checkbox("Carte à débit différé (achats CB débités le mois suivant)", f.debit_differe, (v) => (f.debit_differe = v)),
    field("Reconnaître ce compte dans les virements", el("textarea.input", {
      rows: 3, value: f.motifs, placeholder: "Un texte par ligne, ex. SARL EXEMPLE", oninput: (e) => (f.motifs = e.target.value),
    }), "Un virement dont le libellé contient l'un de ces textes est un virement interne vers ou depuis ce compte."),
  ], "stack");

  const children = [form, msg, el("div.actions-bar", [
    !nouveau ? btn("Supprimer", {
      variant: "danger",
      onClick: async () => {
        if (!confirm(`Supprimer le compte « ${c.nom} » et toutes ses opérations ?`)) return;
        try { await deleteCompte(c.id); toast("Compte supprimé"); navigate("/comptes"); }
        catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
      },
    }) : null,
    enregistrer,
  ])];
  if (!nouveau) children.push(await membresBloc(c));

  return screen(nouveau ? "Nouveau compte" : c.nom, { back: true, children });
}

async function membresBloc(c) {
  const liste = el("div.list");
  const msg = el("div");
  const charger = async () => {
    const membres = await membresCompte(c.id);
    liste.replaceChildren(...membres.map((m) => el("div.row", [el("span.row__main", m.email)])));
  };
  await charger();
  let email = "";
  const champ = input("", (v) => (email = v), { type: "email", placeholder: "e-mail d'un utilisateur existant" });
  return box([
    el("h2", "Accès"),
    el("p.sub", "Personnes qui voient et modifient ce compte."),
    liste,
    el("div.inline", [champ, btn("Donner accès", {
      variant: "ghost",
      onClick: async () => {
        msg.replaceChildren();
        try { await ajouterMembre(c.id, email.trim()); champ.value = ""; await charger(); toast("Accès ajouté"); }
        catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
      },
    })]),
    msg,
  ], "stack");
}
