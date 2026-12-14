import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { readCsrfCookie } from '@crm/api-client';
import { AppProviders } from './app.js';
import { api, stepUp } from './api.js';
import { routes } from './routes.js';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Elemento #root ausente');

// Garante o cookie CSRF antes do primeiro formulário; se falhar, o cliente renova sob demanda.
if (!readCsrfCookie()) void api.GET('/api/v1/auth/csrf').catch(() => undefined);

const queryClient = new QueryClient();
const router = createBrowserRouter(routes);

createRoot(root).render(
  <StrictMode>
    <AppProviders client={api} queryClient={queryClient} stepUp={stepUp}>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);
