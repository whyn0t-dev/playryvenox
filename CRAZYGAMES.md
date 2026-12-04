# Lancer Ryvenox Empire sur CrazyGames (et garder playryvenox.com)

Un seul code, deux versions :

| | playryvenox.com | CrazyGames |
|---|---|---|
| Build | `yarn build` | `yarn build:crazygames` → `frontend/crazygames-build.zip` |
| Connexion | Email (Supabase) **ou invité** | Automatique : compte CrazyGames, sinon invité |
| Pubs | AdSense / GameMonetize | SDK CrazyGames uniquement (vidéo récompensée, midgame) |
| Pages | Site complet (accueil, FAQ, légal…) | Jeu plein écran avec onglets (améliorations, campagnes, rachats, expansion, levées, succès, prestige, classement, profil) |
| Backend / base | **le même** (Render + Supabase) : un seul classement mondial | idem |

La plateforme est choisie au build (`REACT_APP_PLATFORM=crazygames`) ou par l'URL
(`?platform=crazygames`, pour une version iframe hébergée sur ton domaine).

---

## 1. Backend (Render) — à faire en premier

1. Déploie la branche `crazygames-launch` sur ton service Render.
   Au démarrage, le serveur applique tout seul la migration (`backend/migrations.py`) :
   uniquement des **ajouts** (colonnes, table des succès, index). Aucune donnée supprimée.
   Le SQL équivalent est dans `backend/migrations/001_crazygames_launch.sql` si tu préfères
   le lancer à la main dans l'éditeur SQL de Supabase avant.
   👉 Fais quand même une sauvegarde Supabase (Database → Backups) avant.
2. Variables d'environnement Render à ajouter :

   | Variable | Valeur |
   |---|---|
   | `CRAZYGAMES_GAME_ID` | l'ID de ton jeu sur developer.crazygames.com (fortement recommandé : refuse les jetons d'autres jeux) |
   | `TRUSTED_PROXY_HOPS` | `1` (Render) |
   | `CORS_ORIGIN_REGEX` | facultatif — par défaut les domaines CrazyGames sont autorisés |

   `JWT_SECRET_KEY` existe déjà : il signe maintenant aussi les sessions CrazyGames/invités.
   Ne le change pas sans raison (ça déconnecterait ces joueurs, sans perte de progression).
3. Vérifie : `https://playryvenox.onrender.com/api/health` → `{"status":"healthy"}`.

> ⚠️ Plan gratuit Render : le serveur s'endort après 15 min sans visite et met ~1 min
> à se réveiller. Sur un portail, les joueurs partiraient avant. Prends au minimum le
> plan payant le moins cher (instance toujours active) pour le lancement.

## 2. Site playryvenox.com

Rien ne change dans ton déploiement habituel (`yarn build`). Nouveautés visibles :
bouton **« Jouer en invité »** sur la page de connexion (la progression est transférée
si l'invité crée un compte ensuite), nouvel écran de jeu, prestige, succès.

## 3. Version CrazyGames

```bash
cd frontend
yarn install            # ou npm install
yarn build:crazygames   # crée crazygames-build.zip
```

1. developer.crazygames.com → **Submit game** → type **HTML5** → envoie `crazygames-build.zip`.
2. Teste dans le **QA Tool** : connexion invité, connexion CrazyGames en cours de partie
   (la progression invité doit être conservée), pub récompensée (boost + bonus ×2),
   pub refusée/échouée → **aucune** récompense, son coupé pendant les pubs, mobile portrait.
3. Remplis la fiche : titre, description, captures 16:9, miniatures, catégorie (Clicker / Idle).

## 4. Logo, son et langue

- Logo, favicon et icônes sont dans `frontend/public/` ; les visuels de la fiche
  CrazyGames (1920x1080, 800x1200, 800x800) sont dans `marketing/crazygames/`.
- Pas de musique (aucun fichier libre de droits fourni) : seuls les effets sonores,
  générés par le code, sont joués. Pour remettre une musique, ajouter le fichier et
  réintégrer un lecteur audio dans `App.js`.
- Sur CrazyGames le jeu démarre en anglais (exigence du portail) ; un bouton EN/FR
  est dans l'en-tête du jeu.
- Prise en main : les onglets apparaissent au fil de la progression (pastille « NEW »),
  bulle d'aide sur le bouton au premier lancement, encart d'aide sur les améliorations.

## 5. Économie et équilibrage

Tous les chiffres du jeu sont dans **`backend/economy.py`** (améliorations, coût ×1,15 par niveau,
paliers ×2, prestige, campagnes et notoriété, rachats de startups, régions,
levées de fonds, bonus quotidien). Au démarrage, le serveur synchronise le catalogue
en base : un changement d'équilibre = modifier ce fichier + redéployer. Les niveaux des joueurs ne
sont jamais touchés.

Les quatre systèmes qui dépensent les utilisateurs générés :

| Système | Onglet | Conservé au prestige ? |
|---|---|---|
| Campagnes marketing (4 campagnes à durée, 1 à 4 emplacements) | Campagnes | Notoriété oui, campagnes en cours non |
| Rachat de startups (8 startups, prix ×3 par niveau) | Rachats | Non |
| Expansion mondiale (7 régions, permanentes) | Expansion | Oui |
| Levées de fonds (Seed → introduction en bourse) | Levées | Non |

L'ancienne base 3D a été retirée : chaque bâtiment déjà construit a été converti une fois en 3 XP de notoriété.

Avant de modifier un chiffre, mesure l'effet :

```bash
python tools/economy_sim.py 0.25 1 3 10   # progression d'un joueur sur 15 min, 1 h, 3 h, 10 h
```

Repères actuels (5 clics/s) : 1 M d'utilisateurs ≈ 5 min, premier prestige (1 Md) ≈ 50 min,
un achat toutes les ~2 min après 3 h, toutes les améliorations débloquées en ~10 h.

## 6. Capacité serveur

Un joueur actif envoie ~0,5 requête/s (clics groupés toutes les 2 s, resynchronisation toutes
les 30 s). Mesuré sur une seule instance : **300 joueurs simultanés, clics à 20 ms de latence
médiane, CPU ~30 %**. Au-delà :
- sur Render, passe `WEB_CONCURRENCY=2` (ou plus) et lance
  `uvicorn server:app --host 0.0.0.0 --port $PORT --workers $WEB_CONCURRENCY` ;
- les limites de requêtes (slowapi) sont alors par processus : c'est acceptable, le plafond
  anti-triche des clics est, lui, stocké en base et reste exact.

## 7. Polices

Bricolage Grotesque et Figtree sont **intégrées au build** (`@fontsource-variable`) : plus aucune
requête vers Google Fonts (RGPD, et le jeu ne dépend d'aucun serveur externe pour s'afficher).

## 8. Tests

```bash
# Base Postgres JETABLE uniquement (le schéma est effacé !)
psql "$TEST_DATABASE_URL" -f backend/tests/old_schema.sql
TEST_DATABASE_URL=postgresql://... python backend/tests/run_integration_tests.py
```
