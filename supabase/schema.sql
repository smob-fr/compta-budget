-- Compta-Budget — schéma de la base (Supabase / PostgreSQL)
--
-- À exécuter une fois dans Supabase : SQL Editor → New query → coller → Run.
-- Le script est rejouable (il ne recrée pas ce qui existe déjà).
--
-- Principes :
--   - montants en centimes (bigint), jamais en flottants ;
--   - chaque compte a des membres ; un utilisateur ne voit que les comptes dont il est
--     membre (sécurité au niveau des lignes, RLS) ;
--   - catégories, règles et taux URSSAF sont communs à tous les utilisateurs connectés
--     (les inscriptions publiques doivent être désactivées dans Supabase, voir README).

-- ---------- Comptes et membres ----------

create table if not exists comptes (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  type text not null check (type in ('commun', 'perso', 'pro')),
  banque text not null default 'SG',
  -- 4 derniers chiffres du numéro de compte seulement (jamais le RIB complet),
  -- pour reconnaître le compte à l'import
  numero_fin text,
  debit_differe boolean not null default false,
  -- solde de départ : toujours celui de la banque à cette date
  solde_depart_cents bigint not null default 0,
  date_depart date not null default current_date,
  -- textes qui identifient ce compte dans les libellés de virement d'un autre compte
  -- (ex. « SARL EXEMPLE », « M OU MME DUPONT ») → virement interne
  motifs_virement text[] not null default '{}',
  ordre int not null default 0,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

-- Seuils de couleur du solde prévisionnel de fin de mois (facultatifs) :
-- rouge en dessous de seuil_rouge, vert à partir de seuil_vert, orange entre les deux.
alter table comptes add column if not exists seuil_rouge_cents bigint;
alter table comptes add column if not exists seuil_vert_cents bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'comptes'::regclass and contype = 'c'
                 and pg_get_constraintdef(oid) like '%seuil_rouge_cents%seuil_vert_cents%') then
    alter table comptes add constraint comptes_seuils_ordre
      check (seuil_rouge_cents is null or seuil_vert_cents is null or seuil_rouge_cents <= seuil_vert_cents);
  end if;
end $$;

create table if not exists compte_membres (
  compte_id uuid not null references comptes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (compte_id, user_id)
);

-- Vrai si l'utilisateur connecté est membre du compte.
-- security definer : évite que la politique de compte_membres se rappelle elle-même.
create or replace function est_membre(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from compte_membres where compte_id = c and user_id = auth.uid());
$$;

-- Le créateur d'un compte en devient membre automatiquement.
create or replace function ajouter_createur() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into compte_membres (compte_id, user_id) values (new.id, new.created_by)
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists comptes_createur on comptes;
create trigger comptes_createur after insert on comptes
  for each row execute function ajouter_createur();

-- Donner accès à un compte à un autre utilisateur (déjà créé dans Supabase), par e-mail.
create or replace function ajouter_membre(c uuid, email_membre text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not est_membre(c) then raise exception 'Accès refusé'; end if;
  select id into u from auth.users where lower(email) = lower(email_membre);
  if u is null then raise exception 'Aucun utilisateur avec cet e-mail'; end if;
  insert into compte_membres (compte_id, user_id) values (c, u) on conflict do nothing;
end $$;

-- Membres d'un compte avec leur e-mail (auth.users n'est pas lisible directement).
create or replace function membres_compte(c uuid) returns table (user_id uuid, email text)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text from compte_membres m join auth.users u on u.id = m.user_id
  where m.compte_id = c and est_membre(c);
$$;

-- ---------- Catégories et règles ----------

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  nom text not null unique,
  groupe text not null,
  icone text not null default '•',
  -- étiquette Pro cochée par défaut pour les opérations de cette catégorie
  pro_defaut boolean not null default false,
  -- exclue des analyses de dépenses (virements internes, épargne…)
  hors_analyse boolean not null default false,
  archivee boolean not null default false,
  ordre int not null default 0
);

