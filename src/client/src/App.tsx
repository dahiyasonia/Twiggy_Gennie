import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  LogOut,
  MapPin,
  Mic,
  MicOff,
  Minus,
  Package,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  User as UserIcon,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';

type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: DietType;
  allergens: string[];
  budget: number;
}

interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  unit_price: number;
  quantity: number;
  line_total: number;
}

interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  total_items: number;
  total_amount: number;
  eta_minutes: number | null;
  within_budget: boolean;
  user_budget: number;
}

interface OrderView {
  id: string;
  restaurant_name: string;
  items: CartItem[];
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  created_at: string;
}

interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  is_open: boolean;
  price_band: number;
  estimated_eta_minutes?: number;
}

interface Dish {
  id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  eta_minutes?: number;
  rating: number;
  safe_for_user?: boolean;
  blocked_reasons?: string[];
}

interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
  durationMs?: number;
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'system_status';
  content: string;
  toolTraces?: ToolTrace[];
}

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALL_ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'shellfish', 'soy', 'egg'];
const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

const SHOWCASE_PHOTOS = [
  {
    src: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=700&q=80',
    caption: 'Artisanal Biryani',
  },
  {
    src: 'https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=700&q=80',
    caption: 'Crisp South Indian',
  },
  {
    src: 'https://images.unsplash.com/photo-1565557623262-b51c2513a641?auto=format&fit=crop&w=700&q=80',
    caption: 'Slow-Simmered Curries',
  },
  {
    src: 'https://images.unsplash.com/photo-1551024506-0bccd828d307?auto=format&fit=crop&w=700&q=80',
    caption: 'Handcrafted Desserts',
  },
];

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('twiggy_token'));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authError, setAuthError] = useState('');

  // Auth form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('Indiranagar, Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);

  // Main UI state
  const [activeTab, setActiveTab] = useState<'chat' | 'browse'>('chat');
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);

  // Chat state
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Welcome to Twiggy Genie. Tell me what you are craving in English or Hinglish — I will curate safe dishes tailored to your dietary profile and allergens.',
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  // Browse state
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<Dish[]>([]);
  const [browseError, setBrowseError] = useState('');

  const apiFetch = async (url: string, opts: RequestInit = {}) => {
    const res = await fetch(url, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.headers || {}),
      },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Request failed');
    }
    return data;
  };

  useEffect(() => {
    if (!token) return;
    localStorage.setItem('twiggy_token', token);
    (async () => {
      try {
        const [prof, cartRes, ordRes, restRes] = await Promise.all([
          apiFetch('/api/profile'),
          apiFetch('/api/cart'),
          apiFetch('/api/orders'),
          apiFetch('/api/restaurants?limit=30'),
        ]);
        setUser(prof.user);
        setCart(cartRes.cart);
        setOrders(ordRes.orders);
        setRestaurants(restRes.restaurants);
      } catch {
        setToken(null);
        localStorage.removeItem('twiggy_token');
      }
    })();
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('order_status', (e) => {
      const updatedOrder: OrderView = JSON.parse((e as MessageEvent).data);
      setOrders((prev) => {
        const exists = prev.some((o) => o.id === updatedOrder.id);
        if (exists) {
          return prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o));
        }
        return [updatedOrder, ...prev];
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `status-${updatedOrder.id}-${updatedOrder.status}-${Date.now()}`,
          role: 'system_status',
          content: `Live Order Update (${updatedOrder.id} · ${updatedOrder.restaurant_name}): ${updatedOrder.status}`,
        },
      ]);
    });
    return () => es.close();
  }, [token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body =
        authMode === 'login'
          ? { email, password }
          : { email, password, name, city, address, diet, allergens, budget };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed');
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Auth failed');
    }
  };

  const handleQuickDemo = async () => {
    setAuthError('');
    try {
      const res = await fetch('/api/eval/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet,
          allergens,
          city,
          budget,
          address: address || `Central ${city}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed');
    }
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    localStorage.removeItem('twiggy_token');
  };

  const speakText = (text: string) => {
    if (!voiceEnabled || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[*#`]/g, ''));
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  const startVoiceInput = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Speech recognition is not supported in this browser.');
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new (SpeechRec as any)();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setIsListening(true);
    rec.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = event.results[0][0].transcript;
      setInputText(transcript);
      setIsListening(false);
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);
    rec.start();
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    if (!text || isStreaming || !token) return;

    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const assistantId = `a-${Date.now()}`;
    const assistantMsg: ChatMsg = {
      id: assistantId,
      role: 'assistant',
      content: '',
      toolTraces: [],
    };

    const historyPayload = [...messages, userMsg]
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    if (!overrideText) setInputText('');
    setIsStreaming(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ messages: historyPayload }),
      });

      if (!res.ok || !res.body) {
        throw new Error('Failed to connect to Genie');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalReply = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          let eventType = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (eventType === 'tool_call') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      toolTraces: [
                        ...(m.toolTraces || []),
                        { name: payload.name, args: payload.args },
                      ],
                    }
                  : m
              )
            );
          } else if (eventType === 'tool_result') {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const traces = [...(m.toolTraces || [])];
                const idx = traces.findLastIndex((t) => t.name === payload.name && t.result === undefined);
                if (idx >= 0) {
                  traces[idx] = {
                    ...traces[idx],
                    result: payload.result,
                    isError: payload.isError,
                    durationMs: payload.durationMs,
                  };
                }
                return { ...m, toolTraces: traces };
              })
            );
            if (payload.name === 'place_order' && !payload.isError) {
              const ordRes = await apiFetch('/api/orders');
              setOrders(ordRes.orders);
            }
          } else if (eventType === 'cart_update') {
            setCart(payload.cart);
          } else if (eventType === 'text_delta') {
            finalReply += payload.text;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: finalReply } : m
              )
            );
          } else if (eventType === 'error') {
            finalReply = `Error: ${payload.error}`;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: finalReply } : m
              )
            );
          }
        }
      }

      if (finalReply) speakText(finalReply);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: `Sorry, something went wrong: ${err instanceof Error ? err.message : 'Error'}`,
              }
            : m
        )
      );
    } finally {
      setIsStreaming(false);
    }
  };

  const searchBrowse = async () => {
    setBrowseError('');
    try {
      const res = await apiFetch(
        `/api/restaurants?query=${encodeURIComponent(searchQuery)}&limit=30`
      );
      setRestaurants(res.restaurants);
      setSelectedRestaurant(null);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Search failed');
    }
  };

  const openMenu = async (r: Restaurant) => {
    setBrowseError('');
    try {
      const res = await apiFetch(`/api/restaurants/${r.id}/menu`);
      setSelectedRestaurant(res.restaurant);
      setMenuDishes(res.dishes);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Failed to load menu');
    }
  };

  const handleAddToCart = async (dishId: string, quantity = 1) => {
    setBrowseError('');
    try {
      const res = await apiFetch('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dish_id: dishId, quantity }),
      });
      setCart(res.cart);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Cannot add item');
    }
  };

  const handleSetQty = async (dishId: string, quantity: number) => {
    try {
      const res = await apiFetch(`/api/cart/items/${dishId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      setCart(res.cart);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleQuickCheckout = async () => {
    try {
      const { preview } = await apiFetch('/api/orders/preview', { method: 'POST' });
      let highValueConfirmed = false;
      if (preview.requires_high_value_confirm) {
        const ok = window.confirm(
          `High-Value Order Warning: Total is ₹${preview.total_amount} (above ₹2,000). Confirm again to place order?`
        );
        if (!ok) return;
        highValueConfirmed = true;
      } else {
        const ok = window.confirm(
          `Place order from ${preview.restaurant_name} for ₹${preview.total_amount} (ETA ~${preview.eta_minutes} min)?`
        );
        if (!ok) return;
      }
      const { order } = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: highValueConfirmed,
        }),
      });
      setOrders((prev) => [order, ...prev]);
      const cartRes = await apiFetch('/api/cart');
      setCart(cartRes.cart);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Checkout failed');
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const { order } = await apiFetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
      });
      setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Cannot cancel');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    try {
      const res = await apiFetch('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          city: user.city,
          address: user.address,
          diet: user.diet,
          allergens: user.allergens,
          budget: user.budget,
        }),
      });
      setUser(res.user);
      setShowProfileModal(false);
      const restRes = await apiFetch('/api/restaurants?limit=30');
      setRestaurants(restRes.restaurants);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update profile');
    }
  };

  // --- Editorial Auth Screen ---
  if (!token || !user) {
    return (
      <div className="min-h-screen editorial-hero-bg flex flex-col justify-between">
        <header className="max-w-6xl w-full mx-auto px-6 py-6 flex items-center justify-between border-b border-[#D8CFC2]/70">
          <span className="text-[11px] uppercase tracking-[0.22em] text-[#7A7067]">
            6 CITIES · 120 KITCHENS
          </span>
          <span className="font-serif text-3xl tracking-tight text-[#1E1B18]">
            twiggy genie
          </span>
          <span className="text-[11px] uppercase tracking-[0.22em] text-[#7A7067]">
            MCP CONCIERGE
          </span>
        </header>

        <main className="max-w-5xl w-full mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-5">
            <p className="text-[11px] uppercase tracking-[0.25em] text-[#C86D51] font-semibold">
              Curated Dining · Zero Compromise
            </p>
            <h1 className="font-serif text-5xl sm:text-6xl leading-[1.03] text-[#1E1B18] font-normal">
              OUTSTANDING
              <br />
              INDIAN
              <br />
              CUISINE
            </h1>
            <p className="text-sm text-[#5C534A] leading-relaxed max-w-md">
              We pair India&apos;s finest kitchens with an AI concierge over MCP—strictly guarding your diet, allergens, and budget on every order.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-2">
              {SHOWCASE_PHOTOS.slice(0, 2).map((p) => (
                <div key={p.caption} className="overflow-hidden rounded-2xl border border-[#D8CFC2] bg-[#FAF7F2]">
                  <img src={p.src} alt={p.caption} className="w-full h-28 object-cover" />
                  <div className="px-3 py-1.5 text-[11px] uppercase tracking-[0.15em] text-[#5C534A]">
                    {p.caption}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-[#FAF7F2]/95 border border-[#D8CFC2] rounded-3xl p-7 shadow-xl shadow-[#1E1B18]/5">
              <div className="flex gap-2 mb-6 p-1 rounded-full bg-[#EFE9DF] border border-[#D8CFC2]">
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={`flex-1 py-2 text-xs uppercase tracking-[0.15em] rounded-full font-medium transition ${
                    authMode === 'login'
                      ? 'bg-[#1E1B18] text-[#FAF7F2]'
                      : 'text-[#7A7067] hover:text-[#1E1B18]'
                  }`}
                >
                  Log In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('signup')}
                  className={`flex-1 py-2 text-xs uppercase tracking-[0.15em] rounded-full font-medium transition ${
                    authMode === 'signup'
                      ? 'bg-[#1E1B18] text-[#FAF7F2]'
                      : 'text-[#7A7067] hover:text-[#1E1B18]'
                  }`}
                >
                  Reserve Profile
                </button>
              </div>

              {authError && (
                <div className="mb-4 p-3 rounded-xl bg-[#C86D51]/10 border border-[#C86D51]/30 text-[#9E472D] text-xs">
                  {authError}
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {authMode === 'signup' && (
                  <input
                    type="text"
                    placeholder="Full Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18] focus:outline-none focus:border-[#1E1B18]"
                  />
                )}
                <input
                  type="email"
                  required
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18] focus:outline-none focus:border-[#1E1B18]"
                />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18] focus:outline-none focus:border-[#1E1B18]"
                />

                {authMode === 'signup' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18]"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <select
                        value={diet}
                        onChange={(e) => setDiet(e.target.value as DietType)}
                        className="px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18]"
                      >
                        <option value="veg">Veg</option>
                        <option value="jain">Jain</option>
                        <option value="eggetarian">Eggetarian</option>
                        <option value="nonveg">Non-Veg</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      placeholder="Delivery Address"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm text-[#1E1B18]"
                    />
                    <div className="pt-1">
                      <label className="text-[11px] uppercase tracking-[0.15em] text-[#7A7067] block mb-1.5">
                        Allergens
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_ALLERGENS.map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() =>
                              setAllergens((prev) =>
                                prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
                              )
                            }
                            className={`px-3 py-1 rounded-full text-xs border transition ${
                              allergens.includes(a)
                                ? 'bg-[#C86D51] border-[#C86D51] text-white'
                                : 'bg-[#F5F0E8] border-[#D8CFC2] text-[#5C534A]'
                            }`}
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  className="w-full py-3 rounded-full bg-[#1E1B18] hover:bg-[#35302B] text-[#FAF7F2] text-xs uppercase tracking-[0.2em] font-semibold transition"
                >
                  {authMode === 'login' ? 'Enter Dining Room' : 'Create Profile'}
                </button>
              </form>

              <div className="mt-5 pt-5 border-t border-[#E4DDD3]">
                <button
                  type="button"
                  onClick={handleQuickDemo}
                  className="w-full py-2.5 rounded-full border border-[#1E1B18] text-[#1E1B18] hover:bg-[#1E1B18] hover:text-[#FAF7F2] text-xs uppercase tracking-[0.16em] font-medium transition flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Instant Demo ({city} · {diet})
                </button>
              </div>
            </div>
          </div>
        </main>

        <footer className="max-w-6xl w-full mx-auto px-6 py-4 text-center text-[11px] uppercase tracking-[0.2em] text-[#7A7067] border-t border-[#D8CFC2]/60">
          Streamable HTTP MCP · Real-Time Order Simulator · Code-Level Guardrails
        </footer>
      </div>
    );
  }

  // --- Main Editorial Workspace ---
  return (
    <div className="min-h-screen bg-[#F5F0E8] text-[#1E1B18] flex flex-col">
      {/* Top Editorial Nav */}
      <header className="sticky top-0 z-30 bg-[#FAF7F2]/90 backdrop-blur border-b border-[#D8CFC2]">
        <div className="max-w-7xl mx-auto px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.18em] text-[#7A7067]">
            <button
              onClick={() => setShowProfileModal(true)}
              className="flex items-center gap-1.5 hover:text-[#1E1B18] transition"
            >
              <MapPin className="w-3.5 h-3.5 text-[#C86D51]" />
              <span className="font-semibold text-[#1E1B18]">{user.city}</span>
            </button>
            <span className="hidden sm:inline text-[#D8CFC2]">|</span>
            <span className="hidden sm:inline px-2.5 py-0.5 rounded-full bg-[#4A6B53]/15 text-[#4A6B53] font-semibold">
              {user.diet}
            </span>
            {user.allergens.length > 0 && (
              <span className="hidden md:inline px-2.5 py-0.5 rounded-full bg-[#C86D51]/15 text-[#9E472D] font-medium">
                No {user.allergens.join(', ')}
              </span>
            )}
          </div>

          <div className="font-serif text-3xl tracking-tight text-[#1E1B18] select-none">
            twiggy genie
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-full border border-[#D8CFC2] bg-[#F5F0E8] p-0.5">
              <button
                onClick={() => setActiveTab('chat')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] uppercase tracking-[0.15em] font-medium transition ${
                  activeTab === 'chat'
                    ? 'bg-[#1E1B18] text-[#FAF7F2]'
                    : 'text-[#7A7067] hover:text-[#1E1B18]'
                }`}
              >
                Concierge
              </button>
              <button
                onClick={() => setActiveTab('browse')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] uppercase tracking-[0.15em] font-medium transition ${
                  activeTab === 'browse'
                    ? 'bg-[#1E1B18] text-[#FAF7F2]'
                    : 'text-[#7A7067] hover:text-[#1E1B18]'
                }`}
              >
                Menu
              </button>
            </div>
            <button
              onClick={() => setShowProfileModal(true)}
              className="p-2 rounded-full border border-[#D8CFC2] bg-[#FAF7F2] hover:bg-[#EFE9DF] text-[#1E1B18]"
              title="Profile & Guardrails"
            >
              <UserIcon className="w-4 h-4" />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-full border border-[#D8CFC2] bg-[#FAF7F2] hover:bg-[#C86D51]/15 text-[#7A7067] hover:text-[#9E472D]"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Editorial Hero Banner + Food Gallery Strip */}
      <section className="editorial-hero-bg border-b border-[#D8CFC2]">
        <div className="max-w-7xl mx-auto px-5 py-8 text-center">
          <p className="text-[11px] uppercase tracking-[0.26em] text-[#7A7067] mb-2">
            AI Culinary Concierge · {user.city}
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl font-normal tracking-tight text-[#1E1B18]">
            CURATED FLAVOURS, DELIVERED SAFELY
          </h1>
          <p className="text-xs sm:text-sm text-[#5C534A] max-w-xl mx-auto mt-2">
            Ask Genie in natural English or Hinglish, inspect live MCP tool calls, or explore 120 handpicked kitchens below.
          </p>
          <div className="mt-4 flex justify-center gap-3">
            <button
              onClick={() => {
                setActiveTab('chat');
                workspaceRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-5 py-2 rounded-full border border-[#1E1B18] text-[11px] uppercase tracking-[0.18em] font-medium hover:bg-[#1E1B18] hover:text-[#FAF7F2] transition"
            >
              Order with Genie
            </button>
            <button
              onClick={() => {
                setActiveTab('browse');
                workspaceRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-5 py-2 rounded-full bg-[#1E1B18] text-[#FAF7F2] text-[11px] uppercase tracking-[0.18em] font-medium hover:bg-[#35302B] transition"
            >
              Explore Kitchens
            </button>
          </div>

          {/* Horizontal Food Showcase Strip */}
          <div className="mt-7 grid grid-cols-2 md:grid-cols-4 gap-3">
            {SHOWCASE_PHOTOS.map((photo) => (
              <div
                key={photo.caption}
                className="group relative overflow-hidden rounded-2xl border border-[#D8CFC2] bg-[#FAF7F2] shadow-sm"
              >
                <img
                  src={photo.src}
                  alt={photo.caption}
                  className="w-full h-28 sm:h-32 object-cover group-hover:scale-105 transition duration-500"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1E1B18]/75 to-transparent px-3 py-2 text-left">
                  <span className="text-[11px] uppercase tracking-[0.14em] text-[#FAF7F2] font-medium">
                    {photo.caption}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Main Workspace */}
      <main
        ref={workspaceRef}
        className="flex-1 max-w-7xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 p-5"
      >
        {/* Left: Genie Concierge or Kitchen Browser (8 cols) */}
        <section className="lg:col-span-8 flex flex-col bg-[#FAF7F2] border border-[#D8CFC2] rounded-3xl overflow-hidden shadow-sm h-[680px]">
          {activeTab === 'chat' ? (
            <div
              className="flex-1 flex flex-col overflow-hidden relative"
              style={{
                background:
                  'radial-gradient(circle at 12% 15%, rgba(244, 214, 206, 0.5) 0%, transparent 45%), radial-gradient(circle at 88% 85%, rgba(245, 198, 120, 0.35) 0%, transparent 50%), #FAF7F2',
              }}
            >
              {/* Modern Concierge Header */}
              <div className="px-5 py-3.5 border-b border-[#E4DDD3]/80 flex items-center justify-between gap-2 bg-white/60 backdrop-blur-sm">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#F5A623] to-[#C86D51] flex items-center justify-center text-white shadow-sm">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1E1B18] leading-tight">
                      Food Chat · Personal Concierge
                    </div>
                    <div className="text-[10px] uppercase tracking-[0.14em] text-[#7A7067]">
                      Gemini 3.5 Flash Lite · MCP Tools
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceModalOpen(true);
                      startVoiceInput();
                    }}
                    className="px-3 py-1.5 rounded-full bg-[#F5A623]/15 hover:bg-[#F5A623]/25 text-[#B56B00] border border-[#F5A623]/40 text-xs font-medium flex items-center gap-1.5 transition"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    Voice Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoiceEnabled((v) => !v)}
                    className={`p-2 rounded-full border transition ${
                      voiceEnabled
                        ? 'bg-[#F5A623] border-[#F5A623] text-white'
                        : 'bg-white/80 border-[#D8CFC2] text-[#7A7067]'
                    }`}
                    title="Toggle Voice Output"
                  >
                    {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Voice Chat Overlay (Screen 3 from inspiration) */}
              {voiceModalOpen && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-between p-6 bg-gradient-to-b from-[#FDF5F2] via-[#FAF7F2] to-[#FBF0DB]">
                  <div className="w-full flex justify-between items-center">
                    <button
                      type="button"
                      onClick={() => setVoiceModalOpen(false)}
                      className="p-2 rounded-full bg-white border border-[#D8CFC2] text-[#5C534A] hover:text-[#1E1B18]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <div className="text-center">
                      <div className="font-serif text-xl text-[#1E1B18]">Voice Chat</div>
                      <div className="text-[11px] text-[#7A7067]">AI Personal Ordering</div>
                    </div>
                    <div className="w-8" />
                  </div>

                  <div className="flex flex-col items-center gap-6 my-auto">
                    <div className="relative flex items-center justify-center">
                      <div
                        className={`absolute w-44 h-44 rounded-full bg-[#F5A623]/15 ${
                          isListening ? 'animate-ping' : ''
                        }`}
                      />
                      <div className="absolute w-36 h-36 rounded-full bg-[#F5A623]/20" />
                      <div className="relative w-28 h-28 rounded-full bg-white border-2 border-[#F5A623] shadow-xl shadow-[#F5A623]/25 flex items-center justify-center gap-1">
                        {[16, 28, 40, 24, 34, 18].map((h, idx) => (
                          <span
                            key={idx}
                            className={`w-1 rounded-full bg-[#F5A623] transition-all ${
                              isListening ? 'animate-pulse' : ''
                            }`}
                            style={{ height: `${h}px` }}
                          />
                        ))}
                        <Sparkles className="w-4 h-4 text-[#F5A623] absolute -top-1 -right-1 bg-white rounded-full p-0.5" />
                      </div>
                    </div>
                    <div className="text-center space-y-1">
                      <p className="text-sm font-medium text-[#1E1B18]">
                        {isListening ? 'AI is Listening...' : inputText ? `"${inputText}"` : 'Tap microphone to speak'}
                      </p>
                      <p className="text-xs text-[#7A7067]">
                        Supports English &amp; Hinglish
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={startVoiceInput}
                      className={`p-4 rounded-full shadow-lg transition ${
                        isListening
                          ? 'bg-[#C86D51] text-white animate-pulse'
                          : 'bg-[#F5A623] hover:bg-[#E09212] text-white'
                      }`}
                    >
                      {isListening ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                    </button>
                    {inputText.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setVoiceModalOpen(false);
                          void sendMessage(inputText);
                        }}
                        className="px-5 py-3 rounded-full bg-[#1E1B18] text-white text-xs uppercase tracking-[0.14em] font-semibold"
                      >
                        Send to Genie
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Chat Messages or Hero Concierge Greeting */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {messages.length === 1 && (
                  <div className="py-4 flex flex-col items-center text-center space-y-4">
                    <p className="text-xs text-[#7A7067]">Personal AI Concierge</p>
                    <h2 className="font-serif text-3xl text-[#1E1B18] leading-tight">
                      I&apos;m Your Personal
                      <br />
                      Food Concierge.
                    </h2>
                    <p className="text-xs text-[#5C534A] max-w-xs">
                      Tell me what you&apos;re craving — I&apos;ll handle restaurants, allergens, diet guardrails, and live tracking.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceModalOpen(true);
                        startVoiceInput();
                      }}
                      className="relative w-24 h-24 rounded-full bg-white border-2 border-[#F5A623] shadow-lg shadow-[#F5A623]/20 flex items-center justify-center gap-1 hover:scale-105 transition"
                      title="Start Voice Chat"
                    >
                      {[14, 24, 34, 20, 28, 14].map((h, idx) => (
                        <span
                          key={idx}
                          className="w-1 rounded-full bg-[#F5A623]"
                          style={{ height: `${h}px` }}
                        />
                      ))}
                      <Sparkles className="w-4 h-4 text-[#F5A623] absolute top-1 right-1" />
                    </button>
                    <div className="pt-2 w-full max-w-lg">
                      <p className="text-[11px] font-semibold text-[#5C534A] mb-2">
                        Quick Suggestions
                      </p>
                      <div className="flex flex-wrap justify-center gap-2">
                        {[
                          'Spicy veg under ₹300 in 30 mins',
                          'Light Jain lunch',
                          'Something nice',
                          'Kuch tasty aur veg mangwao',
                        ].map((q) => (
                          <button
                            key={q}
                            onClick={() => sendMessage(q)}
                            disabled={isStreaming}
                            className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-[#F5A623] hover:text-white text-[#1E1B18] border border-[#E4DDD3] shadow-sm transition text-xs font-medium"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex items-end gap-2.5 ${
                      m.role === 'user'
                        ? 'justify-end'
                        : m.role === 'system_status'
                        ? 'justify-center'
                        : 'justify-start'
                    }`}
                  >
                    {m.role === 'assistant' && (
                      <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#F5A623] to-[#C86D51] flex items-center justify-center text-white shrink-0 shadow-sm">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                    )}

                    {m.role === 'system_status' ? (
                      <div className="px-4 py-1.5 rounded-full bg-[#4A6B53]/12 border border-[#4A6B53]/30 text-[#4A6B53] text-xs flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5" />
                        <span>{m.content}</span>
                      </div>
                    ) : (
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                          m.role === 'user'
                            ? 'bg-[#F5A623] text-white rounded-br-sm font-medium'
                            : 'bg-white/95 border border-[#EFE5D8] text-[#1E1B18] rounded-bl-sm'
                        }`}
                      >
                        {m.role === 'assistant' && m.toolTraces && m.toolTraces.length > 0 && (
                          <details className="mb-2.5 bg-[#FAF7F2] border border-[#E4DDD3] rounded-xl p-2.5 text-xs">
                            <summary className="cursor-pointer font-medium text-[#C86D51] flex items-center gap-1.5">
                              <Wrench className="w-3.5 h-3.5" />
                              MCP Tool Trace ({m.toolTraces.length})
                            </summary>
                            <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto">
                              {m.toolTraces.map((t, idx) => (
                                <div
                                  key={idx}
                                  className={`p-2 rounded-lg border ${
                                    t.isError
                                      ? 'bg-[#C86D51]/10 border-[#C86D51]/40 text-[#9E472D]'
                                      : 'bg-white border-[#E4DDD3] text-[#5C534A]'
                                  }`}
                                >
                                  <div className="flex justify-between font-mono text-[11px]">
                                    <span className="font-semibold text-[#1E1B18]">{t.name}</span>
                                    {t.durationMs !== undefined && (
                                      <span className="text-[#7A7067]">{t.durationMs}ms</span>
                                    )}
                                  </div>
                                  <div className="font-mono text-[10px] text-[#7A7067] truncate">
                                    args: {JSON.stringify(t.args)}
                                  </div>
                                  {t.isError && (
                                    <div className="mt-1 text-[11px] text-[#9E472D]">
                                      Blocked: {JSON.stringify(t.result)}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        {m.role === 'assistant' ? (
                          m.content ? (
                            <div className="prose-chat space-y-2 text-[13.5px] leading-relaxed">
                              <ReactMarkdown
                                components={{
                                  p: ({ children }) => <p className="mb-1.5 last:mb-0">{children}</p>,
                                  ul: ({ children }) => (
                                    <ul className="list-disc pl-4 space-y-1 my-1.5">{children}</ul>
                                  ),
                                  ol: ({ children }) => (
                                    <ol className="list-decimal pl-4 space-y-1 my-1.5">{children}</ol>
                                  ),
                                  li: ({ children }) => <li className="leading-snug">{children}</li>,
                                  strong: ({ children }) => (
                                    <strong className="font-semibold text-[#1E1B18]">{children}</strong>
                                  ),
                                  code: ({ children }) => (
                                    <code className="px-1.5 py-0.5 rounded bg-[#F5F0E8] text-[#9E472D] font-mono text-xs">
                                      {children}
                                    </code>
                                  ),
                                  h1: ({ children }) => (
                                    <h3 className="font-serif text-lg font-semibold mt-2">{children}</h3>
                                  ),
                                  h2: ({ children }) => (
                                    <h3 className="font-serif text-base font-semibold mt-2">{children}</h3>
                                  ),
                                  h3: ({ children }) => (
                                    <h4 className="font-semibold text-sm mt-1.5">{children}</h4>
                                  ),
                                }}
                              >
                                {m.content}
                              </ReactMarkdown>
                            </div>
                          ) : (
                            <span className="text-[#7A7067] italic text-xs">
                              {isStreaming ? 'Curating your options...' : ''}
                            </span>
                          )
                        ) : (
                          <div className="whitespace-pre-wrap">{m.content}</div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Floating Pill Chat Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="p-3.5 border-t border-[#E4DDD3]/70 bg-white/70 backdrop-blur-sm"
              >
                <div className="flex items-center gap-2 bg-white border border-[#D8CFC2] rounded-full px-3 py-1.5 shadow-sm focus-within:border-[#F5A623] transition">
                  <Sparkles className="w-4 h-4 text-[#F5A623] ml-1 shrink-0" />
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="What do you want?"
                    className="flex-1 bg-transparent py-1.5 text-sm text-[#1E1B18] placeholder:text-[#9A8F84] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={startVoiceInput}
                    className={`p-2 rounded-full transition ${
                      isListening
                        ? 'bg-[#C86D51] text-white animate-pulse'
                        : 'text-[#7A7067] hover:text-[#1E1B18] hover:bg-[#F5F0E8]'
                    }`}
                    title="Voice ordering"
                  >
                    {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <button
                    type="submit"
                    disabled={isStreaming || !inputText.trim()}
                    className="w-9 h-9 rounded-full bg-[#F5A623] hover:bg-[#E09212] disabled:opacity-40 text-white flex items-center justify-center shadow-sm transition shrink-0"
                    title="Send"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </form>
            </div>
          ) : (
            /* Browse Restaurants & Menus */
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="p-4 border-b border-[#E4DDD3] flex gap-2 bg-[#F5F0E8]/60">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#7A7067] absolute left-3.5 top-3" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && searchBrowse()}
                    placeholder={`Search kitchens or dishes in ${user.city}...`}
                    className="w-full pl-10 pr-4 py-2 rounded-full bg-[#FAF7F2] border border-[#D8CFC2] text-sm text-[#1E1B18] focus:outline-none focus:border-[#1E1B18]"
                  />
                </div>
                <button
                  onClick={searchBrowse}
                  className="px-5 py-2 rounded-full bg-[#1E1B18] hover:bg-[#35302B] text-[#FAF7F2] text-xs uppercase tracking-[0.15em] font-medium"
                >
                  Search
                </button>
              </div>

              {browseError && (
                <div className="mx-4 mt-3 p-3 rounded-xl bg-[#C86D51]/10 border border-[#C86D51]/30 text-[#9E472D] text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  {browseError}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4">
                {selectedRestaurant ? (
                  <div>
                    <button
                      onClick={() => setSelectedRestaurant(null)}
                      className="text-xs uppercase tracking-[0.14em] text-[#C86D51] hover:underline mb-3 font-medium"
                    >
                      ← All Kitchens
                    </button>
                    <div className="mb-4 p-4 rounded-2xl bg-[#F5F0E8] border border-[#D8CFC2]">
                      <div className="flex justify-between items-center">
                        <h2 className="font-serif text-2xl text-[#1E1B18]">
                          {selectedRestaurant.name}
                        </h2>
                        <span
                          className={`text-[11px] uppercase tracking-[0.14em] px-3 py-0.5 rounded-full font-medium ${
                            selectedRestaurant.is_open
                              ? 'bg-[#4A6B53]/15 text-[#4A6B53]'
                              : 'bg-[#C86D51]/15 text-[#9E472D]'
                          }`}
                        >
                          {selectedRestaurant.is_open ? 'Open' : 'Closed'}
                        </span>
                      </div>
                      <p className="text-xs text-[#7A7067] mt-1">
                        {selectedRestaurant.cuisine} · ★ {selectedRestaurant.rating} · ETA ~
                        {selectedRestaurant.estimated_eta_minutes} min
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {menuDishes.map((d) => (
                        <div
                          key={d.id}
                          className={`p-3.5 rounded-2xl border transition ${
                            d.safe_for_user
                              ? 'bg-[#F5F0E8]/70 border-[#D8CFC2]'
                              : 'bg-[#C86D51]/5 border-[#C86D51]/25 opacity-75'
                          }`}
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div>
                              <div className="font-medium text-sm flex items-center gap-1.5 text-[#1E1B18]">
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    d.veg_type === 'veg'
                                      ? 'bg-[#4A6B53]'
                                      : d.veg_type === 'egg'
                                      ? 'bg-[#C89B3C]'
                                      : 'bg-[#C86D51]'
                                  }`}
                                />
                                {d.name}
                              </div>
                              <div className="text-xs text-[#7A7067] mt-1 flex items-center gap-2">
                                <span className="font-semibold text-[#1E1B18]">₹{d.price}</span>
                                <span>· {d.eta_minutes}m</span>
                                <span className="flex items-center gap-0.5">
                                  <Flame className="w-3 h-3 text-[#C86D51]" />
                                  {d.spice_level}/5
                                </span>
                              </div>
                              {d.allergens.length > 0 && (
                                <div className="text-[11px] text-[#7A7067] mt-1">
                                  Allergens: {d.allergens.join(', ')}
                                </div>
                              )}
                              {!d.safe_for_user && d.blocked_reasons && (
                                <div className="text-[11px] text-[#9E472D] mt-1">
                                  {d.blocked_reasons.join('; ')}
                                </div>
                              )}
                            </div>
                            <button
                              onClick={() => handleAddToCart(d.id)}
                              disabled={!selectedRestaurant.is_open || !d.safe_for_user}
                              className="px-3.5 py-1 rounded-full bg-[#1E1B18] hover:bg-[#35302B] disabled:bg-[#E4DDD3] disabled:text-[#7A7067] text-[#FAF7F2] text-[11px] uppercase tracking-[0.1em] font-medium shrink-0"
                            >
                              + Add
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {restaurants.map((r) => (
                      <div
                        key={r.id}
                        onClick={() => openMenu(r)}
                        className="p-4 rounded-2xl bg-[#F5F0E8]/70 border border-[#D8CFC2] hover:border-[#1E1B18] cursor-pointer transition"
                      >
                        <div className="flex justify-between items-start">
                          <h3 className="font-serif text-xl text-[#1E1B18]">{r.name}</h3>
                          <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#FAF7F2] border border-[#D8CFC2] text-[#1E1B18]">
                            ★ {r.rating}
                          </span>
                        </div>
                        <p className="text-xs text-[#7A7067] mt-1">
                          {r.cuisine} · {r.city}
                        </p>
                        <div className="flex justify-between items-center mt-3 text-xs">
                          <span className="text-[#5C534A] flex items-center gap-1">
                            <Clock className="w-3 h-3" /> ~{r.estimated_eta_minutes} min
                          </span>
                          <span
                            className={`uppercase tracking-[0.12em] text-[10px] font-semibold ${
                              r.is_open ? 'text-[#4A6B53]' : 'text-[#9E472D]'
                            }`}
                          >
                            {r.is_open ? 'Open' : 'Closed'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right: Live Cart & Live Order Tracker (4 cols) */}
        <aside className="lg:col-span-4 flex flex-col gap-5">
          {/* Live Cart Panel */}
          <div className="bg-[#FAF7F2] border border-[#D8CFC2] rounded-3xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-[#E4DDD3]">
              <h2 className="font-serif text-2xl text-[#1E1B18] flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#C86D51]" />
                Your Order
              </h2>
              {cart && cart.items.length > 0 && (
                <button
                  onClick={async () => {
                    const res = await apiFetch('/api/cart', { method: 'DELETE' });
                    setCart(res.cart);
                  }}
                  className="text-[11px] uppercase tracking-[0.12em] text-[#7A7067] hover:text-[#9E472D] flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Clear
                </button>
              )}
            </div>

            {!cart || cart.items.length === 0 ? (
              <p className="text-xs text-[#7A7067] py-6 text-center">
                Your table order is empty. Ask Genie to curate a meal.
              </p>
            ) : (
              <>
                <div className="text-xs text-[#C86D51] font-medium mb-2.5">
                  {cart.restaurant_name} · ETA ~{cart.eta_minutes} min
                </div>
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {cart.items.map((item) => (
                    <div
                      key={item.dish_id}
                      className="flex items-center justify-between text-xs bg-[#F5F0E8] p-2.5 rounded-xl border border-[#E4DDD3]"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-medium text-[#1E1B18] truncate">{item.dish_name}</div>
                        <div className="text-[#7A7067]">₹{item.unit_price} × {item.quantity}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleSetQty(item.dish_id, item.quantity - 1)}
                          className="p-1 rounded-full bg-[#FAF7F2] border border-[#D8CFC2] hover:bg-[#1E1B18] hover:text-white"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-4 text-center font-medium">{item.quantity}</span>
                        <button
                          onClick={() => handleSetQty(item.dish_id, item.quantity + 1)}
                          className="p-1 rounded-full bg-[#FAF7F2] border border-[#D8CFC2] hover:bg-[#1E1B18] hover:text-white"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3.5 pt-3 border-t border-[#E4DDD3] flex justify-between items-center text-sm font-semibold">
                  <span>Total</span>
                  <span className={cart.within_budget ? 'text-[#4A6B53]' : 'text-[#C86D51]'}>
                    ₹{cart.total_amount}
                  </span>
                </div>
                {cart.total_amount > 2000 && (
                  <p className="text-[11px] text-[#9E472D] mt-1">
                    Above ₹2,000: requires secondary confirmation.
                  </p>
                )}
                <button
                  onClick={handleQuickCheckout}
                  className="mt-3.5 w-full py-2.5 rounded-full bg-[#1E1B18] hover:bg-[#35302B] text-[#FAF7F2] text-xs uppercase tracking-[0.16em] font-semibold transition"
                >
                  Preview & Place Order
                </button>
              </>
            )}
          </div>

          {/* Live Order Tracker */}
          <div className="bg-[#FAF7F2] border border-[#D8CFC2] rounded-3xl p-5 shadow-sm flex-1">
            <h2 className="font-serif text-2xl text-[#1E1B18] flex items-center gap-2 mb-3 pb-2.5 border-b border-[#E4DDD3]">
              <ChefHat className="w-4 h-4 text-[#4A6B53]" />
              Live Tracker
            </h2>
            {orders.length === 0 ? (
              <p className="text-xs text-[#7A7067] text-center py-6">
                No active orders yet.
              </p>
            ) : (
              <div className="space-y-3">
                {orders.map((ord) => {
                  const stepIdx = ORDER_STEPS.indexOf(
                    ord.status as (typeof ORDER_STEPS)[number]
                  );
                  return (
                    <div
                      key={ord.id}
                      className="p-3.5 rounded-2xl bg-[#F5F0E8] border border-[#E4DDD3] text-xs space-y-2"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-mono font-semibold text-[#1E1B18]">
                          {ord.id}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] uppercase tracking-[0.1em] font-semibold ${
                            ord.status === 'DELIVERED'
                              ? 'bg-[#4A6B53]/15 text-[#4A6B53]'
                              : ord.status === 'CANCELLED'
                              ? 'bg-[#C86D51]/15 text-[#9E472D]'
                              : 'bg-[#1E1B18] text-[#FAF7F2]'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </div>
                      <div className="text-[#5C534A]">
                        {ord.restaurant_name} · ₹{ord.total_amount} · ETA {ord.eta_minutes}m
                      </div>
                      {ord.status !== 'CANCELLED' && (
                        <div className="grid grid-cols-5 gap-1 pt-1">
                          {ORDER_STEPS.map((s, idx) => (
                            <div
                              key={s}
                              className={`h-1.5 rounded-full ${
                                idx <= stepIdx ? 'bg-[#4A6B53]' : 'bg-[#D8CFC2]'
                              }`}
                              title={s}
                            />
                          ))}
                        </div>
                      )}
                      {(ord.status === 'PLACED' || ord.status === 'ACCEPTED') && (
                        <button
                          onClick={() => handleCancelOrder(ord.id)}
                          className="text-[11px] text-[#9E472D] hover:underline"
                        >
                          Cancel Order
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 bg-[#1E1B18]/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md bg-[#FAF7F2] border border-[#D8CFC2] rounded-3xl p-6 space-y-3.5 shadow-2xl"
          >
            <div className="flex justify-between items-center pb-2 border-b border-[#E4DDD3]">
              <h3 className="font-serif text-2xl text-[#1E1B18]">
                Dining Profile & Guardrails
              </h3>
              <button type="button" onClick={() => setShowProfileModal(false)}>
                <X className="w-4 h-4 text-[#7A7067]" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] uppercase tracking-[0.14em] text-[#7A7067]">
                  City
                </label>
                <select
                  value={user.city}
                  onChange={(e) => setUser({ ...user, city: e.target.value })}
                  className="w-full mt-1 px-3.5 py-2 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] uppercase tracking-[0.14em] text-[#7A7067]">
                  Diet
                </label>
                <select
                  value={user.diet}
                  onChange={(e) => setUser({ ...user, diet: e.target.value as DietType })}
                  className="w-full mt-1 px-3.5 py-2 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm"
                >
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-Veg</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-[0.14em] text-[#7A7067]">
                Address
              </label>
              <input
                type="text"
                value={user.address}
                onChange={(e) => setUser({ ...user, address: e.target.value })}
                className="w-full mt-1 px-4 py-2 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm"
              />
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-[0.14em] text-[#7A7067]">
                Default Budget (₹)
              </label>
              <input
                type="number"
                value={user.budget}
                onChange={(e) => setUser({ ...user, budget: Number(e.target.value) })}
                className="w-full mt-1 px-4 py-2 rounded-full bg-[#F5F0E8] border border-[#D8CFC2] text-sm"
              />
            </div>
            <div>
              <label className="text-[11px] uppercase tracking-[0.14em] text-[#7A7067] block mb-1.5">
                Allergens
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ALLERGENS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setUser({
                        ...user,
                        allergens: user.allergens.includes(a)
                          ? user.allergens.filter((x) => x !== a)
                          : [...user.allergens, a],
                      })
                    }
                    className={`px-3 py-1 rounded-full text-xs border transition ${
                      user.allergens.includes(a)
                        ? 'bg-[#C86D51] border-[#C86D51] text-white'
                        : 'bg-[#F5F0E8] border-[#D8CFC2] text-[#5C534A]'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-[#1E1B18] hover:bg-[#35302B] text-[#FAF7F2] text-xs uppercase tracking-[0.16em] font-semibold flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> Save Preferences
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
