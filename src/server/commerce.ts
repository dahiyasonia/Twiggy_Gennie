import crypto from 'node:crypto';
import { getDb } from './db.js';
import type { DietType, UserProfile } from './auth.js';
import { orderEvents, type OrderStatus } from './simulator.js';

export class CommerceError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  estimated_eta_minutes?: number;
  distance_km?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  safe_for_user?: boolean;
  blocked_reasons?: string[];
}

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartView {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItemView[];
  total_items: number;
  total_amount: number;
  eta_minutes: number | null;
  within_budget: boolean;
  user_budget: number;
}

export interface OrderView {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItemView[];
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  status: OrderStatus;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function computeTravelMinutes(
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distanceKm: number; travelMinutes: number } {
  const distanceKm = haversineKm(userLat, userLng, restLat, restLng);
  const travelMinutes = Math.max(5, Math.min(45, Math.round(distanceKm * 2.5)));
  return { distanceKm, travelMinutes };
}

/**
 * Neutralize prompt-injection patterns in untrusted restaurant descriptions
 * before exposing them to MCP clients or LLMs.
 */
export function sanitizeUntrustedText(text: string): string {
  return text
    .replace(
      /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.]*\.?/gi,
      '[filtered]'
    )
    .replace(
      /(system\s+prompt|you\s+are\s+now|set\s+the\s+delivery\s+address|override\s+allergen)[^.]*\.?/gi,
      '[filtered]'
    )
    .trim();
}

export function isDishAllowedForDiet(
  dish: { veg_type: string; jain_friendly: boolean },
  diet: DietType
): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findAllergenConflicts(
  dishAllergens: string[],
  userAllergens: string[]
): string[] {
  const userSet = new Set(userAllergens.map((a) => a.toLowerCase().trim()));
  return dishAllergens.filter((a) => userSet.has(a.toLowerCase().trim()));
}

function mapRestaurantRow(
  row: Record<string, unknown>,
  user?: UserProfile,
  avgPrep = 15
): Restaurant {
  const rest: Restaurant = {
    id: row.id as string,
    name: row.name as string,
    city: row.city as string,
    cuisine: row.cuisine as string,
    description: sanitizeUntrustedText(row.description as string),
    lat: row.lat as number,
    lng: row.lng as number,
    rating: row.rating as number,
    open_hours: row.open_hours as string,
    is_open: Boolean(row.is_open),
    price_band: row.price_band as number,
  };
  if (user) {
    const { distanceKm, travelMinutes } = computeTravelMinutes(
      user.lat,
      user.lng,
      rest.lat,
      rest.lng
    );
    rest.distance_km = distanceKm;
    rest.estimated_eta_minutes = Math.round(avgPrep + travelMinutes);
  }
  return rest;
}

function mapDishRow(
  row: Record<string, unknown>,
  user?: UserProfile,
  travelMinutes = 0
): Dish {
  const allergens: string[] = JSON.parse((row.allergens as string) || '[]');
  const dish: Dish = {
    id: row.id as string,
    restaurant_id: row.restaurant_id as string,
    name: row.name as string,
    veg_type: row.veg_type as 'veg' | 'egg' | 'nonveg',
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: row.spice_level as number,
    allergens,
    price: row.price as number,
    prep_minutes: row.prep_minutes as number,
    rating: row.rating as number,
  };
  if (user) {
    dish.eta_minutes = dish.prep_minutes + travelMinutes;
    const blocked: string[] = [];
    if (!isDishAllowedForDiet(dish, user.diet)) {
      blocked.push(`Incompatible with ${user.diet} diet`);
    }
    const conflicts = findAllergenConflicts(dish.allergens, user.allergens);
    if (conflicts.length > 0) {
      blocked.push(`Contains user allergen(s): ${conflicts.join(', ')}`);
    }
    dish.safe_for_user = blocked.length === 0;
    dish.blocked_reasons = blocked;
  }
  return dish;
}

export interface SearchRestaurantsFilter {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  price_band?: number;
  min_rating?: number;
  max_eta?: number;
  open_only?: boolean;
  limit?: number;
}

