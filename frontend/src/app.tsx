import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { APIError, money, request, searchProducts, send, type Product, type Category, type Cart, type User, type Order } from './api';
import { categoryArt } from './category-art';

const useUI = create<{ drawer: boolean; toast: string; setDrawer: (drawer: boolean) => void; notify: (toast: string) => void }>(set => ({
    drawer: false, toast: '', setDrawer: drawer => set({ drawer }), notify: toast => set({ toast })
}));
const useUser = () => useQuery({ queryKey: ['user'], queryFn: ({ signal }) => request<{ user: User | null }>('/api/account', { signal }) });
const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: ({ signal }) => request<Category[]>('/api/categories', { signal }) });
const useCart = (enabled = true) => useQuery({ queryKey: ['cart'], queryFn: ({ signal }) => request<Cart>('/api/cart', { signal }), enabled });

export function useDebounce(value: string) {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const timer = window.setTimeout(() => setSettled(value.trim()), 225);
        return () => window.clearTimeout(timer);
    }, [value]);
    return settled;
}

function Layout() {
    const [searchOpen, setSearchOpen] = useState(false);
    const [term, setTerm] = useState('');
    const settled = useDebounce(term);
    const nav = useNavigate();
    const location = useLocation();
    const user = useUser().data?.user;
    const cart = useCart(Boolean(user)).data;
    const categories = useCategories().data ?? [];
    const queryClient = useQueryClient();
    const { drawer, setDrawer, toast, notify } = useUI();
    const dialog = useRef<HTMLDialogElement>(null);
    const searchInput = useRef<HTMLInputElement>(null);
    const live = useQuery({
        queryKey: ['suggestions', settled], enabled: Boolean(settled) && Boolean(term.trim()),
        queryFn: ({ signal }) => searchProducts(settled, undefined, signal),
        placeholderData: prior => prior
    });
    useEffect(() => { if (drawer) dialog.current?.showModal(); else dialog.current?.close(); }, [drawer]);
    useEffect(() => { setDrawer(false); setSearchOpen(false); }, [location.key, setDrawer]);
    useEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);
    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => notify(''), 3400);
        return () => window.clearTimeout(timer);
    }, [toast, notify]);

    const logout = useMutation({
        mutationFn: () => send('/api/auth/logout'),
        onSuccess: () => { queryClient.clear(); queryClient.setQueryData(['user'], { user: null }); nav('/'); },
        onError: error => notify(error.message)
    });

    function submit(event: FormEvent) {
        event.preventDefault();
        if (term.trim()) nav('/search?q=' + encodeURIComponent(term.trim()));
        setTerm('');
    }

    const accountLinks = user ? <>
        <NavLink to="/profile">Profile</NavLink><NavLink to="/orders">Orders</NavLink>
        {user.role === 'admin' && <NavLink to="/add-category">Add category</NavLink>}
        <button onClick={() => logout.mutate()} disabled={logout.isPending}>Sign out</button>
    </> : <><NavLink to="/login">Log in</NavLink><NavLink to="/signup">Sign up</NavLink></>;

    return <>
        <a className="skip" href="#main">Skip to content</a>
        <header className="site-header">
            <div className="container header">
                <Link to="/" className="logo" aria-label="AmazonPro home"><span className="logo-mark" aria-hidden="true">A</span>Amazon<span>Pro</span></Link>
                <button className="search-toggle" onClick={() => setSearchOpen(!searchOpen)} aria-expanded={searchOpen} aria-controls="header-search">Search</button>
                <form id="header-search" className={'search-bar' + (searchOpen ? ' open' : '')} role="search" onSubmit={submit}
                    onKeyDown={event => { if (event.key === 'Escape') { setTerm(''); setSearchOpen(false); } }}>
                    <input ref={searchInput} value={term} onChange={event => setTerm(event.target.value)} placeholder="Search products…" aria-label="Search products" />
                    {term && <button type="button" onClick={() => { setTerm(''); searchInput.current?.focus(); }}>Clear</button>}
                    {live.isFetching && <span className="spinner" role="status" aria-label="Searching" />}
                    <button type="submit">Search</button>
                    {term.trim() && settled && <div className="suggestions" aria-live="polite">
                        {(live.data?.hits.hits.slice(0, 5) ?? []).map(hit => <Link key={hit._id} to={'/product/' + hit._id} onClick={() => setTerm('')}>{hit._source.name}</Link>)}
                        {live.isSuccess && !live.isFetching && !live.isPlaceholderData && term.trim() === settled && !live.data.hits.hits.length && <p>No products match “{settled}”.</p>}
                    </div>}
                </form>
                <nav className="account" aria-label="Account and cart">
                    <NavLink to="/cart">Cart <span className="cart-count">{cart?.items.reduce((count, line) => count + line.quantity, 0) ?? 0}</span></NavLink>
                    <div className="desktop-account">{accountLinks}</div>
                    <button className="menu-toggle" onClick={() => setDrawer(true)} aria-haspopup="dialog">Account</button>
                </nav>
            </div>
            <nav className="container categories" aria-label="Shop categories">
                <NavLink to="/page/1">All products</NavLink>
                {categories.map(category => <NavLink key={category._id} to={'/products/' + category._id}>{category.name.replaceAll('-', ' ')}</NavLink>)}
            </nav>
        </header>
        <dialog ref={dialog} onClose={() => setDrawer(false)} aria-labelledby="account-title">
            <h2 id="account-title">Your account</h2><button onClick={() => setDrawer(false)}>Close</button>
            <nav className="drawer-nav" aria-label="Account">{accountLinks}</nav>
        </dialog>
        <main id="main" className="container" key={location.pathname}><Outlet /></main>
        <footer className="container footer"><Link to="/">AmazonPro</Link><Link to="/about">About AmazonPro</Link></footer>
        <div role="status" aria-live="polite" className={toast ? 'toast' : 'visually-hidden'}>{toast}</div>
    </>;
}

