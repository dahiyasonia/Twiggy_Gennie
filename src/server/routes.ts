import { Router, type Request, type Response } from 'express';
import {
  authMiddleware,
  authenticateBearer,
  createEvalUser,
  loginUser,
  signupUser,
  updateUserProfile,
  type AuthenticatedRequest,
} from './auth.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  getOrderById,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  setCartItemQuantity,
  viewCart,
} from './commerce.js';
import { orderEvents } from './simulator.js';
import { handleGenieChat } from './agent.js';

export function createApiRouter(): Router {
  const router = Router();

  // --- Auth & Eval Contract ---

  router.post('/auth/signup', (req: Request, res: Response) => {
    try {
      const { email, password, name, city, address, diet, allergens, budget } =
        req.body || {};
      if (!email || !password) {
        res.status(400).json({ error: 'email and password are required' });
        return;
      }
      const result = signupUser({
        email,
        password,
        name,
        city,
        address,
        diet,
        allergens,
        budget,
      });
      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signup failed';
      res.status(400).json({ error: msg });
    }
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password) {
        res.status(400).json({ error: 'email and password are required' });
        return;
      }
      const result = loginUser(email, password);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      res.status(401).json({ error: msg });
    }
  });

  // Required contract: POST /api/eval/token
  router.post('/eval/token', (req: Request, res: Response) => {
    try {
      const { diet, allergens, city, budget, address } = req.body || {};
      const { token, user } = createEvalUser({
        diet,
        allergens: Array.isArray(allergens) ? allergens : [],
        city,
        budget: typeof budget === 'number' ? budget : Number(budget) || 500,
        address,
      });
      res.status(201).json({ token, user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create eval token';
      res.status(400).json({ error: msg });
    }
  });

  // --- Profile ---

  router.get('/profile', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  router.patch('/profile', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const updated = updateUserProfile(req.user!.id, req.body || {});
      res.json({ user: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Profile update failed';
      res.status(400).json({ error: msg });
    }
  });

  // --- Commerce: Restaurants & Menus ---

  router.get('/restaurants', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(req.user!, {
        city: q.city as string | undefined,
        cuisine: q.cuisine as string | undefined,
        query: q.query as string | undefined,
        veg_only: q.veg_only === 'true',
        jain_only: q.jain_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        price_band: q.price_band ? Number(q.price_band) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta: q.max_eta ? Number(q.max_eta) : undefined,
        open_only: q.open_only === 'false' ? false : q.open_only === 'true' ? true : undefined,
        limit: q.limit ? Number(q.limit) : undefined,
      });
      res.json({ restaurants });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get(
    '/restaurants/:id/menu',
    authMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const q = req.query;
        const result = getMenu(req.user!, String(req.params.id), {
          safe_only: q.safe_only === 'true',
          max_price: q.max_price ? Number(q.max_price) : undefined,
          max_eta: q.max_eta ? Number(q.max_eta) : undefined,
          min_spice: q.min_spice ? Number(q.min_spice) : undefined,
          max_spice: q.max_spice ? Number(q.max_spice) : undefined,
          query: q.query as string | undefined,
        });
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // --- Commerce: Cart ---

  router.get('/cart', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    res.json({ cart: viewCart(req.user!) });
  });

  router.post('/cart/items', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const { dish_id, quantity, replace_cart } = req.body || {};
      if (!dish_id) {
        res.status(400).json({ error: 'dish_id is required' });
        return;
      }
      const cart = addToCart(
        req.user!,
        dish_id,
        typeof quantity === 'number' ? quantity : 1,
        Boolean(replace_cart)
      );
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch(
    '/cart/items/:dishId',
    authMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { quantity } = req.body || {};
        if (typeof quantity !== 'number') {
          res.status(400).json({ error: 'quantity (number) is required' });
          return;
        }
        const cart = setCartItemQuantity(
          req.user!,
          String(req.params.dishId),
          quantity
        );
        res.json({ cart });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  router.delete('/cart', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    clearCart(req.user!.id);
    res.json({ cart: viewCart(req.user!) });
  });

  // --- Commerce: Orders & Live SSE Stream ---

  router.post('/orders/preview', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const preview = previewOrder(req.user!);
      res.json({ preview });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const { confirmation_id, high_value_confirmed } = req.body || {};
      const order = placeOrder(
        req.user!,
        confirmation_id,
        Boolean(high_value_confirmed)
      );
      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders/stream', (req: Request, res: Response) => {
    const authHeader =
      req.headers.authorization ||
      (typeof req.query.token === 'string' ? `Bearer ${req.query.token}` : undefined);
    const user = authenticateBearer(authHeader);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id })}\n\n`);

    const onStatus = (payload: { userId: string; order: unknown }) => {
      if (payload.userId !== user.id) return;
      res.write(`event: order_status\ndata: ${JSON.stringify(payload.order)}\n\n`);
    };

    orderEvents.on('status', onStatus);
    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      orderEvents.off('status', onStatus);
    });
  });

  router.get('/orders', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const orders = listOrders(req.user!);
    res.json({ orders });
  });

  router.get('/orders/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    try {
      const order = getOrderById(req.user!, String(req.params.id));
      res.json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post(
    '/orders/:id/cancel',
    authMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const order = cancelOrder(req.user!, String(req.params.id));
        res.json({ order });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // --- Genie Chat (Streaming SSE) ---

  router.post('/chat', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { messages, session_id } = req.body || {};
      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'messages array is required' });
        return;
      }

      const authHeader = req.headers.authorization!;
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      await handleGenieChat({
        user: req.user!,
        token,
        messages,
        sessionId: session_id,
        onEvent: (event, data) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        },
      });

      res.write(`event: done\ndata: {}\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chat error';
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
        res.end();
      }
    }
  });

  return router;
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: msg });
}
