const http = require('http');
const url = require('url');

// --- CONFIGURATION ---
const FIREBASE_API_KEY = "AIzaSyBoIGEBhBA3Kjdak2uMqBAkOzMztSVX68o";
const PROJECT_ID = "rewards-hub-f185a";
const POSTBACK_SECRET = "meerabarbab";
const PAYSMM_SECURE_KEY = "g0a8Hj9MrSt8OnsufhyXQgTR1jzV5avH";
const PAYSMM_MERCHANT_ID = "35045";

const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const query = parsedUrl.query;

  // Detect protocol and host automatically (Local vs Live Domain)
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host; // Yeh khud detect kar lega ke localhost:8159 hai ya indotask.site
  const baseURLDomain = `${protocol}://${host}`;

  // 1. Postback Route (/api/postback)
  if (pathname === '/api/postback') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'text/plain' });
      return res.end('Method Not Allowed');
    }

    try {
      const { user_id, payout, offer_id = 'unknown', tx_id, secret } = query;
      const payoutUSD = parseFloat(payout || 0);

      if (secret !== POSTBACK_SECRET) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Unauthorized: Invalid Secret Key');
      }

      if (!user_id || payoutUSD <= 0) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Missing user_id or invalid payout amount');
      }

      const finalTxId = tx_id || `${user_id}_${offer_id}_${Date.now()}`;
      const firebaseUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

      const txCheck = await fetch(`${firebaseUrl}/transactions/${finalTxId}?key=${FIREBASE_API_KEY}`);
      if (txCheck.ok) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('Duplicate Transaction: Already processed');
      }

      const userRes = await fetch(`${firebaseUrl}/users/${user_id}?key=${FIREBASE_API_KEY}`);
      if (!userRes.ok) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('User not found in database');
      }

      const userData = await userRes.json();
      const currentCoins = parseInt(userData.fields?.coins?.integerValue || 0);
      const currentTotal = parseInt(userData.fields?.totalEarned?.integerValue || 0);

      const coinsToAdd = Math.round(payoutUSD * 500);
      const newCoins = currentCoins + coinsToAdd;
      const newTotal = currentTotal + coinsToAdd;

      await fetch(`${firebaseUrl}/users/${user_id}?updateMask.fieldPaths=coins&updateMask.fieldPaths=totalEarned&key=${FIREBASE_API_KEY}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            coins: { integerValue: newCoins },
            totalEarned: { integerValue: newTotal }
          }
        })
      });

      await fetch(`${firebaseUrl}/transactions?documentId=${finalTxId}&key=${FIREBASE_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            userId: { stringValue: user_id },
            offerId: { stringValue: offer_id },
            payoutUSD: { doubleValue: payoutUSD },
            coinsAdded: { integerValue: coinsToAdd }
          }
        })
      });

      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`Success: Added ${coinsToAdd} coins to user ${user_id}`);

    } catch (error) {
      console.error("Postback Error:", error);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end('Internal Server Error: ' + error.message);
    }
  }

  // 2. Deposit Route (/api/deposit)
  else if (pathname === '/api/deposit') {
    try {
      const { user_id, amount = "100" } = query;
      if (!user_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Missing user_id' }));
      }

      const orderId = `DEPOSIT_${user_id}_${Date.now()}`;
      
      // Yahan ab automatically detect ho ga ke localhost hai ya indotask.site
      const payload = {
        merchant_id: PAYSMM_MERCHANT_ID,
        secure_key: PAYSMM_SECURE_KEY,
        amount: amount,
        order_id: orderId,
        user_id: user_id,
        redirect_url: `${baseURLDomain}/payment-success?user_id=${user_id}`,
        callback_url: `${baseURLDomain}/api/deposit-callback`
      };

      const response = await fetch("https://paysmm.com/api/v1/pay", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));

    } catch (error) {
      console.error("Deposit Error:", error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: error.message }));
    }
  }

  // 3. Deposit Callback Route (/api/deposit-callback)
  else if (pathname === '/api/deposit-callback') {
    try {
      console.log("➡️ /api/deposit-callback hit hua! Query:", query);
      const { user_id, amount, secure_key, status } = query;

      if (secure_key !== PAYSMM_SECURE_KEY) {
        console.log("❌ Invalid Secure Key matched!");
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Unauthorized: Invalid Secure Key');
      }

      if (!user_id || !amount) {
        console.log("❌ Missing user_id or amount!");
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Missing parameters');
      }

      const depositAmount = parseFloat(amount);
      const firebaseUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

      console.log(`🔍 Fetching user ${user_id} from Firestore...`);
      const userRes = await fetch(`${firebaseUrl}/users/${user_id}?key=${FIREBASE_API_KEY}`);
      
      if (!userRes.ok) {
        const errText = await userRes.text();
        console.log(`❌ User fetch failed. Response:`, errText);
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end(`User not found in database: ${errText}`);
      }

      const userData = await userRes.json();
      const currentBalance = parseFloat(userData.fields?.balance?.doubleValue || userData.fields?.balance?.integerValue || 0);
      const newBalance = currentBalance + depositAmount;

      console.log(`✍️ Updating user ${user_id} balance to ${newBalance} and activating account...`);
      const updateRes = await fetch(`${firebaseUrl}/users/${user_id}?updateMask.fieldPaths=isActivated&updateMask.fieldPaths=balance&key=${FIREBASE_API_KEY}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            isActivated: { booleanValue: true },
            balance: { doubleValue: newBalance }
          }
        })
      });

      if (!updateRes.ok) {
        const updateErr = await updateRes.text();
        console.log(`❌ Failed to update Firestore:`, updateErr);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        return res.end('Failed to update user in database');
      }

      console.log("✅ Deposit Callback Successfully Processed!");
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('Deposit Callback Processed Successfully');

    } catch (error) {
      console.error("🔥 Catch Exception in Deposit Callback:", error);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end('Internal Server Error: ' + error.message);
    }
  } 
  
  else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.listen(8159, () => {
  console.log('🚀 Test Server running at port 8159');
});
