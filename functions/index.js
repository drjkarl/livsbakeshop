const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");
const TELEGRAM_CHAT_ID = defineSecret("TELEGRAM_CHAT_ID");
const TELEGRAM_WEBHOOK_SECRET = defineSecret("TELEGRAM_WEBHOOK_SECRET");

/** Escape the five characters Telegram's HTML parse mode cares about. */
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render a phone number as a tappable link. Normalizing to E.164 matters:
 * it's what lets the phone's dialer/messaging app pick it up on tap.
 */
function phoneLink(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let e164 = null;
  if (digits.length === 10) e164 = `+1${digits}`;
  else if (digits.length === 11 && digits.startsWith("1")) e164 = `+${digits}`;
  else if (digits.length > 11) e164 = `+${digits}`;

  if (!e164) return esc(raw); // unparseable — show it verbatim
  // Anchor is tappable; the bare E.164 after it is auto-linked by Telegram as
  // a backstop in clients that don't render tel: anchors.
  return `<a href="tel:${e164}">${esc(raw)}</a> (${e164})`;
}

async function telegramCall(method, payload) {
  const token = TELEGRAM_BOT_TOKEN.value();
  const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const body = await resp.text();
    logger.error(`Telegram ${method} failed`, { status: resp.status, body });
    return false;
  }
  return true;
}

/**
 * Inline buttons attached to an order notification. callback_data is capped at
 * 64 bytes by Telegram, so keep it to a short action code + the doc id.
 */
function orderKeyboard(orderId, order) {
  const due = Number(order.amountDueNow || 0).toFixed(2);
  const total = Number(order.subtotal || 0).toFixed(2);
  const rows = [];

  if (!order.paymentConfirmed) {
    rows.push([{ text: `✅ Got $${due}`, callback_data: `pay:${orderId}` }]);
    if (order.paymentChoice !== "full") {
      rows.push([{ text: `💰 Paid in full $${total}`, callback_data: `full:${orderId}` }]);
    }
  } else if (Number(order.amountPaid || 0) < Number(order.subtotal || 0)) {
    // Deposit already in — one tap to settle the balance at pickup.
    rows.push([{ text: `💰 Balance paid — full $${total}`, callback_data: `full:${orderId}` }]);
  }

  rows.push([
    { text: "📦 Completed", callback_data: `done:${orderId}` },
    { text: "✖️ Cancel", callback_data: `cxl:${orderId}` },
  ]);
  return { inline_keyboard: rows };
}

/** Human-readable status block appended to the message after an action. */
function statusLine(order) {
  const paid = Number(order.amountPaid || 0);
  const total = Number(order.subtotal || 0);
  const remaining = Math.max(total - paid, 0);
  const bits = [
    `💵 Paid: $${paid.toFixed(2)} of $${total.toFixed(2)}`,
    remaining > 0 ? `Remaining: $${remaining.toFixed(2)}` : "Paid in full ✅",
    `Status: ${order.orderStatus}`,
  ];
  return bits.join(" · ");
}

/**
 * Build the order message. Rebuilt from Firestore data (not from the previous
 * Telegram text) whenever the message is edited, so the HTML formatting and
 * the tappable phone link survive every button tap.
 */
function orderMessageText(order) {
  const lines = (order.lineItems || [])
    .map((li) => {
      let line = `  • ${li.quantity}x ${esc(li.itemTitle)} (${esc(li.variantLabel)}) — $${li.lineTotal.toFixed(2)}`;
      // Variety boxes list the cookies the customer chose, indented underneath.
      const picks = (li.selections || [])
        .filter((s) => s.quantity > 0)
        .map((s) => `${s.quantity} ${esc(s.title)}`)
        .join(" · ");
      if (picks) line += `\n      ${picks}`;
      return line;
    })
    .join("\n");

  const paymentLine =
    order.paymentChoice === "full"
      ? `Paying in full: $${Number(order.amountDueNow).toFixed(2)}`
      : `Deposit (50%): $${Number(order.amountDueNow).toFixed(2)} — remaining $${Number(order.remainingBalance).toFixed(2)} due at pickup`;

  const settled = order.paymentConfirmed
    ? statusLine(order)
    : "⚠️ Payment isn't verified automatically — check Venmo, then tap below.";

  return [
    `🧁 <b>New order from ${esc(order.customerName)}</b>`,
    `📱 ${phoneLink(order.customerPhone)}`,
    order.pickupNote ? `📝 ${esc(order.pickupNote)}` : null,
    "",
    "<b>Items:</b>",
    lines,
    "",
    `Subtotal: $${Number(order.subtotal).toFixed(2)}`,
    paymentLine,
    `Venmo note to look for: <code>${esc(order.venmoRef)}</code>`,
    "",
    settled,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

exports.onOrderCreated = onDocumentCreated(
  {
    document: "orders/{orderId}",
    secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID],
  },
  async (event) => {
    const order = event.data.data();
    const sent = await telegramCall("sendMessage", {
      chat_id: TELEGRAM_CHAT_ID.value(),
      parse_mode: "HTML",
      text: orderMessageText(order),
      reply_markup: orderKeyboard(event.params.orderId, order),
    });
    if (sent) logger.info("Order notification sent", { orderId: event.params.orderId });
  }
);

exports.onQuoteCreated = onDocumentCreated(
  {
    document: "quotes/{quoteId}",
    secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID],
  },
  async (event) => {
    const q = event.data.data();
    const chatId = TELEGRAM_CHAT_ID.value();

    const caption = [
      `💬 <b>Custom quote request from ${esc(q.customerName)}</b>`,
      `📱 ${phoneLink(q.customerPhone)}`,
      "",
      esc(q.message),
      "",
      "Reply directly to the customer by text.",
    ].join("\n");

    let sent;
    if (q.imageUrl) {
      // Telegram fetches the image by URL, so it must be publicly readable.
      sent = await telegramCall("sendPhoto", {
        chat_id: chatId,
        photo: q.imageUrl,
        parse_mode: "HTML",
        caption,
      });
      if (!sent) {
        // Photo fetch can fail (size/format); still get the text through.
        sent = await telegramCall("sendMessage", {
          chat_id: chatId,
          parse_mode: "HTML",
          text: `${caption}\n\n(Photo could not be attached: ${esc(q.imageUrl)})`,
        });
      }
    } else {
      sent = await telegramCall("sendMessage", {
        chat_id: chatId,
        parse_mode: "HTML",
        text: caption,
      });
    }

    if (sent) logger.info("Quote notification sent", { quoteId: event.params.quoteId });
  }
);

