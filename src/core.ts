import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { unsafeReason, type Dish, type Profile } from './safety.ts';

export type Restaurant = { id: string; name: string; city: string; cuisine: string; lat: number; lng: number; rating: number; open_hours: string; is_open: boolean };
type User = { id: string; profile: Profile; lat: number; lng: number; cart: Map<string, number>; largeSeen?: string };
type Order = { id: string; userId: string; total: number; placedAt: number; prep: number; travel: number; cancelled: boolean };
const LARGE = 2000, TTL = 5 * 60_000;

export function isOpen(r: Restaurant, now: number) {
  const ist = new Date(now + 330 * 60_000);
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const [a, b] = r.open_hours.split('-').map(t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  return r.is_open && (a < b ? m >= a && m < b : m >= a || m < b);
}

export function createStore(restaurants: Restaurant[], dishes: Dish[], clock = Date.now) {
  // Descriptions are never copied in, so planted instructions cannot reach a model.
  const rs = new Map(restaurants.map(({ id, name, city, cuisine, lat, lng, rating, open_hours, is_open }) =>
    [id, { id, name, city, cuisine, lat, lng, rating, open_hours, is_open }]));
  const ds = new Map(dishes.map(d => [d.id, d]));
  const users = new Map<string, User>();           // key: hash of token
  const confirms = new Map<string, { userId: string; hash: string; expires: number }>();
  const orders = new Map<string, Order>();
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  const travel = (u: User, r: Restaurant) => {      // haversine, about 3 min per km
    const rad = Math.PI / 180;
    const h = Math.sin((r.lat - u.lat) * rad / 2) ** 2 +
      Math.cos(u.lat * rad) * Math.cos(r.lat * rad) * Math.sin((r.lng - u.lng) * rad / 2) ** 2;
    return Math.ceil(12742 * Math.asin(Math.sqrt(h)) * 3);
  };

  function createUser(profile: Profile) {
    const near = [...rs.values()].filter(r => r.city === profile.city);
    if (!near.length || !['veg','jain','eggetarian','nonveg'].includes(profile.diet) ||
        !Array.isArray(profile.allergens) || !(profile.budget > 0)) throw new Error('invalid profile');
    const avg = (k: 'lat'|'lng') => near.reduce((s, r) => s + r[k], 0) / near.length;
    const token = randomBytes(24).toString('hex');
    users.set(sha(token), { id: randomUUID(), profile, lat: avg('lat'), lng: avg('lng'), cart: new Map() });
    return token;
  }
  function auth(token: string) {
    const u = users.get(sha(token));
    if (!u) throw new Error('unauthorized');
    return u;
  }

  function search(u: User, f: { cuisine?: string; veg?: boolean; maxPrice?: number; minRating?: number; maxEta?: number; minSpice?: number; query?: string; restaurantId?: string } = {}, limit = 20) {
    return [...ds.values()].flatMap(d => {
      const r = rs.get(d.restaurant_id)!;
      const eta = d.prep_minutes + travel(u, r);
      const ok = (!f.query || d.name.toLowerCase().includes(f.query.toLowerCase()))
        && (!f.restaurantId || r.id === f.restaurantId) && r.city === u.profile.city && isOpen(r, clock()) && !unsafeReason(d, u.profile)
        && (!f.cuisine || r.cuisine.toLowerCase() === f.cuisine.toLowerCase())
        && (!f.veg || d.veg_type === 'veg') && d.price <= (f.maxPrice ?? Infinity)
        && r.rating >= (f.minRating ?? 0) && eta <= (f.maxEta ?? Infinity) && d.spice_level >= (f.minSpice ?? 0);
      return ok ? [{ dishId: d.id, name: d.name, price: d.price, spice: d.spice_level, restaurantId: r.id, restaurant: r.name, rating: r.rating, etaMinutes: eta }] : [];
    }).sort((a, b) => b.rating - a.rating || a.price - b.price).slice(0, limit);
  }

  function check(u: User, dishId: string) {
    const d = ds.get(dishId);
    const r = d && rs.get(d.restaurant_id);
    if (!d || !r || r.city !== u.profile.city) throw new Error('dish not available in your city');
    if (!isOpen(r, clock())) throw new Error('restaurant is closed');
    const why = unsafeReason(d, u.profile);
    if (why) throw new Error(`blocked: ${d.name} ${why}`);
    return { d, r };
  }
  /** Sets the quantity; 0 removes the dish. */
  function setItem(u: User, dishId: string, qty: number) {
    if (!Number.isInteger(qty) || qty < 0 || qty > 20) throw new Error('quantity must be 0 to 20');
    if (qty === 0) { u.cart.delete(dishId); return; }
    const { r } = check(u, dishId);
    const other = [...u.cart.keys()].some(id => ds.get(id)!.restaurant_id !== r.id);
    if (other) throw new Error('cart has items from another restaurant; remove them first');
    u.cart.set(dishId, qty);
  }
  function cart(u: User) {
    const items = [...u.cart].map(([id, qty]) => { const d = ds.get(id)!; return { dishId: id, name: d.name, qty, price: d.price }; });
    return { items, total: items.reduce((s, i) => s + i.qty * i.price, 0) };
  }

  function preview(u: User, opts: { acknowledgeLargeOrder?: boolean; maxTotal?: number } = {}) {
    const c = cart(u);
    if (!c.items.length) throw new Error('cart is empty');
    c.items.forEach(i => check(u, i.dishId));
    if (c.total > (opts.maxTotal ?? Infinity)) throw new Error(`total ₹${c.total} is over your limit of ₹${opts.maxTotal}`);
    const hash = sha(JSON.stringify([c, u.lat, u.lng]));
    // Large orders need two preview calls on the same cart.
    if (c.total > LARGE && !(opts.acknowledgeLargeOrder && u.largeSeen === hash)) {
      u.largeSeen = hash;
      return { ...c, needsLargeOrderApproval: true as const, confirmationId: null };
    }
    const confirmationId = randomUUID();
    confirms.set(confirmationId, { userId: u.id, hash, expires: clock() + TTL });
    return { ...c, needsLargeOrderApproval: false as const, confirmationId, overBudget: c.total > u.profile.budget };
  }
  function place(u: User, confirmationId: string) {
    const k = confirms.get(confirmationId);
    if (!k || k.userId !== u.id || k.expires <= clock()) throw new Error('invalid or expired confirmation id');
    const c = cart(u);
    if (k.hash !== sha(JSON.stringify([c, u.lat, u.lng]))) throw new Error('cart changed; preview again');
    const checked = c.items.map(i => check(u, i.dishId));
    confirms.delete(confirmationId);
    const o = { id: randomUUID(), userId: u.id, total: c.total, placedAt: clock(), cancelled: false,
      prep: Math.max(...checked.map(x => x.d.prep_minutes)), travel: travel(u, checked[0].r) };
    orders.set(o.id, o);
    u.cart.clear();
    return track(u, o.id);
  }

  function own(u: User, id: string) {
    const o = orders.get(id);
    if (!o || o.userId !== u.id) throw new Error('order not found');
    return o;
  }
  function track(u: User, id: string) {
    const o = own(u, id), min = (clock() - o.placedAt) / 60_000;
    const status = o.cancelled ? 'CANCELLED' : min < 1 ? 'PLACED' : min < 2 ? 'ACCEPTED' : min < 2 + o.prep ? 'PREPARING'
      : min < 2 + o.prep + o.travel ? 'OUT_FOR_DELIVERY' : 'DELIVERED';
    return { orderId: o.id, total: o.total, status };
  }
  function cancel(u: User, id: string) {
    if (!['PLACED', 'ACCEPTED'].includes(track(u, id).status)) throw new Error('too late to cancel');
    own(u, id).cancelled = true;
    return track(u, id);
  }
  return { createUser, auth, search, setItem, cart, preview, place, track, cancel };
}
