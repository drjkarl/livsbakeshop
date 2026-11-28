import { db, collection, addDoc, serverTimestamp } from "./firebase-init.js";
import { getCart, getCartTotal, clearCart, selectionsSummary } from "./cart.js";

// Olivia's Venmo username
const VENMO_HANDLE = "LivsBakeShopSC";

function generateVenmoRef() {
  return "LBS-" + Math.random().toString(36).slice(2, 7).toUpperCase();
}

const venmoRef = generateVenmoRef();
const cart = getCart();

function renderCartLines() {
  const container = document.getElementById("checkout-cart-lines");
  container.innerHTML = cart
    .map((line) => {
      const summary = line.selections ? selectionsSummary(line.selections) : "";
      return `
      <div class="cart-line">
        <img src="${line.imageUrl || "images/logo.png?v=2"}" alt="" style="width:48px;height:48px;border-radius:8px;object-fit:cover;">
        <div class="cart-line-info">
          <strong>${line.quantity}&times; ${line.itemTitle}</strong>
          <span>${line.variantLabel} &middot; $${line.unitPrice.toFixed(2)} each</span>
          ${summary ? `<span class="cart-line-selections">${summary}</span>` : ""}
        </div>
        <div class="cart-line-total">$${(line.unitPrice * line.quantity).toFixed(2)}</div>
      </div>`;
    })
    .join("");
  document.getElementById("checkout-subtotal").textContent = `$${getCartTotal().toFixed(2)}`;
}

function updatePaymentAmounts() {
  const subtotal = getCartTotal();
  const deposit = subtotal / 2;
  document.getElementById("deposit-amount").textContent = `$${deposit.toFixed(2)}`;
  document.getElementById("full-amount").textContent = `$${subtotal.toFixed(2)}`;
  updateVenmoLink();
}

function getSelectedPaymentChoice() {
  return document.querySelector('input[name="payment-choice"]:checked').value;
}

let venmoWebUrl = "";
let venmoAppPath = "";

function updateVenmoLink() {
  const subtotal = getCartTotal();
  const choice = getSelectedPaymentChoice();
  const amount = choice === "full" ? subtotal : subtotal / 2;
  const note = encodeURIComponent(`Liv's Bake Shop order ${venmoRef}`);
  const amt = amount.toFixed(2);

  // Must use the `/?txn=pay&recipients=` form. The `/u/<handle>` profile route
  // silently ignores amount/note, so nothing gets prefilled.
  venmoWebUrl = `https://venmo.com/?txn=pay&recipients=${VENMO_HANDLE}&amount=${amt}&note=${note}`;
  venmoAppPath = `paycharge?txn=pay&recipients=${VENMO_HANDLE}&amount=${amt}&note=${note}`;

  // Manual fallback, in case the app/site doesn't prefill on their device.
  document.getElementById("venmo-amount-display").textContent = `$${amt}`;
}

/**
 * Hand off to Venmo. Must navigate the CURRENT tab on mobile — opening a new
 * tab makes Android Chrome fail the hand-off and close the blank tab, which
 * looks like "nothing happened".
 */
function launchVenmo() {
  const ua = navigator.userAgent || "";
  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) || (/Mac/i.test(ua) && navigator.maxTouchPoints > 1);

  if (isAndroid) {
    // intent:// has a built-in fallback: opens the app if installed,
    // otherwise follows browser_fallback_url. No timers needed.
    window.location.href =
      `intent://${venmoAppPath}#Intent;scheme=venmo;package=com.venmo;` +
      `S.browser_fallback_url=${encodeURIComponent(venmoWebUrl)};end`;
    return;
  }

  if (isIOS) {
    // iOS has no intent:// equivalent — try the scheme, and if we're still
    // here shortly after, the app isn't installed so go to the web flow.
    const fallback = setTimeout(() => {
      window.location.href = venmoWebUrl;
    }, 1200);
    window.addEventListener("pagehide", () => clearTimeout(fallback), { once: true });
    document.addEventListener(
      "visibilitychange",
      () => { if (document.hidden) clearTimeout(fallback); },
      { once: true }
    );
    window.location.href = `venmo://${venmoAppPath}`;
    return;
  }

  // Desktop. This runs after an await, so the user-gesture token may be gone
  // and the popup blocked — the confirmation screen always shows a manual
  // "Open Venmo" link as a backstop.
  window.open(venmoWebUrl, "_blank", "noopener");
}

