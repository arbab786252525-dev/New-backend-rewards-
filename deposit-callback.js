
const crypto = require('crypto');
const { admin, db } = require('../lib/firebaseAdmin');

const MERCHANT_ID = process.env.PAYSMM_MERCHANT_ID;
const SECURE_KEY = process.env.PAYSMM_SECURE_KEY;

function safeCompare(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') {
        return false;
    }

    const first = Buffer.from(a, 'hex');
    const second = Buffer.from(b, 'hex');

    return first.length === second.length &&
        first.length === 32 &&
        crypto.timingSafeEqual(first, second);
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).send('Method Not Allowed');
    }

    try {
        if (!MERCHANT_ID || !SECURE_KEY) {
            return res.status(500).send('Payment configuration missing');
        }

        const data = req.body;

        if (!data || typeof data !== 'object') {
            return res.status(400).send('Invalid callback');
        }

        const {
            merchant_id,
            order_id,
            flow_id,
            amount,
            payment_status,
            timestamp,
            signature
        } = data;

        if (
            !merchant_id ||
            !order_id ||
            !flow_id ||
            !Number.isSafeInteger(Number(amount)) ||
            !timestamp ||
            !signature
        ) {
            return res.status(400).send('Missing callback parameters');
        }

        // Merchant verification
        if (String(merchant_id) !== String(MERCHANT_ID)) {
            return res.status(403).send('Invalid merchant');
        }

        // Verify callback signature
        const signatureString = [
            merchant_id,
            order_id,
            flow_id,
            amount,
            payment_status,
            timestamp
        ].join('|');

        const expectedSignature = crypto
            .createHmac('sha256', SECURE_KEY)
            .update(signatureString)
            .digest('hex');

        if (!safeCompare(expectedSignature, signature)) {
            return res.status(403).send('Invalid signature');
        }

        if (!['paid', 'cancelled', 'expired'].includes(payment_status)) {
            return res.status(400).send('Invalid payment status');
        }

        const orderRef = db.collection('transactions').doc(order_id);

        const orderSnap = await orderRef.get();

        if (!orderSnap.exists) {
            return res.status(404).send('Order not found');
        }

        const order = orderSnap.data();

        // Match original order details
        if (
            order.source !== 'PaySMM' ||
            Number(order.amount) !== Number(amount) ||
            order.order_id !== order_id ||
            String(order.flow_id || '') !== String(flow_id)
        ) {
            return res.status(403).send('Order details mismatch');
        }

        // Already processed: acknowledge duplicate callback
        if (order.status === 'completed') {
            return res.status(200).send('success');
        }

        // Handle cancelled / expired payments
        if (payment_status !== 'paid') {
            await db.runTransaction(async (t) => {
                const current = await t.get(orderRef);

                if (
                    current.exists &&
                    current.data().status !== 'completed' &&
                    current.data().status !== 'paid'
                ) {
                    t.update(orderRef, {
                        status: payment_status,
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                }
            });

            return res.status(200).send('success');
        }

        // Secondary verification directly from PaySMM
        const statusSignature = crypto
            .createHmac('sha256', SECURE_KEY)
            .update(`${MERCHANT_ID}|${order_id}`)
            .digest('hex');

        const statusResponse = await fetch(
            'https://app.paysmm.io/api/status',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    merchant_id: MERCHANT_ID,
                    order_id,
                    signature: statusSignature
                }),
                signal: AbortSignal.timeout(20000)
            }
        );

        const verified = await statusResponse.json();

        if (
            !statusResponse.ok ||
            verified.status !== 'success' ||
            verified.payment_status !== 'paid' ||
            verified.order_id !== order_id ||
            Number(verified.amount) !== Number(order.amount) ||
            String(verified.flow_id) !== String(flow_id)
        ) {
            console.error('PaySMM status verification failed:', verified);
            return res.status(409).send('Payment not verified');
        }

        // Atomic and duplicate-safe balance credit
        await db.runTransaction(async (t) => {
            const freshOrder = await t.get(orderRef);

            if (!freshOrder.exists) {
                throw new Error('Order not found');
            }

            const freshData = freshOrder.data();

            if (freshData.status === 'completed') {
                return;
            }

            if (
                !['pending', 'creation_unknown'].includes(freshData.status) ||
                freshData.amount !== Number(amount) ||
                freshData.uid !== order.uid
            ) {
                throw new Error('Order state mismatch');
            }

            const userRef = db.collection('users').doc(freshData.uid);
            const userSnap = await t.get(userRef);

            if (!userSnap.exists) {
                throw new Error('User not found');
            }

            t.update(userRef, {
                balancePKR: admin.firestore.FieldValue.increment(
                    freshData.amount
                )
            });

            t.update(orderRef, {
                status: 'completed',
                payment_status: 'paid',
                verifiedAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });

        return res.status(200).send('success');

    } catch (error) {
        console.error('PaySMM Callback Error:', error.message);

        return res.status(500).send('Internal Server Error');
    }
};
