// Browser networking: fetch() + async/await against the API Gateway.

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface User { id: string; email: string }
export interface Session { access_token: string; expires_in: number; user: User }

export interface Product {
  id: number;
  barcode: string;
  product_name: string;
  brand: string | null;
  serving_size: string | null;
  serving_quantity_g: number | null;
  kcal_100g: number | null;
  protein_100g: number | null;
  carbs_100g: number | null;
  fat_100g: number | null;
  source: string;
  lookup_status: 'found' | 'cached';
  missing_fields: string[];
}

export interface FoodLogEntry {
  id: number;
  product_id: number | null;
  food_name: string;
  portion_grams: number;
  meal_type: MealType;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  logged_at: string;
}

export interface FoodLogCreate {
  product_id?: number | null;
  food_name: string;
  portion_grams: number;
  meal_type: MealType;
  kcal_100g: number;
  protein_100g: number;
  carbs_100g: number;
  fat_100g: number;
  logged_at?: string;
}

export interface Goal {
  id: number;
  target_calories: number;
  target_protein_g: number | null;
  target_carbs_g: number | null;
  target_fat_g: number | null;
  created_at: string;
}

export interface CustomFood {
  id: number;
  food_name: string;
  kcal_100g: number;
  protein_100g: number;
  carbs_100g: number;
  fat_100g: number;
}

export interface Totals { calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number }

export interface Dashboard {
  date: string;
  tz: string;
  totals: Totals;
  goal: Goal | null;
  remaining_kcal: number | null;
  progress_pct: number | null;
  entries_count: number;
  scans_today: number | null;
  by_meal: Record<MealType, Totals>;
  recent_entries: FoodLogEntry[];
  history: { date: string; calories_kcal: number; entries: number }[];
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const SESSION_KEY = 'caltrack.session';
const BASE = '/api/v1';

export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

let session: Session | null = null;
try {
  const raw = sessionStorage.getItem(SESSION_KEY);
  session = raw ? (JSON.parse(raw) as Session) : null;
} catch {
  session = null;
}

let onUnauthorized: () => void = () => undefined;
export function setUnauthorizedHandler(fn: () => void): void { onUnauthorized = fn; }

export function currentUser(): User | null { return session?.user ?? null; }

function saveSession(s: Session | null): void {
  session = s;
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: keep the session in memory only */
  }
}

export function logout(): void { saveSession(null); }

async function request<T>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
  const url = new URL(BASE + path, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, v);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session) headers.Authorization = `Bearer ${session.access_token}`;

  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error ?? {};
    if (res.status === 401 && session && path !== '/auth/login') {
      saveSession(null);
      onUnauthorized();
    }
    throw new ApiError(res.status, err.code ?? 'HTTP_ERROR', err.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  async register(email: string, password: string): Promise<User> {
    const s = await request<Session>('POST', '/auth/register', { email, password });
    saveSession(s);
    return s.user;
  },
  async login(email: string, password: string): Promise<User> {
    const s = await request<Session>('POST', '/auth/login', { email, password });
    saveSession(s);
    return s.user;
  },
  lookupBarcode: (code: string) => request<Product>('GET', `/products/barcode/${encodeURIComponent(code)}`),
  listFoodLogs: (date: string) => request<FoodLogEntry[]>('GET', '/food-logs', undefined, { date, tz: timeZone }),
  createFoodLog: (body: FoodLogCreate) => request<FoodLogEntry>('POST', '/food-logs', body),
  updateFoodLog: (id: number, body: Partial<Pick<FoodLogEntry, 'portion_grams' | 'meal_type' | 'logged_at' | 'food_name'>>) =>
    request<FoodLogEntry>('PATCH', `/food-logs/${id}`, body),
  deleteFoodLog: (id: number) => request<void>('DELETE', `/food-logs/${id}`),
  getGoal: async (): Promise<Goal | null> => {
    try {
      return await request<Goal>('GET', '/goals');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'GOAL_NOT_SET') return null;
      throw e;
    }
  },
  saveGoal: (body: Omit<Goal, 'id' | 'created_at'>) => request<Goal>('POST', '/goals', body),
  listCustomFoods: (q?: string) => request<CustomFood[]>('GET', '/custom-foods', undefined, { q: q || undefined }),
  createCustomFood: (body: Omit<CustomFood, 'id'>) => request<CustomFood>('POST', '/custom-foods', body),
  deleteCustomFood: (id: number) => request<void>('DELETE', `/custom-foods/${id}`),
  dashboard: (date?: string) => request<Dashboard>('GET', '/dashboard/today', undefined, { date, tz: timeZone }),
  exportData: () => request<unknown>('GET', '/account/export'),
  deleteAccount: (password: string) => request<void>('DELETE', '/account', { password }),
};
