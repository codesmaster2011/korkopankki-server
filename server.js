const http = require('http');
const https = require('https');

const PAYPAL_CLIENT_ID = 'ARel2Q2AmEYryHCdknItnu-4f-0ZEf3C-pPvrDNj23Om52axBe739tNKzXpTaCgwjsTO6KFBIiu1WWuU';
const PAYPAL_SECRET    = 'ECkJPe41BSlqTY1I6dWkv9QaJX82tEdQrxV-9YVPgm2J7iDyMPGDm1PM0NCLUOUD_SFTEYj_Ghp9kR4D';
const PAYPAL_BASE      = 'api-m.paypal.com';
const PORT = 3001;

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function httpsPost(hostname, path, headers, body) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const opts = {
      hostname, port: 443, path, method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(data) }
    };
    const req = https.request(opts, res => {
      let buf = '';
      res.on('data', c => buf += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
        catch { resolve({ status: res.statusCode, body: buf }); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function getToken() {
  const creds = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_SECRET}`).toString('base64');
  const r = await httpsPost(PAYPAL_BASE, '/v1/oauth2/token',
    { 'Authorization': `Basic ${creds}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    'grant_type=client_credentials'
  );
  console.log('Token response:', r.status, JSON.stringify(r.body));
  if (!r.body.access_token) throw new Error('Token haku epäonnistui: ' + JSON.stringify(r.body));
  return r.body.access_token;
}

async function paypalPost(path, body, token) {
  return httpsPost(PAYPAL_BASE, path,
    { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body
  );
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }

  let raw = '';
  req.on('data', c => raw += c);
  await new Promise(r => req.on('end', r));

  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch {}

  cors(res);
  res.setHeader('Content-Type', 'application/json');

  try {

    // ── Luo PayPal Order ──
    if (req.method === 'POST' && req.url === '/luo-talletus') {
      const { maara } = payload;
      if (!maara || maara < 1) { res.writeHead(400); res.end(JSON.stringify({ error: 'Minimi 1€' })); return; }

      const token = await getToken();
      const r = await paypalPost('/v2/checkout/orders', {
        intent: 'CAPTURE',
        purchase_units: [{
          amount: { currency_code: 'EUR', value: Number(maara).toFixed(2) }
        }],
        application_context: {
          brand_name: 'KorkoPankki',
          landing_page: 'NO_PREFERENCE',
          user_action: 'PAY_NOW',
          return_url: 'https://korkopankki.netlify.app/pankki.html',
          cancel_url: 'https://korkopankki.netlify.app/pankki.html'
        }
      }, token);

      console.log('Order result:', r.status, JSON.stringify(r.body));
      res.writeHead(r.status);
      res.end(JSON.stringify(r.body));
      return;
    }

    // ── Vahvista Order ──
    if (req.method === 'POST' && req.url === '/vahvista-talletus') {
      const { orderId } = payload;
      if (!orderId) { res.writeHead(400); res.end(JSON.stringify({ error: 'orderId puuttuu' })); return; }

      const token = await getToken();
      const r = await paypalPost(`/v2/checkout/orders/${orderId}/capture`, {}, token);
      console.log('Capture result:', r.status, JSON.stringify(r.body));
      res.writeHead(r.status);
      res.end(JSON.stringify(r.body));
      return;
    }

    // ── Nosto PayPal-sähköpostiin ──
    if (req.method === 'POST' && req.url === '/siirto') {
      const { maara, email } = payload;
      if (!maara || !email) { res.writeHead(400); res.end(JSON.stringify({ error: 'Puuttuvat tiedot' })); return; }

      const token = await getToken();
      const r = await paypalPost('/v1/payments/payouts', {
        sender_batch_header: {
          sender_batch_id: 'kp_' + Date.now(),
          email_subject: 'KorkoPankki – tilisiirto',
          email_message: 'Siirto KorkoPankki-tililtäsi on käsitelty.'
        },
        items: [{
          recipient_type: 'EMAIL',
          amount: { value: Number(maara).toFixed(2), currency: 'EUR' },
          receiver: email,
          note: 'KorkoPankki nosto',
          sender_item_id: 'item_' + Date.now()
        }]
      }, token);

      console.log('Payout result:', r.status, JSON.stringify(r.body));
      res.writeHead(r.status);
      res.end(JSON.stringify(r.body));
      return;
    }

    res.writeHead(404); res.end(JSON.stringify({ error: 'Ei löydy' }));

  } catch (e) {
    console.error('Virhe:', e.message);
    res.writeHead(502); res.end(JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, () => console.log(`✅ KorkoPankki server → http://localhost:${PORT}`));
