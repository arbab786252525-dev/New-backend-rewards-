
const { admin, db } = require('../lib/firebaseAdmin');
const crypto = require('crypto');

const POSTBACK_SECRET = process.env.POSTBACK_SECRET;

function secureCompare(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;

    const x = Buffer.from(a);
    const y = Buffer.from(b);

    return x.length === y.length &&
        crypto.timingSafeEqual(x, y);
}

module.exports = async (req, res) => {
    if (req.method !== 'GET') {
        return res.status(405).send('Method Not Allowed');
    }

    try {
        const {
            user_id,
            payout,
            offer_id = 'unknown',
            tx_id,
            secret
        } = req.query;

        if (!POSTBACK_SECRET || !secureCompare(secret, POSTBACK_SECRET)) {
            return res.status(403).send('Unauthorized');
        }

        const payoutUSD = Number(payout);

        if (
            !user_id ||
            !Number.isFinite(payoutUSD) ||
            payoutUSD <= 0
        ) {
            return res.status(400).send('Invalid parameters');
        }

        const finalTxId = String(
            tx_id || `${user_id}_${offer_id}_${Date.now()}`
        );

        if (
            finalTxId.length > 150 ||
            finalTxId.includes('/')
        ) {
            return res.status(400).send('Invalid transaction ID');
        }

        const coinsToAdd = Math.round(payoutUSD * 500);

        if (!Number.isSafeInteger(coinsToAdd) || coinsToAdd <= 0) {
            return res.status(400).send('Invalid payout');
        }

        const txRef = db.collection('transactions').doc(finalTxId);
        const userRef = db.collection('users').doc(user_id);

        const result = await db.runTransaction(async (t) => {
            const txSnap = await t.get(txRef);

            if (txSnap.exists) {
                return 'duplicate';
            }

            const userSnap = await t.get(userRef);

            if (!userSnap.exists) {
                throw new Error('User not found');
            }

            t.update(userRef, {
                coins: admin.firestore.FieldValue.increment(coinsToAdd),
                totalEarned: admin.firestore.FieldValue.increment(coinsToAdd)
            });

            t.create(txRef, {
                userId: user_id,
                offerId: offer_id,
                payoutUSD,
                coinsAdded: coinsToAdd,
                type: 'offer',
                status: 'completed',
                createdAt: admin.firestore.FieldValue.serverTimestamp()
            });

            return 'success';
        });

        if (result === 'duplicate') {
            return res.status(200).send('Duplicate Transaction');
        }

        return res.status(200).send(
            `Success: Added ${coinsToAdd} coins`
        );

    } catch (error) {
        console.error('Postback Error:', error.message);

        return res.status(500).send('Internal Server Error');
    }
};