document.querySelectorAll('input[name="payment-choice"]').forEach((radio) => {
  radio.addEventListener("change", updateVenmoLink);
});

// ---------------------------------------------------------------------------
// Name + phone are required before ANY payment or submission. Paying first and
// abandoning the form would leave Liv with money and no way to identify who
// sent it, so the Venmo button stays disabled until both are valid.
// ---------------------------------------------------------------------------
const nameInput = document.getElementById("cust-name");
const phoneInput = document.getElementById("cust-phone");
const startOrderBtn = document.getElementById("start-order-btn");
const manualSubmitBtn = document.getElementById("manual-submit-btn");
const venmoGateMsg = document.getElementById("venmo-gate-msg");

function nameError(value) {
  // `required` alone accepts "   ", so validate the trimmed value.
  if (!value.trim()) return "Please enter your name.";
  return "";
}

function phoneError(value) {
  const v = value.trim();
  if (!v) return "Please enter your phone number.";
  const digits = v.replace(/\D/g, "");
  if (digits.length < 10) return "Please enter a full 10-digit phone number.";
  if (digits.length > 15) return "That phone number looks too long.";
  return "";
}

function contactIsValid() {
  return !nameError(nameInput.value) && !phoneError(phoneInput.value);
}

/** Wire trimmed/format validation into the browser's native validation UI. */
function syncValidity() {
  nameInput.setCustomValidity(nameError(nameInput.value));
  phoneInput.setCustomValidity(phoneError(phoneInput.value));

  const ok = contactIsValid();
  startOrderBtn.classList.toggle("is-disabled", !ok);
  startOrderBtn.setAttribute("aria-disabled", String(!ok));
  if (venmoGateMsg) venmoGateMsg.hidden = ok;
}

[nameInput, phoneInput].forEach((el) => {
  el.addEventListener("input", syncValidity);
  el.addEventListener("blur", () => {
    el.value = el.value.trim(); // normalise so stored data is clean
    syncValidity();
  });
});

syncValidity();

/** Returns true if contact info is good; otherwise surfaces the error. */
function enforceContact(errorEl) {
  const nameErr = nameError(nameInput.value);
  const phoneErr = phoneError(phoneInput.value);
  if (!nameErr && !phoneErr) return true;

  syncValidity();
  const bad = nameErr ? nameInput : phoneInput;
  bad.reportValidity();
  bad.focus();
  if (errorEl) {
    errorEl.textContent = nameErr || phoneErr;
    errorEl.hidden = false;
  }
  return false;
}

let orderSubmitted = false;

/**
 * Validates contact info and assembles the Firestore order document from the
 * current form + cart. Returns null (and surfaces the error) if invalid.
 * Fully synchronous, so callers can keep the tap's user-gesture token alive.
 */
function buildOrderPayload(errorEl) {
  errorEl.hidden = true;
  if (!enforceContact(errorEl)) return null;

  const paymentChoice = getSelectedPaymentChoice();
  const subtotal = getCartTotal();
  const amountDueNow = paymentChoice === "full" ? subtotal : subtotal / 2;
  const remainingBalance = subtotal - amountDueNow;

  const lineItems = cart.map((line) => {
    const li = {
      itemId: line.itemId,
      itemTitle: line.itemTitle,
      variantId: line.variantId,
      variantLabel: line.variantLabel,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      lineTotal: line.unitPrice * line.quantity,
    };
    // Variety boxes carry the chosen cookies so Liv sees what goes in each box.
    if (line.selections) {
      li.selections = line.selections.map((s) => ({
        itemId: s.itemId,
        variantId: s.variantId,
        title: s.title,
        quantity: s.quantity,
      }));
    }
    return li;
  });

  return {
    amountDueNow,
    doc: {
      customerName: nameInput.value.trim(),
      customerPhone: phoneInput.value.trim(),
      pickupNote: document.getElementById("cust-note").value.trim(),
      lineItems,
      subtotal,
      paymentChoice,
      amountDueNow,
      remainingBalance,
      venmoRef,
      paymentConfirmed: false,
      orderStatus: "new",
      createdAt: serverTimestamp(),
    },
  };
}

