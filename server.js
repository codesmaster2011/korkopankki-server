const http = require('http');
const https = require('https');

// ⚠️ VAIHDA TÄHÄN OMA STRIPE-AVAIN
const STRIPE_SECRET_KEY = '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';

const PORT = 3001;
const ALLOWED_ORIGIN = '*'; // Tuotannossa: vaihda omaan domainiin

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function stripeRequest(method, path, data) {
  return new Promise((resolve, reject) => {
    const postData = data ? new URLSearchParams(data).toString() : '';
    const options = {
      hostname: 'api.stripe.com',
      port: 443,
      path: '/v1/' + path,
      method,
      headers: {
        'Authorization': 'Bearer ' + STRIPE_SECRET_KEY,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = https.request(options, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }

  let body = '';
  req.on('data', c => body += c);
  await new Promise(r => req.on('end', r));

  let payload = {};
  try { payload = body ? JSON.parse(body) : {}; } catch {}

  cors(res);
  res.setHeader('Content-Type', 'application/json');

  try {
    // ── Luo Payment Intent (talletus) ──
    if (req.method === 'POST' && req.url === '/luo-talletus') {
      const { maara, asiakasId } = payload; // maara senteissä
      if (!maara || maara < 100) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Minimi talletus on 1€' })); return;
      }
      const result = await stripeRequest('POST', 'payment_intents', {
        amount: maara,
        currency: 'eur',
        metadata: { asiakasId: asiakasId || '' },
        automatic_payment_methods: { enabled: 'true' }
      });
      res.writeHead(result.status);
      res.end(JSON.stringify(result.body));
      return;
    }

    // ── Luo siirto (payout asiakkaalle) ──
    if (req.method === 'POST' && req.url === '/siirto') {
      const { maara, iban, nimi } = payload;
      if (!maara || !iban) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Puuttuvat tiedot' })); return;
      }
      // Luo ensin bank account token
      const tokenResult = await stripeRequest('POST', 'tokens', {
        'bank_account[country]': 'FI',
        'bank_account[currency]': 'eur',
        'bank_account[account_holder_name]': nimi || 'Asiakas',
        'bank_account[account_holder_type]': 'individual',
        'bank_account[account_number]': iban.replace(/\s/g, '')
      });
      if (tokenResult.body.error) {
        res.writeHead(400); res.end(JSON.stringify(tokenResult.body)); return;
      }
      const payoutResult = await stripeRequest('POST', 'payouts', {
        amount: maara,
        currency: 'eur',
        method: 'standard',
        destination: tokenResult.body.id
      });
      res.writeHead(payoutResult.status);
      res.end(JSON.stringify(payoutResult.body));
      return;
    }

    // ── Hae Stripe-saldo ──
    if (req.method === 'GET' && req.url === '/saldo') {
      const result = await stripeRequest('GET', 'balance', null);
      res.writeHead(result.status);
      res.end(JSON.stringify(result.body));
      return;
    }

    // ── Hae tapahtumat ──
    if (req.method === 'GET' && req.url === '/tapahtumat') {
      const result = await stripeRequest('GET', 'charges?limit=20', null);
      res.writeHead(result.status);
      res.end(JSON.stringify(result.body));
      return;
    }

    res.writeHead(404); res.end(JSON.stringify({ error: 'Ei löydy' }));

  } catch (e) {
    res.writeHead(502); res.end(JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, () => {
  console.log(`✅ KorkoPankki server käynnissä → http://localhost:${PORT}`);
  console.log(`   Paina Ctrl+C lopettaaksesi.`);
});
