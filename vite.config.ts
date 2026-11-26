import type { IncomingMessage, ServerResponse } from 'http';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function attachVercelResHelpers(res: ServerResponse) {
  const vercelRes = res as ServerResponse & {
    status: (code: number) => typeof vercelRes;
    json: (data: unknown) => void;
  };
  vercelRes.status = (code: number) => {
    res.statusCode = code;
    return vercelRes;
  };
  vercelRes.json = (data: unknown) => {
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json');
    }
    res.end(JSON.stringify(data));
  };
  return vercelRes;
}

/** Serves /api/matches, /api/standings, /api/match-detail, and /api/paypal/* during
 * `npm run dev` using the same logic as the Vercel serverless functions. */
function sportsDataDevApi(): Plugin {
  return {
    name: 'sports-data-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/matches', async (req, res) => {
        try {
          // @ts-expect-error - plain JS helper shared with the Vercel function in api/matches.js
          const { fetchMatches } = await import('./api/_lib/sportsrc.js');
          const url = new URL(req.url || '', 'http://localhost');
          const dateFrom = url.searchParams.get('dateFrom') || undefined;
          const dateTo = url.searchParams.get('dateTo') || undefined;
          const matches = await fetchMatches({ dateFrom, dateTo });
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ matches }));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ matches: [], error: err instanceof Error ? err.message : 'Failed to fetch matches' }));
        }
      });

      server.middlewares.use('/api/standings', async (req, res) => {
        try {
          // @ts-expect-error - plain JS helper shared with the Vercel function in api/standings.js
          const { fetchStandings, fetchStandingsByMatchId } = await import('./api/_lib/sportsrc.js');
          const url = new URL(req.url || '', 'http://localhost');
          const code = url.searchParams.get('competition');
          const matchId = url.searchParams.get('matchId');
          if (!code && !matchId) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ standings: [], error: 'Missing competition or matchId query param' }));
            return;
          }
          const standings = matchId ? await fetchStandingsByMatchId(matchId) : await fetchStandings(code);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ standings }));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ standings: [], error: err instanceof Error ? err.message : 'Failed to fetch standings' }));
        }
      });

      server.middlewares.use('/api/match-detail', async (req, res) => {
        try {
          // @ts-expect-error - plain JS helper shared with the Vercel function in api/match-detail.js
          const { fetchMatchDetail } = await import('./api/_lib/sportsrc.js');
          const url = new URL(req.url || '', 'http://localhost');
          const id = url.searchParams.get('id');
          if (!id) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ match: null, error: 'Missing id query param' }));
            return;
          }
          const match = await fetchMatchDetail(id);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ match }));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ match: null, error: err instanceof Error ? err.message : 'Failed to fetch match detail' }));
        }
      });

      const paypalRoutes: Record<string, () => Promise<{ default: (req: any, res: any) => Promise<void> }>> = {
        // @ts-expect-error - plain JS Vercel handler
        '/api/paypal/config': () => import('./api/paypal/config.js'),
        // @ts-expect-error - plain JS Vercel handler
        '/api/paypal/create-order': () => import('./api/paypal/create-order.js'),
        // @ts-expect-error - plain JS Vercel handler
        '/api/paypal/capture-order': () => import('./api/paypal/capture-order.js'),
        // @ts-expect-error - plain JS Vercel handler
        '/api/paypal/cancel-order': () => import('./api/paypal/cancel-order.js'),
      };

      for (const [route, loadHandler] of Object.entries(paypalRoutes)) {
        server.middlewares.use(route, async (req, res) => {
          const vercelRes = attachVercelResHelpers(res);
          try {
            const vercelReq = Object.assign(req, { body: await readJsonBody(req) });
            const { default: handler } = await loadHandler();
            await handler(vercelReq, vercelRes);
          } catch (err) {
            vercelRes.status(500).json({ error: err instanceof Error ? err.message : 'PayPal dev handler error' });
          }
        });
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Vite only exposes VITE_-prefixed vars to import.meta.env; loadEnv here reads
  // the raw .env file (including SPORTSRC_API_KEY) into process.env for the dev server.
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''));

  return {
    plugins: [react(), tailwindcss(), sportsDataDevApi()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});