/**
 * Telegram webhook: handles taps on the inline buttons so Liv can confirm
 * payment from the notification instead of opening the dashboard.
 *
 * This endpoint is public, so it is guarded twice:
 *  1. Telegram's secret token header (proves the call came from Telegram)
 *  2. The sender's Telegram user id must match Liv's chat id
 */
exports.telegramWebhook = onRequest(
  {
    secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET],
    cors: false,
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method Not Allowed");
      return;
    }

    if (req.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET.value()) {
      logger.warn("Rejected webhook call with bad secret token");
      res.status(403).send("Forbidden");
      return;
    }

    const cb = req.body && req.body.callback_query;
    if (!cb) {
      res.status(200).send("ok"); // ignore non-button updates
      return;
    }

    const fromId = String(cb.from && cb.from.id);
    if (fromId !== String(TELEGRAM_CHAT_ID.value())) {
      await telegramCall("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: "Not authorised.",
        show_alert: true,
      });
      res.status(200).send("ok");
      return;
    }

    const [action, orderId] = String(cb.data || "").split(":");
    if (!action || !orderId) {
      res.status(200).send("ok");
      return;
    }

    try {
      const ref = db.collection("orders").doc(orderId);
      const snap = await ref.get();
      if (!snap.exists) {
        await telegramCall("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "That order no longer exists.",
          show_alert: true,
        });
        res.status(200).send("ok");
        return;
      }

      const order = snap.data();
      const update = {};
      let toast = "";
      let paymentDelta = 0;
      const previouslyPaid = Number(order.amountPaid ?? (order.paymentConfirmed ? order.amountDueNow : 0));

      if (action === "pay") {
        update.paymentConfirmed = true;
        update.amountPaid = Number(order.amountDueNow || 0);
        update.orderStatus = "confirmed";
        paymentDelta = update.amountPaid - previouslyPaid;
        toast = `Recorded $${update.amountPaid.toFixed(2)}`;
      } else if (action === "full") {
        update.paymentConfirmed = true;
        update.amountPaid = Number(order.subtotal || 0);
        update.orderStatus = "confirmed";
        paymentDelta = update.amountPaid - previouslyPaid;
        toast = "Marked paid in full";
      } else if (action === "done") {
        update.orderStatus = "completed";
        toast = "Marked completed";
      } else if (action === "cxl") {
        update.orderStatus = "cancelled";
        toast = "Order cancelled";
      } else {
        res.status(200).send("ok");
        return;
      }

      update.updatedAt = admin.firestore.FieldValue.serverTimestamp();
      await ref.update(update);

      if (paymentDelta > 0) {
        await db.collection("ledger").add({
          type: "income",
          name: order.customerName,
          category: "Order Payment",
          amount: paymentDelta,
          date: new Date().toISOString().slice(0, 10),
          orderId,
          source: "order",
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }

      const merged = { ...order, ...update };

      // Rebuild from Firestore so formatting and the phone link are preserved.
      await telegramCall("editMessageText", {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        parse_mode: "HTML",
        text: orderMessageText(merged),
        reply_markup: orderKeyboard(orderId, merged),
      });

      await telegramCall("answerCallbackQuery", { callback_query_id: cb.id, text: toast });
      logger.info("Order updated from Telegram", { orderId, action });
    } catch (err) {
      logger.error("Webhook handling failed", err);
      await telegramCall("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: "Something went wrong.",
        show_alert: true,
      });
    }

    res.status(200).send("ok");
  }
);