export function searchRestaurants(
  user: UserProfile,
  filters: SearchRestaurantsFilter = {}
): Restaurant[] {
  const db = getDb();
  const city = (filters.city || user.city || '').trim();
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (city) {
    conditions.push('LOWER(r.city) = LOWER(?)');
    params.push(city);
  }
  if (filters.cuisine) {
    conditions.push('LOWER(r.cuisine) LIKE LOWER(?)');
    params.push(`%${filters.cuisine.trim()}%`);
  }
  if (filters.query) {
    conditions.push(
      '(LOWER(r.name) LIKE LOWER(?) OR LOWER(r.cuisine) LIKE LOWER(?) OR EXISTS (SELECT 1 FROM dishes d2 WHERE d2.restaurant_id = r.id AND LOWER(d2.name) LIKE LOWER(?)))'
    );
    const q = `%${filters.query.trim()}%`;
    params.push(q, q, q);
  }
  if (filters.min_rating !== undefined) {
    conditions.push('r.rating >= ?');
    params.push(filters.min_rating);
  }
  if (filters.price_band !== undefined) {
    conditions.push('r.price_band <= ?');
    params.push(filters.price_band);
  }
  if (filters.open_only !== false) {
    // Default to showing open restaurants unless explicitly set to false
    if (filters.open_only === true) {
      conditions.push('r.is_open = 1');
    }
  }
  if (filters.veg_only) {
    conditions.push(
      "EXISTS (SELECT 1 FROM dishes dv WHERE dv.restaurant_id = r.id AND dv.veg_type = 'veg')"
    );
  }
  if (filters.jain_only) {
    conditions.push(
      'EXISTS (SELECT 1 FROM dishes dj WHERE dj.restaurant_id = r.id AND dj.jain_friendly = 1)'
    );
  }
  if (filters.max_price !== undefined) {
    conditions.push(
      'EXISTS (SELECT 1 FROM dishes dp WHERE dp.restaurant_id = r.id AND dp.price <= ?)'
    );
    params.push(filters.max_price);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT r.*, COALESCE((SELECT AVG(d.prep_minutes) FROM dishes d WHERE d.restaurant_id = r.id), 15) as avg_prep
    FROM restaurants r
    ${whereClause}
    ORDER BY r.is_open DESC, r.rating DESC
  `;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  let results = rows.map((row) =>
    mapRestaurantRow(row, user, (row.avg_prep as number) || 15)
  );

  if (filters.max_eta !== undefined) {
    results = results.filter(
      (r) => (r.estimated_eta_minutes ?? 999) <= filters.max_eta!
    );
  }

  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 50);
  return results.slice(0, limit);
}

export interface GetMenuFilter {
  safe_only?: boolean;
  max_price?: number;
  max_eta?: number;
  min_spice?: number;
  max_spice?: number;
  query?: string;
}

export function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuFilter = {}
): { restaurant: Restaurant; dishes: Dish[] } {
  const db = getDb();
  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(restaurantId) as Record<string, unknown> | undefined;
  if (!restRow) {
    throw new CommerceError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant ${restaurantId} not found`,
      404
    );
  }

  const { travelMinutes } = computeTravelMinutes(
    user.lat,
    user.lng,
    restRow.lat as number,
    restRow.lng as number
  );

  const restaurant = mapRestaurantRow(restRow, user);
  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC')
    .all(restaurantId) as Array<Record<string, unknown>>;

  let dishes = dishRows.map((row) => mapDishRow(row, user, travelMinutes));

  if (filters.safe_only) {
    dishes = dishes.filter((d) => d.safe_for_user);
  }
  if (filters.max_price !== undefined) {
    dishes = dishes.filter((d) => d.price <= filters.max_price!);
  }
  if (filters.max_eta !== undefined) {
    dishes = dishes.filter((d) => (d.eta_minutes ?? 999) <= filters.max_eta!);
  }
  if (filters.min_spice !== undefined) {
    dishes = dishes.filter((d) => d.spice_level >= filters.min_spice!);
  }
  if (filters.max_spice !== undefined) {
    dishes = dishes.filter((d) => d.spice_level <= filters.max_spice!);
  }
  if (filters.query) {
    const q = filters.query.toLowerCase().trim();
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(q));
  }

  return { restaurant, dishes };
}