function showConfirmation(amountDueNow) {
  // On mobile the Venmo hand-off backgrounds this page; this is what the
  // customer comes back to, so it also repeats the amount and note.
  document.getElementById("confirm-amount").textContent = `$${amountDueNow.toFixed(2)}`;
  document.getElementById("confirm-ref").textContent = venmoRef;
  document.getElementById("confirm-venmo-link").href = venmoWebUrl;
  document.getElementById("checkout-form-view").hidden = true;
  document.getElementById("checkout-confirmation-view").hidden = false;
}

/**
 * Records the order and awaits the write. Used by the "I paid manually"
 * button, which has no Venmo hand-off so it can safely block on the network.
 */
async function submitOrder(btn, busyLabel, idleLabel) {
  const errorEl = document.getElementById("checkout-error");
  if (orderSubmitted) return true; // guard against double-submit

  const built = buildOrderPayload(errorEl);
  if (!built) return false;

  btn.disabled = true;
  btn.textContent = busyLabel;
  try {
    await addDoc(collection(db, "orders"), built.doc);
    orderSubmitted = true;
    clearCart();
    showConfirmation(built.amountDueNow);
    return true;
  } catch (err) {
    console.error(err);
    errorEl.textContent = "Something went wrong submitting your order. Please try again.";
    errorEl.hidden = false;
    btn.disabled = false;
    btn.textContent = idleLabel;
    return false;
  }
}

// Main action. The Venmo hand-off MUST fire synchronously inside this tap:
// browsers only allow an app hand-off (intent:// / venmo://) backed by a live
// user-gesture token, and awaiting the Firestore write first spends that
// token. Chrome (the Pixel default) blocks the stale launch outright, while
// Samsung Internet (the Galaxy default) is lenient — which is exactly why this
// worked on Samsung but not Pixel. So we dispatch the write (already in flight
// before hand-off), launch immediately, then resolve the write in the
// background — the page is only backgrounded, not unloaded, during hand-off.
document.getElementById("checkout-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const errorEl = document.getElementById("checkout-error");

  // Already recorded (e.g. they tapped again after returning) — just re-launch.
  if (orderSubmitted) {
    launchVenmo();
    return;
  }

  const built = buildOrderPayload(errorEl);
  if (!built) return;

  orderSubmitted = true; // optimistic; reset below if the write fails
  startOrderBtn.disabled = true;
  startOrderBtn.textContent = "Submitting...";

  const writePromise = addDoc(collection(db, "orders"), built.doc);
  launchVenmo();

  writePromise
    .then(() => {
      clearCart();
      showConfirmation(built.amountDueNow);
    })
    .catch((err) => {
      console.error(err);
      orderSubmitted = false; // let them retry
      startOrderBtn.disabled = false;
      startOrderBtn.textContent = "Start Order / Pay with Venmo";
      errorEl.textContent = "Something went wrong submitting your order. Please try again.";
      errorEl.hidden = false;
    });
});

// Inside the "Venmo didn't open?" details — submits only, no hand-off.
manualSubmitBtn.addEventListener("click", async () => {
  await submitOrder(
    manualSubmitBtn,
    "Submitting...",
    "I paid manually — submit my order"
  );
});

// ---------------------------------------------------------------------------
// Initialization runs LAST, after every const/let/function above is defined.
// Running it earlier puts `const`/`let` bindings in the temporal dead zone,
// which throws and silently aborts the rest of setup.
// ---------------------------------------------------------------------------
if (cart.length === 0) {
  document.getElementById("checkout-form-view").innerHTML =
    '<h1>Checkout</h1><p>Your cart is empty. <a href="index.html#menu">Browse the menu</a> to add something tasty.</p>';
} else {
  document.getElementById("venmo-ref-display").textContent = venmoRef;
  renderCartLines();
  updatePaymentAmounts();
}
