# Compta-Budget

Application web installable (PWA) pour suivre trois comptes bancaires (Commun, Perso,
Pro) : solde prévisionnel de fin de mois, import des relevés OFX de la SG,
rapprochement bancaire et provision URSSAF.

- **Données** : base Supabase (PostgreSQL, région UE), synchronisée entre PC et téléphone.
  Chaque utilisateur ne voit que les comptes auxquels il a accès.
- **Hébergement** : GitHub Pages sert uniquement le code de l'application.
- Cahier des charges : `docs/cahier-des-charges.md` · maquette validée : `docs/maquette.html`.

## État

Étapes 1 à 4 et 6 du plan (cahier des charges §14), plus la sauvegarde et la double authentification :

- socle : schéma avec sécurité par compte (`supabase/schema.sql`), connexion, comptes
  avec solde de départ et partage d'accès, accueil ;
- vue du mois et saisie / modification des opérations, virements internes ;
- import des relevés OFX SG : lecture sur l'appareil, libellés masqués (numéros de
  compte, IBAN, références), empreinte anti-doublon, association aux opérations
  existantes, doutes, règles de catégorisation, rapprochement automatique ;
- import de l'export CSV d'un compte SG, reconnu à ses en-têtes, sans doublon avec l'OFX ;
- import de l'export CSV d'une carte SG à débit différé : achats déduits du
  prévisionnel (« CB à débiter »), pointés ensuite par le relevé OFX du
  compte, sans doublon ;
- achats par carte affichés et comptés au jour de l'achat, avec la date du débit ; la date de
  la banque reste en base pour le solde actuel et le rapprochement ;
- compte Pro : provision URSSAF par trimestre sur les encaissements clients, prévisionnel avant
  et après URSSAF, rattachement des prélèvements (trimestre précédent, ou « T3 2026 » écrit dans
  la note), taux paramétrable avec date d'effet ;
- virements nommés d'après l'émetteur ou le bénéficiaire lu sur le relevé, et renommage groupé
  des anciens libellés bruts (Paramètres) ;
- récurrences (fixes ou variables ; mensuelles, trimestrielles ou annuelles), génération
  des prévus du mois en cours et des mois à venir, association à l'import, propositions
  depuis l'historique ;
- argent retenu (mode « Retenu ») : provisions cumulées d'un mois à l'autre, déduites du
  solde prévisionnel mais pas du solde actuel, jamais associées à l'import. Pour utiliser
  l'argent : « Solder » dans la tuile Retenu de la vue du mois, ou supprimer / réduire les
  lignes à la main ;
- sauvegarde (Paramètres) : export complet en JSON (toutes les tables visibles) et export des
  opérations en CSV pour Excel ; rappel dans « À faire » si la dernière date de plus d'un mois.
  Pas de restauration automatique : le JSON garde chaque table telle quelle, pour la recharger
  dans Supabase en cas de besoin ;
- double authentification (Paramètres) : code TOTP à 6 chiffres (Google Authenticator, etc.),
  demandé à chaque nouvelle connexion une fois activé ; `supabase/mfa.sql` la fait exiger par
  la base elle-même (à exécuter après l'avoir activée) ;
- accès par compte en « Lecture seule » ou « Modification » (fiche du compte › Accès), retrait
  d'un accès, suppression d'un compte avec confirmation forte ; en lecture seule, l'appli
  n'affiche ni saisie, ni import, ni modification, et n'écrit rien automatiquement ;
- mot de passe oublié (lien par e-mail, ramène à l'adresse d'où il a été demandé) et changement
  du mot de passe dans Paramètres ;
- tableau de bord : jauge « déjà passé / à venir » des dépenses du mois (Commun, Perso),
  « Où part l'argent » (6 plus grosses catégories du mois précédent), et dans « À faire » :
  écart au dernier rapprochement, montants variables à confirmer, URSSAF attendue, sauvegarde ;
- analyse (onglet Analyse) : par périmètre (Commun + Perso, ou un compte) et par mois, dépenses
  nettes par catégorie (remboursements déduits ; hors virements internes, épargne, retenu,
  URSSAF et recettes), part en %, détail au survol ou au clic, évolution sur 12 mois avec la
  moyenne des mois précédents ; pour le compte Pro, marge de l'activité de l'année par
  trimestre (CA encaissé − URSSAF payée ou provisionnée − frais pro = marge nette) ;
- seuils de couleur par compte (fiche du compte : « Rouge en dessous de », « Vert au-dessus
  de ») : le solde prévisionnel de fin de mois (après URSSAF pour le Pro) est rouge, orange ou
  vert, avec une pastille qui le dit en toutes lettres ; neutre sans seuil ;
- lignes saisies à la main et jamais confirmées par la banque (ni importées, ni pointées, hors
  retenu et prévus de récurrence) : fond jaune et mention « saisie » dans la vue du mois, filtre
  « Saisies à la main » avec leur total, pour retirer celles que le relevé n'a pas rapprochées ;
- listes et soldes lus par pages de 1 000 lignes : pas de limite au nombre d'opérations.

## Mise en place de Supabase (une seule fois)

1. Créer un compte sur [supabase.com](https://supabase.com), puis **New project** :
   nom `compta-budget`, région **Europe (Paris ou Frankfurt)**, mot de passe de base à
   conserver précieusement.
2. **SQL Editor → New query** : coller tout le contenu de `supabase/schema.sql`, puis
   **Run**. Le script est rejouable sans risque.
3. **Authentication → Sign In / Providers → Email** :
   - désactiver **Allow new users to sign up** (personne d'autre ne doit pouvoir créer
     de compte) ;
   - désactiver **Confirm email** (inutile, les comptes sont créés à la main).
4. **Authentication → Users → Add user → Create new user** : créer ton utilisateur
   (e-mail + mot de passe), et plus tard ceux des autres membres de la famille.
5. **Project Settings → API** : copier **Project URL** et la clé **anon public** dans
   `js/config.js`. Ne jamais y mettre la clé `service_role`.
6. Ouvrir l'appli, se connecter, créer les comptes avec le **solde affiché par la
   banque** à une date donnée.
7. Pour donner accès au compte Commun à un autre utilisateur : fiche du compte → **Accès** → son
   e-mail.

## Développement

```bash
python -m http.server 8000
```

puis ouvrir http://localhost:8000

À chaque mise en ligne : incrémenter `VERSION` dans `sw.js` et `COMPTA_BUILD` dans
`js/app.js`.

## Architecture

Site statique, sans étape de build. Modules ES natifs sous `js/` :

- `config.js` — URL et clé publique du projet Supabase
- `supa.js` — client Supabase, connexion, double authentification
- `sauvegarde.js` — exports JSON et CSV
- `db.js` — accès aux données (comptes, soldes)
- `recurrences.js` — génération des prévus, report des modifications, propositions
- `urssaf.js` — calcul des provisions (à la volée, rien n'est enregistré) ;
- `ofx.js`, `csv.js`, `importer.js` — lecture des relevés et des exports de carte, classement et enregistrement d'un import
- `router.js` — routeur `#/`
- `ui.js`, `util.js` — briques d'interface, formatage (montants en centimes)
- `screens/` — un module par écran