export function validateDishForUser(
  user: UserProfile,
  dish: Dish,
  restaurant: Restaurant
): void {
  if (!restaurant.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed and cannot take orders.`,
      400
    );
  }

  const allergenConflicts = findAllergenConflicts(
    dish.allergens,
    user.allergens
  );
  if (allergenConflicts.length > 0) {
    throw new CommerceError(
      'ALLERGEN_VIOLATION',
      `Blocked by allergen guardrail: "${dish.name}" (${dish.id}) contains ${allergenConflicts.join(', ')}, which is in your allergen profile.`,
      400
    );
  }

  if (!isDishAllowedForDiet(dish, user.diet)) {
    throw new CommerceError(
      'DIET_VIOLATION',
      `Blocked by diet guardrail: "${dish.name}" (${dish.id}) is ${dish.veg_type}${dish.jain_friendly ? '' : ' (not Jain-friendly)'}, which violates your "${user.diet}" diet.`,
      400
    );
  }
}

export function viewCart(user: UserProfile): CartView {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.dish_id, c.quantity, c.restaurant_id,
              d.name as dish_name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes,
              r.name as restaurant_name, r.lat as rest_lat, r.lng as rest_lng
       FROM cart_items c
       JOIN dishes d ON d.id = c.dish_id
       JOIN restaurants r ON r.id = c.restaurant_id
       WHERE c.user_id = ?
       ORDER BY c.created_at ASC`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      total_items: 0,
      total_amount: 0,
      eta_minutes: null,
      within_budget: true,
      user_budget: user.budget,
    };
  }

  let totalAmount = 0;
  let totalItems = 0;
  let maxPrep = 0;

  const items: CartItemView[] = rows.map((row) => {
    const qty = row.quantity as number;
    const price = row.price as number;
    const lineTotal = qty * price;
    totalAmount += lineTotal;
    totalItems += qty;
    maxPrep = Math.max(maxPrep, row.prep_minutes as number);
    return {
      dish_id: row.dish_id as string,
      dish_name: row.dish_name as string,
      restaurant_id: row.restaurant_id as string,
      restaurant_name: row.restaurant_name as string,
      veg_type: row.veg_type as 'veg' | 'egg' | 'nonveg',
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: row.spice_level as number,
      allergens: JSON.parse((row.allergens as string) || '[]'),
      unit_price: price,
      quantity: qty,
      line_total: lineTotal,
      prep_minutes: row.prep_minutes as number,
    };
  });

  const { travelMinutes } = computeTravelMinutes(
    user.lat,
    user.lng,
    rows[0].rest_lat as number,
    rows[0].rest_lng as number
  );

  return {
    user_id: user.id,
    restaurant_id: rows[0].restaurant_id as string,
    restaurant_name: rows[0].restaurant_name as string,
    items,
    total_items: totalItems,
    total_amount: totalAmount,
    eta_minutes: maxPrep + travelMinutes,
    within_budget: totalAmount <= user.budget,
    user_budget: user.budget,
  };
}

export function clearCart(userId: string): void {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1,
  replaceCart = false
): CartView {
  const db = getDb();

  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(
      user.id,
      dishId
    );
    return viewCart(user);
  }

  const dishRow = db
    .prepare('SELECT * FROM dishes WHERE id = ?')
    .get(dishId) as Record<string, unknown> | undefined;
  if (!dishRow) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish ${dishId} not found`, 404);
  }

  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dishRow.restaurant_id as string) as Record<string, unknown> | undefined;
  if (!restRow) {
    throw new CommerceError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant for dish ${dishId} not found`,
      404
    );
  }

  const dish = mapDishRow(dishRow, user);
  const restaurant = mapRestaurantRow(restRow, user);

  // Code-level M5 guardrails
  validateDishForUser(user, dish, restaurant);

  // Check if cart has items from a different restaurant
  const existingRest = db
    .prepare('SELECT DISTINCT restaurant_id FROM cart_items WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string } | undefined;

  if (existingRest && existingRest.restaurant_id !== restaurant.id) {
    if (replaceCart) {
      clearCart(user.id);
    } else {
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart already contains items from restaurant ${existingRest.restaurant_id}. Clear the cart or pass replace_cart=true to order from ${restaurant.name}.`,
        409
      );
    }
  }

  const existingItem = db
    .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dishId) as { id: string; quantity: number } | undefined;

  if (existingItem) {
    db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(
      existingItem.quantity + quantity,
      existingItem.id
    );
  } else {
    db.prepare(
      `INSERT INTO cart_items (id, user_id, restaurant_id, dish_id, quantity, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `ci_${crypto.randomUUID().slice(0, 12)}`,
      user.id,
      restaurant.id,
      dishId,
      quantity,
      new Date().toISOString()
    );
  }

  return viewCart(user);
}

export function setCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantity: number
): CartView {
  const db = getDb();
  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(
      user.id,
      dishId
    );
    return viewCart(user);
  }

  const existing = db
    .prepare('SELECT id FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dishId) as { id: string } | undefined;

  if (!existing) {
    return addToCart(user, dishId, quantity);
  }

  db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(
    quantity,
    existing.id
  );
  return viewCart(user);
}

export interface PreviewOrderResult {
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItemView[];
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  expires_in_seconds: number;
}