function Skeleton({ label = 'Loading' }: { label?: string }) {
    return <div className="grid" aria-label={label} role="status">{Array.from({ length: 5 }, (_, index) => <div className="skeleton" key={index} />)}</div>;
}

function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
    return <section className="empty"><h1>{error instanceof APIError && error.status === 404 ? 'Page not found' : 'Something went wrong'}</h1><p role="alert">{error.message}</p>{retry && <button onClick={retry}>Retry</button>} <Link to="/">Back to the storefront</Link></section>;
}

function ProductImage({ product }: { product: Product }) {
    const fallback = '/images/sample-product.svg';
    return <img width="400" height="500" loading="lazy" src={product.image || fallback} alt={product.name}
      onError={event => { if (!event.currentTarget.src.endsWith(fallback)) event.currentTarget.src = fallback; }} />;
}

function Cards({ products }: { products: Product[] }) {
    return <div className="grid">{products.map(product => <article className="card" key={product._id}>
        <Link to={'/product/' + product._id}><div className="card-image"><ProductImage product={product} /></div>
            <div className="card-info"><small>{product.category?.name?.replaceAll('-', ' ')}</small><h2>{product.name}</h2><strong>{money(product.price)}</strong></div>
        </Link></article>)}</div>;
}

function CategoryBanner({ category, fallbackImage }: { category: Category; fallbackImage?: string }) {
    const art = categoryArt(category.name);
    const image = art?.image || fallbackImage;
    const style = {
        '--category-shade': art?.shade,
        '--category-highlight': art?.highlight
    } as CSSProperties;
    return <section className="category-banner" style={style}>
        {image && <img className="category-banner-image" src={image} alt="" width="400" height="400"
            decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
        <h1>{category.name.replaceAll('-', ' ')}</h1>
    </section>;
}

function Listing({ home = false }: { home?: boolean }) {
    const { id, page = '1' } = useParams();
    const path = id ? '/api/categories/' + encodeURIComponent(id) + '/products' : '/api/products?page=' + encodeURIComponent(page);
    const query = useQuery({ queryKey: ['catalog', path], queryFn: ({ signal }) => request<{ products: Product[]; pages?: number; category?: Category }>(path, { signal }) });
    const category = query.data?.category;
    if (query.error) return <ErrorState error={query.error} retry={() => query.refetch()} />;
    return <>
        {home ? <section className="hero"><div><p className="eyebrow">The AmazonPro storefront</p><h1>Find something worth keeping.</h1><p>Explore the catalog and find your next everyday favorite.</p><Link className="button primary" to="/page/1">Shop the catalog</Link></div>
          <div className="hero-product">{query.data?.products[0] && <ProductImage product={query.data.products[0]} />}</div></section>
          : category ? <CategoryBanner key={category._id} category={category} fallbackImage={query.data?.products.find(product => product.image)?.image} />
          : id ? <div className="category-banner category-banner-placeholder" aria-hidden="true" /> : <h1>All products</h1>}
        {home && <h2>Shop products</h2>}
        {query.isPending ? <Skeleton label="Loading the catalog" /> : query.data?.products.length ? <Cards products={query.data.products} /> : <p>No products in this collection.</p>}
        {!id && !home && (query.data?.pages ?? 1) > 1 && <nav className="pagination" aria-label="Catalog pages">
            {Number(page) > 1 && <Link className="button" to={'/page/' + (Number(page) - 1)}>Previous</Link>}
            <span>Page {page} of {query.data?.pages}</span>
            {Number(page) < (query.data?.pages ?? 1) && <Link className="button" to={'/page/' + (Number(page) + 1)}>Next</Link>}
        </nav>}
    </>;
}

function SearchPage() {
    const [params] = useSearchParams();
    const term = params.get('q')?.trim() ?? '';
    const search = useInfiniteQuery({
        queryKey: ['search', term], enabled: Boolean(term), initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam, signal }) => searchProducts(term, pageParam, signal),
        getNextPageParam: page => page.nextCursor ?? undefined
    });
    const products = [...new Map(search.data?.pages.flatMap(page => page.hits.hits.map(hit => [hit._id, hit._source] as const)) ?? []).values()];
    return <><h1>{term ? 'Results for “' + term + '”' : 'Search products'}</h1>
      {!term ? <p>Enter a product name in the search bar.</p> : search.isPending ? <Skeleton /> : search.error && !products.length
        ? <p role="alert">{search.error.message} <button onClick={() => search.refetch()}>Retry</button></p> : <>
          <p aria-live="polite">{products.length ? products.length + ' products shown' : 'No products match “' + term + '”.'}</p>
          <Cards products={products} />
          {search.isFetchNextPageError && <p role="alert">Could not load the next page. Try again.</p>}
          {search.hasNextPage && <button className="load-more" disabled={search.isFetchingNextPage} onClick={() => search.fetchNextPage()}>{search.isFetchingNextPage ? 'Loading…' : 'Load more'}</button>}
        </>}</>;
}

