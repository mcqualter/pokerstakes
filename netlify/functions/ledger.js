// Netlify Function: /api/ledger
// GET  -> returns the full ledger state
// POST -> overwrites the full ledger state with the body
//
// Uses Netlify Blobs — a free built-in key-value store.

import { getStore } from '@netlify/blobs';

const STORE_NAME = 'poker-ledger';
const KEY = 'state';

const INITIAL_STATE = {
  investors: [],   // [{ id, name, createdAt }]
  tournaments: [], // [{ id, name, venue, buyIn, dateStr, cashout, status, stakes, expenses, notes, createdAt }]
  //                   stakes: [{ id, investorId, percent, amountOwed, buyInPaid, payoutPaid, notes }]
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const store = getStore(STORE_NAME);

  try {
    if (req.method === 'GET') {
      const existing = await store.get(KEY, { type: 'json' });
      const state = existing ?? INITIAL_STATE;
      return new Response(JSON.stringify(state), {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (req.method === 'POST') {
      const body = await req.json();
      if (!body || typeof body !== 'object') {
        return new Response(JSON.stringify({ error: 'Invalid body' }), {
          status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }
      const required = ['investors', 'tournaments'];
      for (const field of required) {
        if (!(field in body)) {
          return new Response(JSON.stringify({ error: `Missing field: ${field}` }), {
            status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          });
        }
      }
      await store.setJSON(KEY, body);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    return new Response('Method not allowed', { status: 405, headers: CORS_HEADERS });
  } catch (err) {
    console.error('ledger function error:', err);
    return new Response(JSON.stringify({ error: err.message || 'Server error' }), {
      status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
};

export const config = {
  path: '/api/ledger',
};
