const admin = require('firebase-admin');
const axios = require('axios');

if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();

// 1. Safepay Payment Tracker Create Karne Ki API (Jab user deposit button dabaye)
exports.createSafepayCharge = async (event, context) => {
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
    }

    try {
        const { uid, amount } = JSON.parse(event.body); // amount PKR mein hogi

        if (!uid || !amount || amount <= 0) {
            return { statusCode: 400, body: JSON.stringify({ status: "error", message: "Ghalat amount ya user ID!" }) };
        }

        // Safepay API ko request bheیں (Test mode URL use kar rahe hain, live ke liye 'api.getsafepay.com' hoga)
        const response 
const crypto = require('crypto');
const { admin, db } = require('../lib/firebaseAdmin');

const MERCHANT_ID = process.env.PAYSMM_MERCHANT_ID;
const SECURE_KEY = process.env.PAYSMM_SECURE_KEY;
const BASE_URL = process.env.APP_BASE_URL;

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        if (!MERCHANT_ID || !SECURE_KEY || !BASE_URL) {
            return res.status(500).json({
                status: 'error',
                message: 'Payment configuration missing'
            });
        }

        // Firebase authentication
        const authHeader = req.headers.authorization || '';
        const idToken = authHeader.startsWith('Bearer ')
            ? authHeader.slice(7)
            : null;

        if (!idToken) {
            return res.status(401).json({
                status: 'error',
                message: 'Authentication required'
            });
        }

        const decoded = await admin.auth().verifyIdToken(idToken);
        const uid = decoded.uid;

        const user = await admin.auth().getUser(uid);
        const payerEmail = user.email;

        if (!payerEmail) {
            return res.status(400).json({
                status: 'error',
                message: 'Verified account email required'
            });
        }

        // Validate amount
        const amount = Number(req.body?.amount);

        if (
            !Number.isSafeInteger(amount) ||
            amount <= 0 ||
            amount > 100000
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Invalid PKR amount'
            });
        }

        const orderId = 'RH_' + crypto.randomUUID();
        const timestamp = Math.floor(Date.now() / 1000);

        const signatureString = [
            MERCHANT_ID,
            amount,
            orderId,
            payerEmail,
            timestamp
        ].join('|');

        const signature = crypto
            .createHmac('sha256', SECURE_KEY)
            .update(signatureString)
            .digest('hex');

        const baseURL = BASE_URL.replace(/\/+$/, '');

        const transactionRef = db
            .collection('transactions')
            .doc(orderId);

        // Save pending transaction first
        await transactionRef.set({
            uid,
            order_id: orderId,
            amount,
            currency: 'PKR',
            payer_email: payerEmail,
            source: 'PaySMM',
            status: 'pending',
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        try {
            const response = await fetch(
                'https://app.paysmm.io/api/transaction',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        merchant_id: MERCHANT_ID,
                        amount,
                        order_id: orderId,
                        payer_email: payerEmail,
                        return_url: `${baseURL}/payment-success?order_id=${encodeURIComponent(orderId)}`,
                        callback_url: `${baseURL}/api/deposit-callback`,
                        timestamp,
                        signature
                    }),
                    signal: AbortSignal.timeout(30000)
                }
            );

            const data = await response.json();

            if (
                !response.ok ||
                data.status !== 'success' ||
                !data.payment_url ||
                !data.flow_id
            ) {
                throw new Error(
                    data.message || 'PaySMM payment creation failed'
                );
            }

            // Only accept PaySMM's official checkout URL
            const checkout = new URL(data.payment_url);

            if (
                checkout.protocol !== 'https:' ||
                checkout.hostname !== 'app.paysmm.io'
            ) {
                throw new Error('Invalid checkout URL');
            }

            await transactionRef.update({
                flow_id: data.flow_id,
                payment_url: data.payment_url
            });

            return res.status(200).json({
                status: 'success',
                order_id: orderId,
                payment_url: data.payment_url
            });

        } catch (error) {
            await transactionRef.update({
                status: 'failed',
                error: error.message,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });

            throw error;
        }

    } catch (error) {
        console.error('PaySMM Deposit Error:', error.message);

        return res.status(500).json({
            status: 'error',
            message: 'Unable to create payment. Please try again.'
        });
    }
};
 await axios.post('https://sandbox.getsafepay.com/order/v1/init', {
            amount: amount * 100, // Safepay paise ko paisa (cents) mein leta hai isliye 100 se multiply karte hain
            currency: 'PKR',
            environment: 'sandbox' // Live karte waqt 'production' kar dena
        }, {
            headers: {
                'X-SFPY-MERCHANT-SECRET': '314fa35fa6fe245c9f93ad0c5b1f6d3760630d63fc1388bafaf6a12dcc227041' // Tumhari Secret Key[span_2](start_span)[span_2](end_span)
            }
        });

        const trackerData = response.data;
        
        // Tracker reference save karlo database mein pending state ke sath
        await db.collection('transactions').add({
            uid: uid,
            type: 'deposit',
            amount: parseFloat(amount),
            currency: 'PKR',
            source: 'Safepay',
            tracker: trackerData.data.tracker,
            status: 'pending',
            timestamp: admin.firestore.FieldValue.serverTimestamp()
        });

        // User ko checkout URL return karo jahan wo pay karega
        const checkoutUrl = `https://sandbox.getsapfay.com/checkout?beacon=${trackerData.data.tracker}&public_key=sec_d8bdflad-0752-4699-8117-aed2ef4bdc12`;

        return {
            statusCode: 200,
            body: JSON.stringify({ status: "success", checkoutUrl: checkoutUrl })
        };

    } catch (error) {
        console.error("Safepay Init Error: ", error.response?.data || error.message);
        return { statusCode: 500, body: JSON.stringify({ status: "error", message: "Safepay error agaya." }) };
    }
};


// 2. Safepay Webhook API (Jab payment ho jaye gi, Safepay khud yahan signal bhejy ga)
exports.safepayWebhook = async (event, context) => {
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
    }

    try {
        const webhookData = JSON.parse(event.body);
        
        // Check karo ke payment successful hai ya nahi
        if (webhookData.event === 'order:complete') {
            const tracker = webhookData.data.tracker;

            // Database mein is tracker ko dhoondo
            const txnQuery = await db.collection('transactions')
                .where('tracker', '==', tracker)
                .where('status', '==', 'pending')
                .get();

            if (!txnQuery.empty) {
                const txnDoc = txnQuery.docs[0];
                const txnData = txnDoc.data();
                const uid = txnData.uid;
                const amount = txnData.amount;

                const batch = db.batch();

                // User ka PKR balance barhao
                const userRef = db.collection('users').doc(uid);
                batch.update(userRef, {
                    balancePKR: admin.firestore.FieldValue.increment(amount)
                });

                // Transaction ko completed mark karo
                batch.update(txnDoc.ref, { status: 'completed' });

                await batch.commit();
            }
        }

        return { statusCode: 200, body: JSON.stringify({ status: "received" }) };

    } جو erroryan {
        console.error("Webhook Error: ", error);
        return { statusCode: 500, body: JSON.stringify({ status: "error" }) };
    }
};