export function Stepper({ value, onChange, disabled = false }: { value: number; onChange: (value: number) => void; disabled?: boolean }) {
    return <div className="stepper" aria-label="Quantity controls"><button type="button" aria-label="Decrease quantity" disabled={disabled || value <= 1} onClick={() => onChange(value - 1)}>−</button>
      <output aria-label="Quantity">{value}</output><button type="button" aria-label="Increase quantity" disabled={disabled || value >= 99} onClick={() => onChange(value + 1)}>+</button></div>;
}

function ProductPage() {
    const { id } = useParams();
    const [count, setCount] = useState(1);
    const user = useUser().data?.user;
    const notify = useUI(state => state.notify);
    const queryClient = useQueryClient();
    const product = useQuery({ queryKey: ['product', id], queryFn: ({ signal }) => request<Product>('/api/products/' + id, { signal }) });
    const add = useMutation({ mutationFn: () => send('/api/cart/items', { productId: id, quantity: count }),
        onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['cart'] }); notify('Added to your cart.'); },
        onError: error => notify(error.message)
    });
    if (product.error) return <ErrorState error={product.error} retry={() => product.refetch()} />;
    if (!product.data) return <Skeleton />;
    const item = product.data;
    return <section className="detail"><div className="detail-image"><ProductImage product={item} /></div>
      <div className="buy-box">{item.category && <Link to={'/products/' + item.category._id}>{item.category.name}</Link>}<h1>{item.name}</h1>
        <strong className="detail-price">{money(item.price)}</strong><Stepper value={count} onChange={setCount} />
        {user ? <button className="primary" disabled={add.isPending} onClick={() => add.mutate()}>{add.isPending ? 'Adding…' : 'Add to cart'}</button>
          : <Link className="button primary" to="/login" state={{ from: '/product/' + id }}>Log in to add to cart</Link>}
      </div></section>;
}

