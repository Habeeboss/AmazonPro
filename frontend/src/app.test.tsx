// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useQuery, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { searchProducts, type Cart } from './api';
import { Stepper, useCartChange, useDebounce } from './app';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

test('stepper updates quantity optimistically and rolls back a failed request', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData<Cart>(['cart'], { items: [{ _id: 'line', quantity: 1, price: 12, item: null }], total: 12,
        checkoutEnabled: false, checkoutToken: '', requestKey: '', cartVersion: '', activeOrder: null });
    let result!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise(resolve => { result = resolve; }));
    function View() {
        const cart = useQuery({ queryKey: ['cart'], queryFn: () => client.getQueryData<Cart>(['cart'])! });
        const change = useCartChange();
        return <Stepper value={cart.data!.items[0].quantity} onChange={quantity => change.mutate({ id: 'line', quantity })} />;
    }
    render(<QueryClientProvider client={client}><View /></QueryClientProvider>);
    act(() => screen.getByRole('button', { name: 'Increase quantity' }).click());
    await screen.findByText('2');
    expect(client.getQueryData<Cart>(['cart'])?.total).toBe(12);
    act(() => result(new Response(JSON.stringify({ error: 'Rejected' }), { status: 400 })));
    await screen.findByText('1');
});

test('debounce delays requests and TanStack aborts a superseded search', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const signals: AbortSignal[] = [];
    vi.mocked(fetch).mockImplementation((_url, options) => {
        signals.push(options!.signal as AbortSignal);
        return new Promise(() => {});
    });
    let set!: (value: string) => void;
    function View() {
        const [value, setValue] = useState('');
        set = setValue;
        const term = useDebounce(value);
        useQuery({ queryKey: ['demo-search', term], enabled: Boolean(term), queryFn: ({ signal }) => searchProducts(term, undefined, signal) });
        return null;
    }
    render(<QueryClientProvider client={client}><View /></QueryClientProvider>);
    act(() => set('desk'));
    await act(async () => { await vi.advanceTimersByTimeAsync(224); });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => set('lamp'));
    await act(async () => { await vi.advanceTimersByTimeAsync(225); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(signals[0].aborted).toBe(true);
});
