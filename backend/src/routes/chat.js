const express = require('express');
const supabase = require('../services/supabase');
const { classifyChat } = require('../services/groq');
const { suggestBucket, BUCKET_KEYS } = require('../services/bucketMath');
const purses = require('../services/purses');

const router = express.Router();

function clampPriority(value, fallback = 3) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(5, Math.max(1, Math.round(n)));
}

router.post('/', async (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'text is required' });

  try {
    const { data: activeReminders } = await supabase.from('reminders').select('id, text').eq('done', false);

    // Cards are optional: if the purses table isn't there yet, chat still works.
    const cards = await purses.listPurses().catch(() => []);

    // Pockets are optional too (before the sub-boxes migration there are none).
    const { data: pocketRows } = await supabase.from('account_sub_buckets').select('parent_key, sub_key, name, share, balance, is_default').order('sort');
    const seen = new Set();
    const pockets = (pocketRows || []).filter((x) => {
      if (!(Number(x.share) > 0 || Number(x.balance) !== 0 || x.is_default)) return false; // retired pocket
      const k = `${x.parent_key}/${x.sub_key}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    const result = await classifyChat(text, { activeReminders: activeReminders || [], purses: cards, pockets });

    if (result.intent === 'add_reminder') {
      const reminderText = result.reminder_text || text;
      const { data, error } = await supabase
        .from('reminders')
        .insert({ text: reminderText, due_date: result.reminder_due_date || null, priority: clampPriority(result.reminder_priority) })
        .select()
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ intent: 'add_reminder', reminder: data });
    }

    if (result.intent === 'remove_reminder') {
      if (!result.remove_reminder_id) {
        return res.json({ intent: 'remove_reminder', removed: null, reply: result.reply || "Couldn't tell which reminder you meant." });
      }
      const { data, error } = await supabase
        .from('reminders')
        .delete()
        .eq('id', result.remove_reminder_id)
        .select()
        .single();
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ intent: 'remove_reminder', removed: data });
    }

    if (result.intent === 'log_entry') {
      if (result.entry) {
        // A card top-up comes out of the Transport box unless the user said otherwise.
        const card = result.entry.purse && result.entry.type === 'expense' ? purses.matchPurse(cards, result.entry.purse) : null;
        result.entry.purse_id = card?.id || null;
        if (card && !result.entry.bucket) result.entry.bucket = 'transport';
        result.entry.bucket = suggestBucket(result.entry);
        const sub = result.entry.sub_bucket;
        result.entry.sub_bucket = sub && pockets.some((x) => x.parent_key === result.entry.bucket && x.sub_key === sub) ? sub : null;
      }
      return res.json({ intent: 'log_entry', suggestion: result.entry, raw_input: text });
    }

    if (result.intent === 'cash_withdrawal') {
      if (!result.withdrawal_amount) {
        return res.json({ intent: 'chat', reply: "Couldn't tell how much you withdrew - try again with an amount." });
      }
      return res.json({ intent: 'cash_withdrawal', amount: result.withdrawal_amount });
    }

    if (result.intent === 'cash_deposit') {
      // Amount can be missing - the popup asks for it.
      return res.json({ intent: 'cash_deposit', amount: result.deposit_amount || null });
    }

    if (result.intent === 'box_transfer') {
      // Boxes the parser couldn't pin down are left empty for the popup to ask.
      const pick = (k) => (BUCKET_KEYS.includes(k) ? k : null);
      return res.json({
        intent: 'box_transfer',
        from: pick(result.transfer_from),
        to: pick(result.transfer_to),
        amount: result.transfer_all ? null : result.transfer_amount || null,
        all: Boolean(result.transfer_all),
      });
    }

    if (result.intent === 'card_ride') {
      if (!cards.length) return res.json({ intent: 'chat', reply: 'No cards set up yet.' });
      const card = purses.matchPurse(cards, result.purse);
      return res.json({ intent: 'card_ride', purse_id: card?.id || null, amount: result.ride_amount || null, note: result.reply || null });
    }

    res.json({ intent: 'chat', reply: result.reply || "Not sure what you meant - try logging an amount or adding/removing a reminder." });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
