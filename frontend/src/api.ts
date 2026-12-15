export type Category = { _id: string; name: string };
export type Product = { _id: string; name: string; price: number; image?: string; category?: Category | null };
export type CartLine = { _id: string; item: Product | null; quantity: number; price: number };
export type Cart = { items: CartLine[]; total: number; checkoutToken: string; requestKey: string; cartVersion: string; checkoutEnabled: boolean; activeOrder: string | null };
export type User = { email: string; role: 'admin' | 'customer'; profile: { name: string }; address?: string };
export type OrderStatus = 'pending' | 'payment_failed' | 'paid' | 'cancelled';
export type Order = { _id: string; status: OrderStatus; totalAmount: number; currency: string; createdAt: string; active: boolean; requestKey: string; items: { name: string; quantity: number; unitAmount: number }[] };
export type SearchResult = { hits: { hits: { _id: string; _source: Product }[] }; nextCursor: string | null };

export class APIError extends Error {
    constructor(public status: number, message: string) { super(message); }
}

export async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/json');
    if (options.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
    if (!response.ok) {
        const type = response.headers.get('content-type') ?? '';
        const detail = type.includes('application/json') ? (await response.json().catch(() => null))?.error
            : type.startsWith('text/plain') ? await response.text() : null;
        throw new APIError(response.status, detail || 'The request could not be completed.');
    }
    return response.json();
}

export function searchProducts(search_term: string, cursor?: string, signal?: AbortSignal) {
    return request<SearchResult>('/api/search', { method: 'POST', signal, body: JSON.stringify({ search_term, cursor }) });
}

export function send<T>(url: string, payload: object = {}, method = 'POST') {
    return request<T>(url, { method, body: JSON.stringify(payload) });
}

export const money = (amount: number, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