function Guard({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
    const query = useUser();
    const location = useLocation();
    if (query.isPending) return <Skeleton label="Checking account" />;
    if (query.error) return <ErrorState error={query.error} retry={() => query.refetch()} />;
    if (!query.data?.user) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
    if (admin && query.data.user.role !== 'admin') return <section className="empty"><h1>Access denied</h1><p>This page is available to store administrators.</p><Link to="/">Back to the storefront</Link></section>;
    return children;
}

function AuthPage({ signup = false }: { signup?: boolean }) {
    const [message, setMessage] = useState('');
    const [mode, setMode] = useState<'password' | 'reset'>('password');
    const [sentEmail, setSentEmail] = useState('');
    const otp = useQuery({ queryKey: ['email-otp'], queryFn: () => request<{ enabled: boolean }>('/api/auth/otp') });
    const firebase = useQuery({ queryKey: ['firebase-client'], queryFn: () => import('./firebase'), staleTime: Infinity });
    const otpEnabled = Boolean(otp.data?.enabled);
    const purpose = mode === 'reset' ? 'reset' : signup && otpEnabled ? 'signup' : null;
    const location = useLocation();
    const nav = useNavigate();
    const query = useQueryClient();
    const target: unknown = location.state?.from;
    const next = typeof target === 'string' && /^\/(?![\/\\])/.test(target) ? target : '/profile';
    async function onSignedIn() {
        query.removeQueries({ queryKey: ['cart'] });
        await query.invalidateQueries({ queryKey: ['user'] });
        nav(next, { replace: true });
    }
    const google = useMutation({ mutationFn: (signIn: () => Promise<void>) => signIn(), onSuccess: onSignedIn });
    const auth = useMutation({
        mutationFn: async (data: FormData) => {
            const values = { email: String(data.get('email')).trim(), password: String(data.get('password') || ''),
                name: String(data.get('name') || ''), code: String(data.get('code') || '') };
            if (purpose && !sentEmail) {
                await send('/api/auth/otp/send', { email: values.email, purpose });
                setSentEmail(values.email);
                setMessage('Check your email for a six-digit code.');
                return;
            }
            if (mode === 'reset') {
                await send('/api/auth/otp/reset', values);
                switchMode('password');
                setMessage('If this email has a password account, you can now log in with the new password.');
                return;
            }
            await send('/api/auth/' + (signup ? 'signup' : 'login'), values);
            await onSignedIn();
        }
    });
    function switchMode(value: typeof mode) {
        setMode(value);
        setSentEmail('');
        setMessage('');
        auth.reset();
    }
    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setMessage('');
        auth.mutate(new FormData(event.currentTarget));
    }
    if (signup && otp.isPending) return <Skeleton label="Checking signup options" />;
    if (signup && otp.error) return <ErrorState error={otp.error} retry={() => otp.refetch()} />;
    return <section className="form-panel"><h1>{mode === 'reset' ? 'Reset password' : signup ? 'Create an account' : 'Log in'}</h1>
      <form onSubmit={submit} key={mode}>
        {signup && <label>Name<input name="name" required maxLength={100} autoComplete="name" /></label>}
        <label>Email{sentEmail
            ? <input name="email" value={sentEmail} readOnly />
            : <input name="email" required type="email" autoComplete="email" />}</label>
        {purpose && sentEmail && <label>Email code<input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>}
        {(!purpose || sentEmail) && <label>{mode === 'reset' ? 'New password' : 'Password'}
          <input name="password" required type="password" minLength={signup || mode === 'reset' ? 8 : undefined} autoComplete={signup || mode === 'reset' ? 'new-password' : 'current-password'} /></label>}
        {auth.error && <p role="alert" className="error">{auth.error.message}</p>}
        {message && <p role="status">{message}</p>}
        <button className="primary" disabled={auth.isPending || google.isPending}>{auth.isPending ? 'Please wait…' :
            purpose && !sentEmail ? 'Send email code' : mode === 'reset' ? 'Reset password' : signup ? 'Sign up' : 'Log in'}</button>
        {sentEmail && <button type="button" disabled={auth.isPending} onClick={() => switchMode(mode)}>Change email or request a new code</button>}
      </form>
      {firebase.data?.firebaseEnabled && mode === 'password' && <>
        <button type="button" disabled={auth.isPending || google.isPending} onClick={() => {
            if (firebase.data) google.mutate(firebase.data.firebaseSignIn);
        }}>
          {google.isPending ? 'Signing in…' : 'Continue with Google'}
        </button>
        {google.error && <p role="alert" className="error">{google.error.message}</p>}
      </>}
      {otpEnabled && !signup && mode === 'password' && <button type="button" disabled={auth.isPending || google.isPending} onClick={() => switchMode('reset')}>Forgot password?</button>}
      {mode !== 'password' && <button type="button" disabled={auth.isPending} onClick={() => switchMode('password')}>Use AmazonPro password</button>}
      <Link to={signup ? '/login' : '/signup'} state={location.state}>{signup ? 'Already have an account? Log in' : 'Create an account'}</Link>
    </section>;
}

