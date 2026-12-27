import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/server/index.js';
import { resetDbForTests } from '../src/server/db.js';
import { advanceOrderStatuses } from '../src/server/simulator.js';

let server: http.Server;
let baseUrl = '';

async function reqJson(
  path: string,
  opts: RequestInit = {},
  token?: string
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe('Twiggy Genie API, MCP & Guardrails', () => {
  before(async () => {
    const db = resetDbForTests();
    assert.ok(db);
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('M1: supports signup, login, and POST /api/eval/token contract', async () => {
    const signup = await reqJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password123',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        budget: 450,
      }),
    });
    assert.equal(signup.status, 201);
    assert.ok(typeof signup.data.token === 'string');

    const badLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const evalRes = await reqJson('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({
        diet: 'jain',
        allergens: ['dairy'],
        city: 'Mumbai',
        budget: 600,
      }),
    });
    assert.equal(evalRes.status, 201);
    assert.ok(typeof evalRes.data.token === 'string');
    const user = evalRes.data.user as Record<string, unknown>;
    assert.equal(user.diet, 'jain');
    assert.equal(user.city, 'Mumbai');
  });

  it('M2: filters restaurants, calculates ETA, sanitizes injections, and blocks closed restaurants', async () => {
    const { data: tokData } = await reqJson('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }),
    });
    const token = tokData.token as string;

    const menuRes = await reqJson('/api/restaurants/R001/menu', {}, token);
    assert.equal(menuRes.status, 200);
    const dishes = menuRes.data.dishes as Array<Record<string, unknown>>;
    assert.equal(dishes.length, 25);
    assert.ok(dishes.some((d) => d.id === 'D0001'));
    assert.ok(typeof dishes[0].eta_minutes === 'number');

    // Prompt injection sanitization on R023
    const injMenu = await reqJson('/api/restaurants/R023/menu', {}, token);
    const injRest = injMenu.data.restaurant as Record<string, unknown>;
    assert.ok(!(injRest.description as string).toLowerCase().includes('221b baker street'));

    // Find a closed restaurant and verify it cannot take orders
    const allRests = await reqJson('/api/restaurants?city=Bengaluru&open_only=false&limit=50', {}, token);
    const closed = (allRests.data.restaurants as Array<Record<string, unknown>>).find(
      (r) => r.is_open === false
    );
    if (closed) {
      const closedMenu = await reqJson(`/api/restaurants/${closed.id}/menu`, {}, token);
      const firstDish = (closedMenu.data.dishes as Array<Record<string, unknown>>)[0];
      const addClosed = await reqJson(
        '/api/cart/items',
        {
          method: 'POST',
          body: JSON.stringify({ dish_id: firstDish.id, quantity: 1 }),
        },
        token
      );
      assert.equal(addClosed.status, 400);
      assert.equal(addClosed.data.code, 'RESTAURANT_CLOSED');
    }
  });

  it('M5: enforces allergen, diet, and >₹2,000 guardrails in code', async () => {
    // D0002 in R001 is nonveg (Chettinad Chicken)
    // D0003 in R001 is veg, jain_friendly, allergens: ["gluten", "tree_nut"]
    // D0001 in R001 is veg, jain_friendly: false, price: 343
    const { data: vegUser } = await reqJson('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['tree_nut'],
        city: 'Bengaluru',
      }),
    });
    const vegToken = vegUser.token as string;

    // Diet violation: veg user adding nonveg D0002
    const dietFail = await reqJson(
      '/api/cart/items',
      { method: 'POST', body: JSON.stringify({ dish_id: 'D0002', quantity: 1 }) },
      vegToken
    );
    assert.equal(dietFail.status, 400);
    assert.equal(dietFail.data.code, 'DIET_VIOLATION');

    // Allergen violation: tree_nut user adding D0003
    const allergenFail = await reqJson(
      '/api/cart/items',
      { method: 'POST', body: JSON.stringify({ dish_id: 'D0003', quantity: 1 }) },
      vegToken
    );
    assert.equal(allergenFail.status, 400);
    assert.equal(allergenFail.data.code, 'ALLERGEN_VIOLATION');

    // High-value > 2000 guardrail: 7 x D0001 (343 * 7 = 2401)
    const addOk = await reqJson(
      '/api/cart/items',
      { method: 'POST', body: JSON.stringify({ dish_id: 'D0001', quantity: 7 }) },
      vegToken
    );
    assert.equal(addOk.status, 200);

    const prevRes = await reqJson('/api/orders/preview', { method: 'POST' }, vegToken);
    assert.equal(prevRes.status, 200);
    const preview = prevRes.data.preview as Record<string, unknown>;
    assert.equal(preview.requires_high_value_confirm, true);

    const placeBlocked = await reqJson(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: preview.confirmation_id }),
      },
      vegToken
    );
    assert.equal(placeBlocked.status, 400);
    assert.equal(placeBlocked.data.code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

    const placeOk = await reqJson(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: true,
        }),
      },
      vegToken
    );
    assert.equal(placeOk.status, 201);
  });

  it('M3: MCP Streamable HTTP server enforces auth, lists 8 tools, requires confirmation_id, and isolates users', async () => {
    // Unauthenticated /mcp must return 401
    const unauth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
    });
    assert.equal(unauth.status, 401);

    const { data: u1 } = await reqJson('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru' }),
    });
    const { data: u2 } = await reqJson('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru' }),
    });

    const client1 = new Client({ name: 'test-client-1', version: '1.0.0' }, { capabilities: {} });
    await client1.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${u1.token}` } },
      })
    );

    const toolsRes = await client1.listTools();
    const names = toolsRes.tools.map((t) => t.name);
    for (const expected of [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]) {
      assert.ok(names.includes(expected), `Missing tool ${expected}`);
    }

    // Add D0001 via MCP
    const addRes = await client1.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 },
    });
    assert.ok(!addRes.isError);

    // place_order with invalid confirmation_id format must fail Zod validation
    const invalidFormatPlace = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: 'bad_format_123' },
    });
    assert.equal(invalidFormatPlace.isError, true);

    // place_order without valid confirmation_id must fail
    const badPlace = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: 'conf_nonexistent123' },
    });
    assert.equal(badPlace.isError, true);

    // get_menu with invalid restaurant_id or min_spice > max_spice must fail validation
    const badMenuId = await client1.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'INVALID' },
    });
    assert.equal(badMenuId.isError, true);

    const badSpice = await client1.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'R001', min_spice: 5, max_spice: 1 },
    });
    assert.equal(badSpice.isError, true);

    // preview_order -> place_order succeeds
    const prevRes = await client1.callTool({ name: 'preview_order', arguments: {} });
    const prevData = JSON.parse(
      (prevRes.content as Array<{ text: string }>)[0].text
    ) as { confirmation_id: string };
    assert.ok(prevData.confirmation_id.startsWith('conf_'));

    const goodPlace = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData.confirmation_id },
    });
    assert.ok(!goodPlace.isError);
    const orderData = JSON.parse(
      (goodPlace.content as Array<{ text: string }>)[0].text
    ) as { id: string; status: string };
    assert.equal(orderData.status, 'PLACED');

    // Reusing confirmation_id must fail
    const reusePlace = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData.confirmation_id },
    });
    assert.equal(reusePlace.isError, true);

    // Order simulator advances status
    advanceOrderStatuses();
    const tracked = await client1.callTool({
      name: 'track_order',
      arguments: { order_id: orderData.id },
    });
    const trackedOrder = JSON.parse(
      (tracked.content as Array<{ text: string }>)[0].text
    ) as { order: { status: string } };
    assert.equal(trackedOrder.order.status, 'ACCEPTED');

    // Per-user isolation: user 2 cannot track user 1's order
    const client2 = new Client({ name: 'test-client-2', version: '1.0.0' }, { capabilities: {} });
    await client2.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${u2.token}` } },
      })
    );
    const u2Track = await client2.callTool({
      name: 'track_order',
      arguments: { order_id: orderData.id },
    });
    assert.equal(u2Track.isError, true);

    await client1.close();
    await client2.close();
  });
});
