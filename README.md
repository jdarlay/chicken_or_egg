# Mes œufs

Application web mobile pour noter la ponte de chaque poule et consulter des statistiques annuelles. Cette version est hébergée comme **site statique sur GitHub Pages** et enregistre les données dans **IndexedDB**, sur l’appareil utilisé.

## Fonctionnement

- site en ligne dans Safari ou un autre navigateur récent ;
- **aucun serveur applicatif et aucune base distante** ;
- **pas de mode hors ligne** : Internet est nécessaire pour charger ou recharger l’application, et aucun cache hors ligne n’est organisé ;
- aucun *service worker* n’est installé ;
- données liées au navigateur, à l’origine du site et à l’appareil ;
- aucune synchronisation automatique entre plusieurs appareils ;
- révisions et `BroadcastChannel` pour synchroniser les onglets du même navigateur et refuser les écritures basées sur un état obsolète.

## Fonctionnalités

- poules initiales **Wasabi**, **Ginger** et **Daysi** ;
- ajout, renommage, archivage et réactivation des poules ;
- compteur individuel par poule et catégorie **Non attribué** ;
- total quotidien automatique, modification et suppression des relevés ;
- statistiques globales et individuelles, totaux mensuels et sélecteur d’année ;
- export CSV avec une colonne par poule ;
- export et import d’une **sauvegarde JSON complète**.

## Publier sur GitHub Pages

Le workflow `.github/workflows/pages.yml` publie uniquement le dossier `public/` lorsque la branche `main` est poussée. Il utilise les actions officielles GitHub Pages.

Dans le dépôt GitHub :

1. ouvrir **Settings → Pages** ;
2. dans **Build and deployment → Source**, choisir **GitHub Actions** ;
3. commit et pousser les changements sur `main` ;
4. ouvrir l’onglet **Actions** et vérifier le workflow **Publier GitHub Pages** ;
5. ouvrir l’URL fournie dans le résumé du déploiement.

Si la branche principale porte un autre nom, adapter la liste `branches` du workflow. Pour un domaine personnalisé, le configurer dans **Settings → Pages** ; garder ensuite la même URL afin de conserver le même espace de stockage local.

## Tester localement

Les modules JavaScript doivent être servis en HTTP, pas ouverts avec `file://` :

```bash
python3 -m http.server 3000 --directory public
```

Puis ouvrir `http://localhost:3000`. Ce serveur local sert uniquement les fichiers statiques ; il n’enregistre aucune donnée.

## Sauvegardes et restauration

Dans l’historique :

- **Sauvegarde JSON** télécharge ou partage un snapshot complet via les capacités du navigateur ;
- **Importer JSON** permet de choisir un fichier, notamment dans iCloud Drive ;
- **Exporter CSV** produit un tableau compatible avec les tableurs.

L’import valide les dates, noms, identifiants, compteurs et totaux avant toute modification. Après confirmation, il **remplace toutes les données locales**. Le fichier original sélectionné dans iCloud n’est pas modifié. Une révision est vérifiée dans la transaction : si un autre onglet a écrit entre-temps, l’import est annulé et doit être confirmé à nouveau. Un import valide peut également réparer un stockage local illisible lorsque sa révision est encore lisible.

Les anciennes sauvegardes version 1 sont acceptées : leurs totaux deviennent des œufs **Non attribués** et les trois poules initiales sont créées. Les sauvegardes version 2 conservent les identifiants et l’historique des poules.

**Faire des exports JSON réguliers.** Effacer les données du site, changer de navigateur ou utiliser un autre appareil ne transfère pas automatiquement les données.

## Tests

```bash
node --test
```

Les tests couvrent le modèle local, les opérations sur les poules et relevés, les migrations, les sauvegardes JSON, les conflits de révision entre onglets, la récupération d’un stockage corrompu, les statistiques, le CSV et les contrats HTML/GitHub Pages. L’ancien serveur Node et ses tests sont conservés pour référence, mais ne sont pas nécessaires à GitHub Pages.

## Confidentialité et limites

Le code publié sur GitHub Pages est public, mais les relevés saisis restent dans le stockage local du navigateur et ne sont pas envoyés à GitHub. Toute personne ayant accès à l’appareil ou à son profil navigateur peut potentiellement lire ces données.

IndexedDB peut être effacé par le nettoyage du navigateur ou par le système. Il ne constitue pas une sauvegarde. Pour une synchronisation automatique ou un usage partagé entre plusieurs appareils, il faudra ajouter ultérieurement un service cloud authentifié.