export function useCartChange() {
    const client = useQueryClient();
    const notify = useUI(state => state.notify);
    return useMutation({
        mutationFn: ({ id, quantity }: { id: string; quantity?: number }) =>
            send('/api/cart/items/' + id, quantity === undefined ? {} : { quantity }, quantity === undefined ? 'DELETE' : 'PATCH'),
        onMutate: async ({ id, quantity }) => {
            await client.cancelQueries({ queryKey: ['cart'] });
            const previous = client.getQueryData<Cart>(['cart']);
            client.setQueryData<Cart>(['cart'], cart => cart && ({
                ...cart,
                items: quantity === undefined ? cart.items.filter(line => line._id !== id)
                    : cart.items.map(line => line._id === id ? { ...line, quantity } : line)
            }));
            return previous;
        },
        onError: (error, _input, previous) => {
            if (previous) client.setQueryData(['cart'], previous);
            notify(error.message);
        },
        onSuccess: (_result, input) => notify(input.quantity === undefined ? 'Removed from your cart.' : 'Cart updated.'),
        onSettled: () => client.invalidateQueries({ queryKey: ['cart'] })
    });
}

function useCheckout() {
    const nav = useNavigate();
    return useMutation({ mutationFn: (input: { checkoutToken: string; requestKey: string; cartVersion?: string }) => send<{ redirect: string }>('/api/payment', input),
        onSuccess: ({ redirect }) => {
            if (/^\/orders\/[a-f0-9]{24}$/.test(redirect)) nav(redirect);
            else if (new URL(redirect).origin === 'https://checkout.stripe.com') window.location.assign(redirect);
        }
    });
}

