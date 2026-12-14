import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './app.js';
import { api } from './api.js';

const root = document.getElementById('root');
if (!root) throw new Error('Elemento #root ausente');

const queryClient = new QueryClient();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App client={api} />
    </QueryClientProvider>
  </StrictMode>,
);