-- « Si le libellé bancaire contient motif → catégorie, étiquette Pro »
create table if not exists regles (
  id uuid primary key default gen_random_uuid(),
  motif text not null,
  categorie_id uuid not null references categories (id) on delete cascade,
  pro boolean not null default false,
  priorite int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- Récurrences ----------

create table if not exists recurrences (
  id uuid primary key default gen_random_uuid(),
  compte_id uuid not null references comptes (id) on delete cascade,
  libelle text not null,
  montant_cents bigint not null,
  variable boolean not null default false,
  jour int not null default 1 check (jour between 1 and 31),
  frequence text not null default 'mensuelle' check (frequence in ('mensuelle', 'trimestrielle', 'annuelle')),
  mois_debut date not null default date_trunc('month', current_date),
  mois_fin date,
  categorie_id uuid references categories (id) on delete set null,
  mode text not null default 'Prélèvement',
  pro boolean not null default false,
  actif boolean not null default true
);

-- ---------- Opérations ----------

create table if not exists operations (
  id uuid primary key default gen_random_uuid(),
  compte_id uuid not null references comptes (id) on delete cascade,
  date date not null,                 -- date bancaire (débit / crédit)
  date_achat date,                    -- date d'achat CB (débit différé)
  libelle text not null,
  libelle_banque text,                -- MEMO du relevé, numéros de compte et IBAN masqués avant envoi
  montant_cents bigint not null,      -- signé : négatif = débit
  mode text not null default 'CB',
  categorie_id uuid references categories (id) on delete set null,
  statut text not null default 'passe' check (statut in ('prevu', 'passe', 'pointe')),
  pro boolean not null default false,
  recurrence_id uuid references recurrences (id) on delete set null,
  virement_id uuid,                   -- identique sur les deux jambes d'un virement interne
  cle_import text,                    -- empreinte SHA-256 de date|montant|memo#rang, calculée sur l'appareil
  note text,
  created_by uuid default auth.uid() references auth.users (id),
  updated_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists operations_cle_import on operations (compte_id, cle_import) where cle_import is not null;
create index if not exists operations_compte_date on operations (compte_id, date);

create or replace function maj_operation() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  new.updated_by = auth.uid();
  return new;
end $$;

drop trigger if exists operations_maj on operations;
create trigger operations_maj before update on operations
  for each row execute function maj_operation();

-- ---------- Rapprochements, imports, URSSAF ----------

create table if not exists rapprochements (
  id uuid primary key default gen_random_uuid(),
  compte_id uuid not null references comptes (id) on delete cascade,
  date date not null,
  solde_banque_cents bigint not null,
  ecart_cents bigint not null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table if not exists imports (
  id uuid primary key default gen_random_uuid(),
  compte_id uuid not null references comptes (id) on delete cascade,
  fichier text,
  date_debut date,
  date_fin date,
  nb_lignes int not null default 0,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table if not exists urssaf_taux (
  date_effet date primary key,
  taux numeric(5, 4) not null check (taux > 0 and taux < 1)
);

-- ---------- Sécurité (RLS) ----------

alter table comptes enable row level security;
alter table compte_membres enable row level security;
alter table categories enable row level security;
alter table regles enable row level security;
alter table recurrences enable row level security;
alter table operations enable row level security;
alter table rapprochements enable row level security;
alter table imports enable row level security;
alter table urssaf_taux enable row level security;

drop policy if exists comptes_lire on comptes;
create policy comptes_lire on comptes for select to authenticated
  using (est_membre(id) or created_by = auth.uid());
drop policy if exists comptes_creer on comptes;
create policy comptes_creer on comptes for insert to authenticated
  with check (created_by = auth.uid());
drop policy if exists comptes_modifier on comptes;
create policy comptes_modifier on comptes for update to authenticated
  using (est_membre(id)) with check (est_membre(id));
drop policy if exists comptes_supprimer on comptes;
create policy comptes_supprimer on comptes for delete to authenticated
  using (est_membre(id));

drop policy if exists membres_lire on compte_membres;
create policy membres_lire on compte_membres for select to authenticated
  using (est_membre(compte_id));

-- Tables rattachées à un compte : accès réservé à ses membres
do $$
declare t text;
begin
  foreach t in array array['recurrences', 'operations', 'rapprochements', 'imports'] loop
    execute format('drop policy if exists %1$s_membres on %1$s', t);
    execute format('create policy %1$s_membres on %1$s for all to authenticated
      using (est_membre(compte_id)) with check (est_membre(compte_id))', t);
  end loop;
end $$;

-- Tables communes : tout utilisateur connecté
do $$
declare t text;
begin
  foreach t in array array['categories', 'regles', 'urssaf_taux'] loop
    execute format('drop policy if exists %1$s_connectes on %1$s', t);
    execute format('create policy %1$s_connectes on %1$s for all to authenticated
      using (true) with check (true)', t);
  end loop;
end $$;

-- ---------- Durcissement : rien du tout pour un visiteur non connecté ----------
-- Les politiques ci-dessus ne s'appliquent déjà qu'aux utilisateurs connectés ; on retire
-- en plus au rôle anonyme tout droit sur les tables et les fonctions (double sécurité).

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function est_membre(uuid), ajouter_membre(uuid, text), membres_compte(uuid) to authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon, public;

-- ---------- Données de départ ----------

insert into urssaf_taux (date_effet, taux) values ('2020-01-01', 0.25) on conflict do nothing;

insert into categories (nom, groupe, icone, pro_defaut, hors_analyse, ordre) values
  ('Course', 'Vie courante', '🛒', false, false, 10),
  ('Restaurant', 'Vie courante', '🍽️', false, false, 11),
  ('Autre achat', 'Vie courante', '🛍️', false, false, 12),
  ('Retrait', 'Vie courante', '💶', false, false, 13),
  ('Animaux', 'Vie courante', '🐾', false, false, 14),
  ('Maison', 'Logement', '🛠️', false, false, 20),
  ('Loyer', 'Logement', '🏠', false, false, 21),
  ('Énergie & eau', 'Logement', '💡', false, false, 22),
  ('Assurances', 'Logement', '🛡️', false, false, 23),
  ('Scolarité enfants', 'Famille', '🎒', false, false, 30),
  ('Argent de poche enfants', 'Famille', '🧒', false, false, 31),
  ('Pension', 'Famille', '👪', false, false, 32),
  ('Frais médicaux', 'Santé', '🩺', false, false, 40),
  ('Voiture', 'Transport', '🚗', false, false, 50),
  ('Transports', 'Transport', '🚆', false, false, 51),
  ('Télécom', 'Abonnements', '📶', false, false, 60),
  ('Streaming & abonnements', 'Abonnements', '📺', false, false, 61),
  ('Frais bancaires', 'Banque & crédit', '🏦', false, false, 70),
  ('Crédit & financement', 'Banque & crédit', '💳', false, false, 71),
  ('Épargne', 'Épargne', '🐷', false, true, 80),
  ('Dons', 'Dons', '🤝', false, false, 90),
  ('Hébergement & domaines', 'Pro', '🌐', true, false, 100),
  ('Logiciels & outils', 'Pro', '🧰', true, false, 101),
  ('Publicité', 'Pro', '📣', true, false, 102),
  ('Encaissement client', 'Pro', '💼', false, true, 103),
  ('URSSAF', 'Pro', '🧾', false, true, 104),
  ('Salaire', 'Revenus', '💰', false, true, 110),
  ('Autre recette', 'Revenus', '➕', false, true, 113),
  ('Mouvement interne', 'Interne', '🔁', false, true, 120)
on conflict (nom) do nothing;

-- Les règles de catégorisation propres au foyer (marchands habituels, employeur…) et les
-- catégories de revenus personnelles sont dans un fichier local, hors du dépôt public.