function CartPage() {
    const state = useCart();
    const change = useCartChange();
    const checkout = useCheckout();
    if (state.error) return <ErrorState error={state.error} retry={() => state.refetch()} />;
    if (!state.data) return <Skeleton label="Loading cart" />;
    const cart = state.data;
    return <><h1>Your cart</h1>{!cart.items.length ? <section className="empty"><h2>Your cart is empty</h2><Link className="button primary" to="/page/1">Continue shopping</Link></section> :
      <div className="cart-layout"><ul className="cart-lines">{cart.items.map(line => <li key={line._id} className="cart-line">
        {line.item && <ProductImage product={line.item} />}
        <div><h2>{line.item?.name ?? 'Unavailable product'}</h2><p>{money(line.price)}</p>
          <Stepper value={line.quantity} disabled={change.isPending || !line.item} onChange={quantity => change.mutate({ id: line._id, quantity })} />
          <button disabled={change.isPending} onClick={() => change.mutate({ id: line._id })}>Remove</button></div>
      </li>)}</ul>
      <aside className="summary"><h2>Order summary</h2><p>Total <strong>{money(cart.total)}</strong></p>
        {cart.activeOrder ? <Link to={'/orders/' + cart.activeOrder}>View current checkout</Link>
          : cart.checkoutEnabled ? <button className="primary" disabled={checkout.isPending || change.isPending}
              onClick={() => checkout.mutate({ checkoutToken: cart.checkoutToken, requestKey: cart.requestKey, cartVersion: cart.cartVersion })}>{checkout.isPending ? 'Opening Stripe…' : 'Checkout with Stripe'}</button>
          : <p>Sandbox checkout is currently unavailable.</p>}
        {checkout.error && <p role="alert">{checkout.error.message}</p>}
      </aside></div>}</>;
}

const statuses: Record<Order['status'], string> = { pending: 'Awaiting payment', paid: 'Paid', cancelled: 'Cancelled', payment_failed: 'Payment declined' };

function OrdersPage() {
    const state = useQuery({ queryKey: ['orders'], queryFn: ({ signal }) => request<Order[]>('/api/orders', { signal }) });
    if (state.error) return <ErrorState error={state.error} retry={() => state.refetch()} />;
    return <><h1>Your orders</h1>{!state.data ? <Skeleton label="Loading orders" /> : state.data.length ? <ul className="orders">
      {state.data.map(order => <li key={order._id}><Link to={'/orders/' + order._id}>Order {order._id.slice(-8)}</Link><time>{new Date(order.createdAt).toLocaleDateString()}</time><span>{statuses[order.status]}</span><strong>{money(order.totalAmount / 100, order.currency.toUpperCase())}</strong></li>)}
      </ul> : <section className="empty"><h2>No orders yet</h2><Link to="/page/1">Continue shopping</Link></section>}</>;
}

function OrderPage() {
    const { id } = useParams();
    const [params] = useSearchParams();
    const [waiting, setWaiting] = useState(true);
    const returning = params.get('checkout') === 'return';
    const client = useQueryClient();
    const checkout = useCheckout();
    useEffect(() => {
        setWaiting(true);
        const timer = window.setTimeout(() => setWaiting(false), 120000);
        return () => window.clearTimeout(timer);
    }, [id, returning]);
    const state = useQuery({
        queryKey: ['order', id],
        queryFn: ({ signal }) => request<{ order: Order; checkoutToken: string; checkoutEnabled: boolean }>('/api/orders/' + id, { signal }),
        refetchInterval: query => returning && waiting && query.state.data?.order.status === 'pending' ? 2000 : false
    });
    const order = state.data?.order;
    useEffect(() => { if (order?.status === 'paid') void client.invalidateQueries({ queryKey: ['cart'] }); }, [order?.status, client]);
    const cancel = useMutation({ mutationFn: () => send('/api/orders/' + id + '/cancel', { checkoutToken: state.data?.checkoutToken }),
        onSuccess: () => { void state.refetch(); void client.invalidateQueries({ queryKey: ['cart'] }); }
    });
    if (state.error) return <ErrorState error={state.error} retry={() => state.refetch()} />;
    if (!order || !state.data) return <Skeleton label="Loading order" />;
    return <section className="form-panel"><Link to="/orders">All orders</Link><h1>Order {order._id.slice(-8)}</h1>
      <p role="status">{returning && order.status === 'pending' ? waiting ? 'Confirming payment…' : 'Still confirming — check Orders.' : statuses[order.status]}</p>
      <ul>{order.items.map((line, index) => <li key={index}>{line.name} × {line.quantity}</li>)}</ul>
      <strong>{money(order.totalAmount / 100, order.currency.toUpperCase())}</strong>
      {state.data.checkoutEnabled && order.active && order.status !== 'paid' && !(returning && waiting && order.status === 'pending') && <>
          <button className="primary" disabled={checkout.isPending || cancel.isPending} onClick={() => checkout.mutate({ checkoutToken: state.data.checkoutToken, requestKey: order.requestKey })}>Resume checkout</button>
          <button disabled={cancel.isPending || checkout.isPending} onClick={() => cancel.mutate()}>Cancel checkout</button></>}
      {(cancel.error || checkout.error) && <p role="alert">{(cancel.error || checkout.error)?.message}</p>}
      <Link to="/cart">Back to cart</Link>
    </section>;
}

