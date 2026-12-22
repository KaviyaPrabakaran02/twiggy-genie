import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import * as z from 'zod/v4';
import { createStore } from './core.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const store = createStore(load('restaurants'), load('dishes'));

const dish = z.object({ dishId: z.string(), name: z.string(), price: z.number(), spice: z.number(),
  restaurantId: z.string(), restaurant: z.string(), rating: z.number(), etaMinutes: z.number() });
const results = z.object({ results: z.array(dish) });
const cart = { items: z.array(z.object({ dishId: z.string(), name: z.string(), qty: z.number(), price: z.number() })), total: z.number() };
const order = z.object({ orderId: z.string(), total: z.number(), status: z.string() });
const reply = <T extends object>(data: T) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> });

function build({ authInfo }: any) {
  const u = store.auth(authInfo.token);
  const server = new McpServer({ name: 'twiggy', version: '0.1.0' });
  const tool = (name: string, description: string, input: any, output: any, run: (a: any) => object) =>
    server.registerTool(name, { description, inputSchema: input, outputSchema: output }, async (a: any) => reply(run(a)));

  tool('search_restaurants', 'Find safe, open dishes and their restaurants in the user\'s city.',
    z.object({ query: z.string().optional(), cuisine: z.string().optional(), veg: z.boolean().optional(),
      maxPrice: z.number().optional(), minRating: z.number().optional(), maxEta: z.number().optional(), minSpice: z.number().optional() }),
    results, a => ({ results: store.search(u, a) }));
  tool('get_menu', 'Dishes from one restaurant that are safe for this user.',
    z.object({ restaurantId: z.string() }), results, a => ({ results: store.search(u, a, 100) }));
  tool('add_to_cart', 'Set the quantity of a dish in the cart. 0 removes it.',
    z.object({ dishId: z.string(), quantity: z.number().int().min(0).max(20).default(1) }),
    z.object(cart), a => { store.setItem(u, a.dishId, a.quantity); return store.cart(u); });
  tool('view_cart', 'Show the cart.', z.object({}), z.object(cart), () => store.cart(u));
  tool('preview_order', 'Preview the cart and get a confirmation id. Show it to the user and wait for their yes.',
    z.object({ maxTotal: z.number().optional(), acknowledgeLargeOrder: z.boolean().optional() }),
    z.object({ ...cart, needsLargeOrderApproval: z.boolean(), confirmationId: z.string().nullable(), overBudget: z.boolean().optional() }),
    a => store.preview(u, a));
  tool('place_order', 'Place the order, only after the user approved the preview.',
    z.object({ confirmationId: z.string() }), order, a => store.place(u, a.confirmationId));
  tool('track_order', 'Order status.', z.object({ orderId: z.string() }), order, a => store.track(u, a.orderId));
  tool('cancel_order', 'Cancel an order that is not yet being prepared.', z.object({ orderId: z.string() }), order, a => store.cancel(u, a.orderId));
  return server;
}
const mcp = toNodeHandler(createMcpHandler(build));

createServer(async (req: any, res) => {
  const path = req.url?.split('?')[0];
  const json = (code: number, body: object) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (path === '/api/eval/token' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 10_000) throw new Error('body too large'); }
      const p = JSON.parse(raw);
      return json(200, { token: store.createUser({ diet: p.diet, allergens: p.allergens ?? [], city: p.city, budget: p.budget ?? 500 }) });
    } catch (e: any) { return json(400, { error: e.message }); }
  }
  if (path === '/mcp') {
    const token = req.headers.authorization?.replace(/^Bearer /i, '') ?? '';
    try { store.auth(token); } catch { return json(401, { error: 'unauthorized' }); }
    req.auth = { token, clientId: 'twiggy', scopes: [] };
    return mcp(req, res);
  }
  json(404, { error: 'not found' });
}).listen(Number(process.env.PORT ?? 3000), () => console.log('MCP on /mcp'));
