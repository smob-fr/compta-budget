// Récurrences : liste par compte, fiche, propositions depuis l'historique

import { el, fmtCents, fmtDate, parseCents, centsToInput, today, errMsg, toast } from "../util.js";
import { screen, btn, box, field, input, select, checkbox, erreur } from "../ui.js";
import { listComptesModifiables as listComptes, listCategories, categoriesParId, listRecurrences, getRecurrence, libellesBanque, renommerPassees, TYPES, RETENU } from "../db.js";
import { navigate, currentQuery } from "../router.js";
import { MODES } from "../saisie.js";
import { FREQUENCES, PAS, enregistrerRecurrence, proposer, creerPropositions } from "../recurrences.js";

const signe = (c) => (c > 0 ? "+" : "") + fmtCents(c);
const moisCourt = (iso) => fmtDate(iso, { month: "short", year: "numeric" });

function choixCompte(comptes, compte, chemin) {
  return el("div.toolbar", { style: "margin-bottom:14px" }, el("div.seg", comptes.map((c) => el("button", {
    class: c.id === compte.id ? "on" : null, style: `--c:${TYPES[c.type].couleur}`, onclick: () => navigate(`${chemin}?compte=${c.id}`),
  }, [el("span.dot"), c.nom]))));
}

async function compteCourant() {
  const comptes = await listComptes();
  return { comptes, compte: comptes.find((c) => c.id === currentQuery().get("compte")) || comptes[0] };
}

const ecranErreur = (titre, e) => screen(titre, { back: true, children: [erreur("Chargement impossible : " + errMsg(e))] });

/* ---------- Liste ---------- */

export async function recurrencesScreen() {
  let comptes, compte, recs, cats, banque;
  try {
    ({ comptes, compte } = await compteCourant());
    if (!compte) { navigate("/accueil"); return el("div"); }
    [recs, cats] = await Promise.all([listRecurrences(compte.id), categoriesParId()]);
    banque = await libellesBanque(recs.map((r) => r.id));
  } catch (e) { return ecranErreur("Récurrences", e); }

  const courant = today().slice(0, 7);
  const enCours = (r) => r.actif && (!r.mois_fin || r.mois_fin.slice(0, 7) >= courant);
  const parMois = (sens) => recs.filter((r) => enCours(r) && Math.sign(r.montant_cents) === sens)
    .reduce((s, r) => s + r.montant_cents / PAS[r.frequence], 0);

  const ligne = (r) => el("button.op", { class: enCours(r) ? null : "imp--off", onclick: () => navigate(`/recurrences/${r.id}`) }, [
    el("span.ico", cats[r.categorie_id]?.icone || "•"),
    el("span.op__l", [
      el("span.op__t", r.libelle),
      el("span.op__meta", [
        `Le ${r.jour} · ${FREQUENCES[r.frequence]} · ${r.mode}`,
        r.variable ? el("span.pill.p-prevu", "Variable") : null,
        r.pro ? el("span.pill.p-pro", "Pro") : null,
        !r.actif ? el("span.pill.p-int", "Désactivée") : null,
        r.mois_debut.slice(0, 7) > courant ? el("span.pill.p-passe", `dès ${moisCourt(r.mois_debut)}`) : null,
        r.mois_fin ? el("span.pill.p-prevu", `jusqu'à ${moisCourt(r.mois_fin)}`) : null,
      ]),
      banque[r.id] ? el("span.imp__raw", { title: banque[r.id] }, banque[r.id]) : null,
    ]),
    el("span.amt", { class: r.montant_cents > 0 ? "pos" : null }, (r.variable ? "≈ " : "") + signe(r.montant_cents)),
  ]);
  const bloc = (titre, liste) => (liste.length
    ? [el("div.sechead", el("h2", [titre, el("span.lbl", ` (${liste.length})`)])), el("div.list", liste.map(ligne))]
    : null);

  return screen("Récurrences", {
    back: true,
    sub: "Chaque récurrence active crée ses opérations prévues, ensuite associées au relevé à l'import.",
    actions: [
      btn("Proposer depuis l'historique", { variant: "ghost", onClick: () => navigate(`/recurrences/proposer?compte=${compte.id}`) }),
      " ",
      btn("+ Ajouter", { onClick: () => navigate(`/recurrences/nouveau?compte=${compte.id}`) }),
    ],
    children: [
      choixCompte(comptes, compte, "/recurrences"),
      recs.length
        ? el("p.note", `En moyenne par mois : ${fmtCents(-parMois(-1))} de dépenses et ${fmtCents(parMois(1))} de recettes.`)
        : box(el("p", "Aucune récurrence sur ce compte. Ajoute-les une à une, ou pars de l'historique importé."), "vide"),
      bloc("Dépenses", recs.filter((r) => enCours(r) && r.montant_cents < 0)),
      bloc("Recettes", recs.filter((r) => enCours(r) && r.montant_cents > 0)),
      bloc("Désactivées ou terminées", recs.filter((r) => !enCours(r))),
    ],
  });
}