function AccountPage({ mode }: { mode: 'profile' | 'edit' | 'category' }) {
    const user = useUser().data?.user;
    const client = useQueryClient();
    const nav = useNavigate();
    const notify = useUI(state => state.notify);
    const mutation = useMutation({ mutationFn: (values: object) => send(mode === 'category' ? '/api/categories' : '/api/account', values, mode === 'category' ? 'POST' : 'PATCH'),
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: [mode === 'category' ? 'categories' : 'user'] });
            notify(mode === 'category' ? 'Category added.' : 'Profile updated.');
            if (mode !== 'category') nav('/profile');
        }
    });
    if (mode === 'profile') return <section className="form-panel"><h1>Your profile</h1><p>{user?.profile.name}</p>
      <p>{user?.email}</p>{user?.address && <p>{user.address}</p>}<Link className="button" to="/edit-profile">Edit profile</Link></section>;
    return <section className="form-panel"><h1>{mode === 'category' ? 'Add category' : 'Edit profile'}</h1>
      <form onSubmit={event => { event.preventDefault(); mutation.mutate(Object.fromEntries(new FormData(event.currentTarget))); }}>
        <label>{mode === 'category' ? 'Category name' : 'Name'}<input name="name" required maxLength={mode === 'category' ? 80 : 100} defaultValue={mode === 'edit' ? user?.profile.name : undefined} /></label>
        {mode === 'edit' && <label>Address<input name="address" maxLength={300} defaultValue={user?.address} /></label>}
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
        <button className="primary" disabled={mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Save'}</button>
      </form></section>;
}

export function App() {
    return <Routes><Route element={<Layout />}>
      <Route index element={<Listing home />} /><Route path="page/:page" element={<Listing />} /><Route path="products/:id" element={<Listing />} />
      <Route path="product/:id" element={<ProductPage />} /><Route path="search" element={<SearchPage />} />
      <Route path="cart" element={<Guard><CartPage /></Guard>} />
      <Route path="login" element={<AuthPage key="login" />} /><Route path="signup" element={<AuthPage key="signup" signup />} />
      <Route path="profile" element={<Guard><AccountPage key="profile" mode="profile" /></Guard>} />
      <Route path="edit-profile" element={<Guard><AccountPage key="edit" mode="edit" /></Guard>} />
      <Route path="add-category" element={<Guard admin><AccountPage key="category" mode="category" /></Guard>} />
      <Route path="orders" element={<Guard><OrdersPage /></Guard>} /><Route path="orders/:id" element={<Guard><OrderPage /></Guard>} />
      <Route path="about" element={<section className="empty"><h1>About AmazonPro</h1><p>Browse the storefront, build a cart and track your orders in one place.</p></section>} />
      <Route path="*" element={<ErrorState error={new APIError(404, 'This storefront page does not exist.')} />} />
    </Route></Routes>;
}
