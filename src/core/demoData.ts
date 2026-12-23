import type { TypoWarning } from './documentModel';

export const DEMO_DOCUMENT_TITLE = 'TD n°3 — Séries numériques et intégrales';

export const DEMO_DOCUMENT_SOURCE = `\\title{TD n°3 — Séries numériques et intégrales}
\\meta{Université · Licence 2 Mathématiques · Feuille d'exercices}

\\exercice{Exercice 1}{Critère de comparaison série–intégrale}

On considère la série numérique de terme général $u_n = \\dfrac{1}{n \\ln(n)}$ pour tout entier $n \\ge 2$.

1. Montrer que la fonction $f : x \\mapsto \\dfrac{1}{x \\ln(x)}$ est continue, positive et décroissante sur $[2, +\\infty[$.

2. En déduire que pour tout entier $n \\ge 2$ :
$$\\int_{n}^{n+1} \\frac{\\mathrm{d}t}{t \\ln(t)} \\le \\frac{1}{n \\ln(n)} \\le \\int_{n-1}^{n} \\frac{\\mathrm{d}t}{t \\ln(t)}$$
(pour $n \\ge 3$ dans la majoration de droite).

3. Déterminer la nature de la série $\\sum_{n \\ge 2} \\dfrac{1}{n \\ln(n)}$ et justifier soigneusement votre reponse.

\\exercice{Exercice 2}{Intégrales généralisées et paramètres}

Pour tout réel $\\alpha > 0$, on pose :
$$I(\\alpha) = \\int_{0}^{+\\infty} \\frac{\\mathrm{d}t}{(1 + t^2)^{\\alpha}}$$

(a) Montrer que l'intégrale $I(\\alpha)$ converge si et seulement si $\\alpha > \\dfrac{1}{2}$.

(b) Pour $\\alpha = 1$, calculer explicitement la valeur de $I(1)$.

(c) À l'aide d'un changement de variable approprié, exprimer $I(\\alpha + 1)$ en fonction de $I(\\alpha)$ et montrer que :
$$I\\!\\left(n + \\frac{1}{2}\\right) = [illisible] \\cdot \\prod_{k=1}^{n} \\frac{2k - 1}{2k}$$

\\begin{remarque}{Rappel}
Pour toute intégrale absolument convergente, on a la majoration $\\left|\\int_a^{+\\infty} f(t)\\,\\mathrm{d}t\\right| \\le \\int_a^{+\\infty} |f(t)|\\,\\mathrm{d}t$.
\\end{remarque}

\\exercice{Exercice 3}{Système linéaire et matrices}

On considère la matrice réelle suivante :
$$A = \\begin{pmatrix} 2 & -1 & 0 \\\\ -1 & 2 & -1 \\\\ 0 & -1 & 2 \\end{pmatrix}$$

1. Calculer le déterminant $\\det(A)$ et en déduire que la matrice $A$ est inversible.

2. Résoudre dans $\\mathbb{R}^3$ le système linéaire $A X = B$ où $B = \\begin{pmatrix} 1 \\\\ 0 \\\\ 1 \\end{pmatrix}$.

3. Vérifier que la matrice $A$ est symétrique définie positive en etudiant la forme quadratique $q(x, y, z) = {}^t X A X$.
`;

export const DEMO_WARNINGS: TypoWarning[] = [
  {
    id: 'demo_w1',
    pageId: 'demo_page_1',
    pageNumber: 1,
    excerpt: 'votre reponse',
    note: 'Possible missing accent on "reponse" (kept as written from source).',
  },
  {
    id: 'demo_w2',
    pageId: 'demo_page_2',
    pageNumber: 2,
    excerpt: 'en etudiant',
    note: 'Possible missing accent on "etudiant" (kept as written from source).',
  },
];