/* ---------- Fiche ---------- */

export async function recurrenceFormScreen({ id }) {
  const nouveau = id === "nouveau";
  let comptes, compte, categories, avant, banque;
  try {
    [{ comptes, compte }, categories, avant] = await Promise.all([
      compteCourant(), listCategories(), nouveau ? null : getRecurrence(id)]);
    banque = avant ? (await libellesBanque([avant.id]))[avant.id] : null;
  } catch (e) { return ecranErreur("Récurrence", e); }
  if (!compte) { navigate("/accueil"); return el("div"); }

  const r = avant || {
    compte_id: compte.id, libelle: "", montant_cents: -1, variable: false, jour: +today().slice(8), frequence: "mensuelle",
    mois_debut: today(), mois_fin: null, categorie_id: null, mode: "Prélèvement", pro: false, actif: true,
  };
  const f = {
    ...r, sens: r.montant_cents < 0 ? -1 : 1, montant: nouveau ? "" : centsToInput(Math.abs(r.montant_cents)),
    jour: String(r.jour), debut: r.mois_debut.slice(0, 7), fin: r.mois_fin?.slice(0, 7) || "",
  };
  const msg = el("div");
  let renommer = false;

  const sensSeg = el("div.seg", [[-1, "Dépense"], [1, "Recette"]].map(([k, l]) => el("button", {
    type: "button", class: f.sens === k ? "on" : null,
    onclick: (e) => { f.sens = k; [...sensSeg.children].forEach((b) => b.classList.toggle("on", b === e.currentTarget)); },
  }, l)));

  const pro = checkbox("Étiquette Pro", f.pro, (v) => (f.pro = v));
  const groupes = {};
  for (const c of categories) {
    if (c.nom === "Mouvement interne") continue;
    (groupes[c.groupe] ||= el("optgroup", { label: c.groupe }))
      .append(el("option", { value: c.id, selected: c.id === f.categorie_id }, `${c.icone} ${c.nom}`));
  }
  const categorie = el("select.input", { onchange: (e) => {
    f.categorie_id = e.target.value || null;
    const c = categories.find((x) => x.id === f.categorie_id);
    if (c) pro.querySelector("input").checked = f.pro = c.pro_defaut;
  } }, [el("option", { value: "" }, "— Sans catégorie —"), ...Object.values(groupes)]);

  const enregistrer = btn("Enregistrer", {
    onClick: async () => {
      msg.replaceChildren();
      const refus = (t) => msg.replaceChildren(erreur(t));
      const moisOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
      const cents = Math.abs(parseCents(f.montant) || 0), jour = Number(f.jour);
      if (!f.libelle.trim()) return refus("Indique un libellé.");
      if (!cents) return refus("Indique un montant.");
      if (f.mode === RETENU && f.sens > 0) return refus("Le mode « Retenu » est réservé aux dépenses.");
      if (!Number.isInteger(jour) || jour < 1 || jour > 31) return refus("Le jour doit être compris entre 1 et 31.");
      if (!moisOk(f.debut)) return refus("Indique le premier mois (AAAA-MM).");
      if (f.fin && !moisOk(f.fin)) return refus("Dernier mois illisible (AAAA-MM).");
      if (f.fin && f.fin < f.debut) return refus("Le dernier mois précède le premier.");
      enregistrer.disabled = true;
      try {
        await enregistrerRecurrence({
          id: avant?.id, compte_id: f.compte_id, libelle: f.libelle.trim(), montant_cents: f.sens * cents, variable: f.variable,
          jour, frequence: f.frequence, mois_debut: `${f.debut}-01`, mois_fin: f.fin ? `${f.fin}-01` : null,
          categorie_id: f.categorie_id, mode: f.mode, pro: f.pro, actif: f.actif,
        }, avant);
        if (avant && renommer) await renommerPassees(avant.id, f.libelle.trim());
        toast("Récurrence enregistrée");
        navigate(`/recurrences?compte=${f.compte_id}`);
      } catch (e) {
        refus(errMsg(e));
        enregistrer.disabled = false;
      }
    },
  });

  return screen(nouveau ? "Nouvelle récurrence" : r.libelle, {
    back: true,
    children: [
      box([
        el("div", sensSeg),
        el("div.form-grid", [
          field("Libellé", input(f.libelle, (v) => (f.libelle = v), { placeholder: "ex. Loyer" }),
            banque ? `Libre. Sur le relevé : ${banque}` : "Un mot présent sur le relevé aide à reconnaître l'opération à l'import."),
          field("Montant (€)", input(f.montant, (v) => (f.montant = v), { inputmode: "decimal", placeholder: "0,00" })),
          field("Compte", select(f.compte_id, comptes.map((c) => [c.id, c.nom]), (v) => (f.compte_id = v))),
          field("Catégorie", categorie),
          field("Mode", select(f.mode, MODES.map((m) => [m, m]), (v) => (f.mode = v))),
          field("Jour du mois", input(f.jour, (v) => (f.jour = v.trim()), { inputmode: "numeric" }), "Approximatif : ±7 jours à l'import."),
          field("Fréquence", select(f.frequence, Object.entries(FREQUENCES), (v) => (f.frequence = v))),
          field("Premier mois", input(f.debut, (v) => (f.debut = v), { type: "month", placeholder: "AAAA-MM" }),
            "Sert aussi de mois de référence si elle est trimestrielle ou annuelle."),
          field("Dernier mois", input(f.fin, (v) => (f.fin = v), { type: "month", placeholder: "AAAA-MM" }), "Facultatif."),
        ]),
        banque ? checkbox("Donner ce libellé aussi à ses opérations déjà passées", false, (v) => (renommer = v)) : null,
        checkbox("Montant variable (estimation, ±20 % à l'import)", f.variable, (v) => (f.variable = v)),
        pro,
        checkbox("Active", f.actif, (v) => (f.actif = v)),
      ], "stack"),
      !nouveau ? el("p.note", "Une modification s'applique aux opérations prévues à partir d'aujourd'hui ; celles déjà passées ou pointées ne changent pas. Désactiver retire les prévus à venir.") : null,
      msg,
      el("div.actions-bar", enregistrer),
    ],
  });
}

