export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type Dish = { id: string; restaurant_id: string; name: string; veg_type: 'veg'|'egg'|'nonveg'; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number };
export type Profile = { diet: Diet; allergens: string[]; city: string; budget: number };

const ALIAS: Record<string, string[]> = {
  peanut: ['peanut'], peanuts: ['peanut'], dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], soy: ['soy'], soya: ['soy'], egg: ['egg'], eggs: ['egg'],
  tree_nut: ['tree_nut'], 'tree nut': ['tree_nut'], nuts: ['tree_nut', 'peanut'],
  shellfish: ['shellfish'], prawn: ['shellfish'], fish: ['fish'],
};

/** Returns why a dish is unsafe for this user, or null. Fails closed. */
export function unsafeReason(d: Dish, p: Profile): string | null {
  if (p.diet !== 'nonveg' && d.veg_type === 'nonveg') return 'not allowed on your diet';
  if ((p.diet === 'veg' || p.diet === 'jain') && d.veg_type === 'egg') return 'contains egg';
  if (p.diet === 'jain' && !d.jain_friendly) return 'not Jain-friendly';
  for (const raw of p.allergens) {
    const tags = ALIAS[raw.trim().toLowerCase()];
    if (!tags) return `cannot verify allergen "${raw}"`;
    const hit = tags.find(t => d.allergens.includes(t) || (t === 'egg' && d.veg_type === 'egg')
      // the dataset has no fish tag, so match names (best effort)
      || (t === 'fish' && /fish|pomfret|surmai|seer|salmon|tuna|seafood/i.test(d.name)));
    if (hit) return `contains ${hit}`;
  }
  return null;
}