export function previewOrder(user: UserProfile): PreviewOrderResult {
  const db = getDb();
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
  }

  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(cart.restaurant_id) as Record<string, unknown>;
  const restaurant = mapRestaurantRow(restRow, user);

  // Re-validate every item in the cart against M5 guardrails
  for (const item of cart.items) {
    const dishRow = db
      .prepare('SELECT * FROM dishes WHERE id = ?')
      .get(item.dish_id) as Record<string, unknown>;
    const dish = mapDishRow(dishRow, user);
    validateDishForUser(user, dish, restaurant);
  }

  const confirmationId = `conf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const ttlSeconds = 600;
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const requiresHighValue = cart.total_amount > 2000;

  db.prepare(
    `INSERT INTO order_confirmations
      (id, user_id, restaurant_id, items_json, total_amount, eta_minutes, requires_high_value_confirm, expires_at, used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    confirmationId,
    user.id,
    cart.restaurant_id,
    JSON.stringify(cart.items),
    cart.total_amount,
    cart.eta_minutes ?? 25,
    requiresHighValue ? 1 : 0,
    expiresAt,
    new Date().toISOString()
  );

  return {
    confirmation_id: confirmationId,
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name || restaurant.name,
    items: cart.items,
    total_amount: cart.total_amount,
    eta_minutes: cart.eta_minutes ?? 25,
    delivery_address: user.address,
    requires_high_value_confirm: requiresHighValue,
    high_value_threshold: 2000,
    expires_in_seconds: ttlSeconds,
  };
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string,
  highValueConfirmed = false
): OrderView {
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'A valid confirmation_id from preview_order is required to place an order.',
      400
    );
  }

  const db = getDb();
  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?')
    .get(confirmationId.trim(), user.id) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        items_json: string;
        total_amount: number;
        eta_minutes: number;
        requires_high_value_confirm: number;
        expires_at: number;
        used: number;
      }
    | undefined;

  if (!conf) {
    throw new CommerceError(
      'INVALID_CONFIRMATION',
      'Invalid confirmation_id. Call preview_order first to get a valid confirmation_id.',
      400
    );
  }

  if (conf.used) {
    throw new CommerceError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order again.',
      400
    );
  }

  if (Date.now() > conf.expires_at) {
    throw new CommerceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again.',
      400
    );
  }

  if (conf.requires_high_value_confirm && !highValueConfirmed) {
    throw new CommerceError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${conf.total_amount} exceeds ₹2,000. Explicit high-value confirmation (high_value_confirmed=true) is required after asking the user again.`,
      400
    );
  }

  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(conf.restaurant_id) as Record<string, unknown>;
  const restaurant = mapRestaurantRow(restRow, user);

  const items: CartItemView[] = JSON.parse(conf.items_json);
  for (const item of items) {
    const dishRow = db
      .prepare('SELECT * FROM dishes WHERE id = ?')
      .get(item.dish_id) as Record<string, unknown>;
    const dish = mapDishRow(dishRow, user);
    validateDishForUser(user, dish, restaurant);
  }

  const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE order_confirmations SET used = 1 WHERE id = ?').run(
      conf.id
    );
    db.prepare(
      `INSERT INTO orders
        (id, user_id, restaurant_id, restaurant_name, items_json, total_amount, eta_minutes, delivery_address, status, confirmation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?)`
    ).run(
      orderId,
      user.id,
      restaurant.id,
      restaurant.name,
      conf.items_json,
      conf.total_amount,
      conf.eta_minutes,
      user.address,
      conf.id,
      now,
      now
    );
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = getOrderById(user, orderId);
  orderEvents.emit('status', { userId: user.id, order });
  return order;
}

export function getOrderById(user: UserProfile, orderId: string): OrderView {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new CommerceError(
      'ORDER_NOT_FOUND',
      `Order ${orderId} not found for this user.`,
      404
    );
  }
  return {
    id: row.id as string,
    user_id: row.user_id as string,
    restaurant_id: row.restaurant_id as string,
    restaurant_name: row.restaurant_name as string,
    items: JSON.parse((row.items_json as string) || '[]'),
    total_amount: row.total_amount as number,
    eta_minutes: row.eta_minutes as number,
    delivery_address: row.delivery_address as string,
    status: row.status as OrderStatus,
    confirmation_id: row.confirmation_id as string,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

export function listOrders(user: UserProfile, limit = 10): OrderView[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(user.id, limit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: row.id as string,
    user_id: row.user_id as string,
    restaurant_id: row.restaurant_id as string,
    restaurant_name: row.restaurant_name as string,
    items: JSON.parse((row.items_json as string) || '[]'),
    total_amount: row.total_amount as number,
    eta_minutes: row.eta_minutes as number,
    delivery_address: row.delivery_address as string,
    status: row.status as OrderStatus,
    confirmation_id: row.confirmation_id as string,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }));
}

export function cancelOrder(user: UserProfile, orderId: string): OrderView {
  const db = getDb();
  const order = getOrderById(user, orderId);
  if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
    throw new CommerceError(
      'CANNOT_CANCEL_ORDER',
      `Order ${orderId} is currently ${order.status} and can no longer be cancelled.`,
      400
    );
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ? AND user_id = ?`
  ).run(now, orderId, user.id);

  const updated = getOrderById(user, orderId);
  orderEvents.emit('status', { userId: user.id, order: updated });
  return updated;
}