/* ---------- Propositions ---------- */

export async function propositionsScreen() {
  const titre = "Proposer depuis l'historique";
  let comptes, compte, cats, props;
  try {
    ({ comptes, compte } = await compteCourant());
    if (!compte) { navigate("/accueil"); return el("div"); }
    cats = await categoriesParId();
    const interne = Object.values(cats).find((c) => c.nom === "Mouvement interne");
    // Cochées d'office : montant constant, ou variable vue au moins 3 mois de suite
    props = (await proposer(compte.id, interne?.id)).map((p) => ({ ...p, choisi: !p.rec.variable || p.ops.length >= 3 }));
  } catch (e) { return ecranErreur(titre, e); }
  const msg = el("div");

  const valider = btn("", {
    onClick: async () => {
      valider.disabled = true;
      try {
        const choisis = props.filter((p) => p.choisi);
        await creerPropositions(choisis);
        toast(`${choisis.length} récurrence(s) créée(s)`);
        navigate(`/recurrences?compte=${compte.id}`);
      } catch (e) {
        msg.replaceChildren(erreur(errMsg(e)));
        valider.disabled = false;
      }
    },
  });
  const majBouton = () => {
    const n = props.filter((p) => p.choisi).length;
    valider.textContent = `Créer les récurrences (${n})`;
    valider.disabled = !n;
  };
  majBouton();

  const vues = (p) => p.ops.slice(0, 4)
    .map((o) => `${fmtDate(o.date_achat || o.date, { day: "2-digit", month: "2-digit" })} (${fmtCents(o.montant_cents)})`).join(", ") + (p.ops.length > 4 ? "…" : "");
  const ligne = (p) => el("label.op", [
    el("input", { type: "checkbox", checked: p.choisi, onchange: (e) => { p.choisi = e.target.checked; majBouton(); } }),
    el("span.op__l", [
      el("input.input.input--sm.imp__lib", {
        value: p.rec.libelle, title: "Libellé à personnaliser", oninput: (e) => (p.rec.libelle = e.target.value.trim() || p.ops[0].libelle),
      }),
      p.ops[0].libelle_banque ? el("span.imp__raw", { title: p.ops[0].libelle_banque }, p.ops[0].libelle_banque) : null,
      el("span.op__meta", [
        `${cats[p.rec.categorie_id]?.icone || "•"} Le ${p.rec.jour} · ${p.rec.mode} · ${cats[p.rec.categorie_id]?.nom || "Sans catégorie"}`,
        p.rec.variable ? el("span.pill.p-prevu", "Variable") : null,
        p.rec.pro ? el("span.pill.p-pro", "Pro") : null,
      ]),
      el("span.op__meta", `Vue ${p.ops.length} fois : ${vues(p)}`),
    ]),
    el("span.amt", { class: p.rec.montant_cents > 0 ? "pos" : null }, (p.rec.variable ? "≈ " : "") + signe(p.rec.montant_cents)),
  ]);

  return screen(titre, {
    back: true,
    sub: "Opérations pointées qui reviennent d'un mois sur l'autre. Rien n'est créé sans ta validation.",
    children: [
      choixCompte(comptes, compte, "/recurrences/proposer"),
      props.length ? [
        el("div.list", props.map(ligne)),
        el("p.note", "Le libellé est libre ; il sera aussi donné aux opérations listées. Montant, jour et fréquence se modifient ensuite dans la fiche."),
        msg,
        el("div.valbar", [el("span.lbl", "Coche celles à créer"), valider]),
      ] : box(el("p", "Aucune nouvelle opération régulière repérée. Il faut au moins deux mois consécutifs d'opérations pointées."), "vide"),
    ],
  });
}
