const http = require('http');
const https = require('https');

const PAYPAL_CLIENT_ID = 'ARel2Q2AmEYryHCdknItnu-4f-0ZEf3C-pPvrDNj23Om52axBe739tNKzXpTaCgwjsTO6KFBIiu1WWuU';
const PAYPAL_SECRET    = 'ECkJPe41BSlqTY1I6dWkv9QaJX82tEdQrxV-9YVPgm2J7iDyMPGDm1PM0NCLUOUD_SFTEYj_Ghp9kR4D';
const PAYPAL_BASE      = 'api-m.paypal.com'; // live — sandbox olisi api-m.sandbox.paypal.com

const PORT = 3001;

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function paypalReq(method, path, data, token) {
  return new Promise((resolve, reject) => {
    const postData = data ? JSON.stringify(data) : '';
    const headers = {
      'Content-Type': data ? 'application/json' : 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(postData || ''),
    };
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    } else {
      headers['Authorization'] = 'Basic ' + Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_SECRET}`).toString('base64');
    }
    const options = { hostname: PAYPAL_BASE, port: 443, path, method, headers };
    const req = https.request(options, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(body) }); }
        catch { resolve({ status: res.statusCode, body }); }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function getAccessToken() {
  const result = await paypalReq('POST', '/v1/oauth2/token', null, null);
  // data on form-encoded erikoistapaus
  return new Promise((resolve, reject) => {
    const postData = 'grant_type=client_credentials';
    const options = {
      hostname: PAYPAL_BASE, port: 443, path: '/v1/oauth2/token', method: 'POST',
      headers: {
        'Authorization': 'Basic ' + Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_SECRET}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = https.request(options, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try { resolve(JSON.parse(body).access_token); } catch { reject(body); }
      });
    });
    req.on('error', reject);
    req.write(postData);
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
    // ── Luo PayPal Order (talletus) ──
    if (req.method === 'POST' && req.url === '/luo-talletus') {
      const { maara } = payload;
      if (!maara || maara < 1) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'Minimi talletus on 1€' })); return;
      }
      const token = await getAccessToken();
      const result = await paypalReq('POST', '/v2/checkout/orders', {
        intent: 'CAPTURE',
        purchase_units: [{
          amount: { currency_code: 'EUR', value: maara.toFixed(2) },
          description: 'KorkoPankki talletus'
        }],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: 'KorkoPankki',
              landing_page: 'NO_PREFERENCE',
              user_action: 'PAY_NOW',
              return_url: 'https://korkopankki.netlify.app/pankki.html',
              cancel_url: 'https://korkopankki.netlify.app/pankki.html'
            }
          }
        }
      }, token);
      res.writeHead(result.status);
      res.end(JSON.stringify(result.body));
      return;
    }

    // ── Vahvista PayPal Order ──
    if (req.method === 'POST' && req.url === '/vahvista-talletus') {
      const { orderId } = payload;
      if (!orderId) { res.writeHead(400); res.end(JSON.stringify({ error: 'orderId puuttuu' })); return; }
      const token = await getAccessToken();
      const result = await paypalReq('POST', `/v2/checkout/orders/${orderId}/capture`, {}, token);
      res.writeHead(result.status);
      res.end(JSON.stringify(result.body));
      return;
    }

    // ── Nosto / siirto PayPal-tilille ──
    if (req.method === 'POST' && req.url === '/siirto') {
      const { maara, email, nimi } = payload;
      if (!maara || !email) { res.writeHead(400); res.end(JSON.stringify({ error: 'Puuttuvat tiedot' })); return; }
      const token = await getAccessToken();
      const result = await paypalReq('POST', '/v1/payments/payouts', {
        sender_batch_header: {
          sender_batch_id: 'kp_' + Date.now(),
          email_subject: 'KorkoPankki – tilisiirto',
          email_message: 'Siirto KorkoPankki-tililtäsi on käsitelty.'
        },
        items: [{
          recipient_type: 'EMAIL',
          amount: { value: maara.toFixed(2), currency: 'EUR' },
          receiver: email,
          note: 'KorkoPankki nosto',
          sender_item_id: 'kp_item_' + Date.now()
        }]
      }, token);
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
  console.log(`✅ KorkoPankki PayPal-server käynnissä → http://localhost:${PORT}`);
});
