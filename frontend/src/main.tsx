import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './app';
import './style.css';

const query = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 20000 } } });
createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={query}><BrowserRouter><App /></BrowserRouter></QueryClientProvider>
);