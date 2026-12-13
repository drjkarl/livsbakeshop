import { db, collection, doc, getDoc, getDocs, query, where } from "./firebase-init.js";
import { addToCart } from "./cart.js";

const grid = document.getElementById("menu-grid");

// Menu display order — must match the admin (admin.js menuOrderCompare):
// `menuOrder` (smaller = earlier) wins; items without it sort after,
// alphabetically.
function menuOrderCompare(a, b) {
  const ao = typeof a.menuOrder === "number" ? a.menuOrder : null;
  const bo = typeof b.menuOrder === "number" ? b.menuOrder : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  if (bo !== null) return 1;
  return (a.title || "").localeCompare(b.title || "");
}

// The 4:3 photo frame. When an item has non-destructive framing (imageFit:
// {scale,x,y}, set in the admin reframe tool), render it as a background with
// those values so the chosen crop/zoom shows; otherwise a plain cover <img>.
function menuPhotoHtml(item) {
  const url = item.imageUrl || "images/logo.png?v=2";
  const f = item.imageFit;
  if (item.imageUrl && f && typeof f.scale === "number") {
    return `<div class="menu-card-photo menu-card-photo--framed" style="background-image:url('${url}');background-size:${f.scale}%;background-position:${f.x}% ${f.y}%;"></div>`;
  }
  return `<div class="menu-card-photo"><img src="${url}" alt="${item.title || ""}"></div>`;
}

function renderItemCard(item) {
  const card = document.createElement("div");
  card.className = "menu-card";

  const variantOptions = item.variants
    .map((v) => `<option value="${v.id}" data-price="${v.price}" data-maxqty="${v.maxQty}">${v.label} — $${Number(v.price).toFixed(2)}</option>`)
    .join("");

  card.innerHTML = `
    ${menuPhotoHtml(item)}
    <h3>${item.title}</h3>
    <p>${item.ingredients}</p>
    <div class="menu-card-order">
      <select class="menu-variant-select">${variantOptions}</select>
      <div class="menu-qty-stepper">
        <button type="button" class="qty-minus" aria-label="Decrease quantity">&minus;</button>
        <span class="qty-value">1</span>
        <button type="button" class="qty-plus" aria-label="Increase quantity">+</button>
      </div>
      <button type="button" class="btn btn-primary btn-small add-to-cart-btn">Add to Cart</button>
    </div>
  `;

  const select = card.querySelector(".menu-variant-select");
  const qtyValueEl = card.querySelector(".qty-value");
  const minusBtn = card.querySelector(".qty-minus");
  const plusBtn = card.querySelector(".qty-plus");
  const addBtn = card.querySelector(".add-to-cart-btn");

  function currentMaxQty() {
    return parseInt(select.selectedOptions[0].dataset.maxqty, 10);
  }

  function clampQty() {
    let qty = parseInt(qtyValueEl.textContent, 10);
    const max = currentMaxQty();
    if (qty > max) qty = max;
    if (qty < 1) qty = 1;
    qtyValueEl.textContent = qty;
  }

  select.addEventListener("change", clampQty);
  minusBtn.addEventListener("click", () => {
    const qty = parseInt(qtyValueEl.textContent, 10);
    if (qty > 1) qtyValueEl.textContent = qty - 1;
  });
  plusBtn.addEventListener("click", () => {
    const qty = parseInt(qtyValueEl.textContent, 10);
    if (qty < currentMaxQty()) qtyValueEl.textContent = qty + 1;
  });

  addBtn.addEventListener("click", () => {
    const opt = select.selectedOptions[0];
    addToCart({
      itemId: item.id,
      itemTitle: item.title,
      variantId: opt.value,
      variantLabel: opt.textContent.split(" — ")[0],
      unitPrice: parseFloat(opt.dataset.price),
      maxQty: parseInt(opt.dataset.maxqty, 10),
      quantity: parseInt(qtyValueEl.textContent, 10),
      imageUrl: item.imageUrl || null,
    });

    addBtn.textContent = "Added ✓";
    setTimeout(() => (addBtn.textContent = "Add to Cart"), 1200);
  });

  return card;
}

/**
 * Resolve a variety box's subitem references into the data the picker needs.
 * Each reference is { itemId, variantId } pointing at a 'component' (or other
 * non-listed) item whose variant Olivia prepicked on the back end. We fetch
 * each by id — allowed by the Firestore `get` rule — and read the chosen
 * variant's label for display. References that no longer resolve are dropped.
 */
async function resolveSubitems(subitems) {
  const resolved = await Promise.all(
    (subitems || []).map(async (ref) => {
      try {
        const snap = await getDoc(doc(db, "items", ref.itemId));
        if (!snap.exists()) return null;
        const data = snap.data();
        const variant = (data.variants || []).find((v) => v.id === ref.variantId);
        return {
          itemId: ref.itemId,
          variantId: ref.variantId,
          title: data.title,
          variantLabel: variant ? variant.label : "",
          imageUrl: data.imageUrl || null,
        };
      } catch (err) {
        console.warn("Couldn't load box option", ref.itemId, err);
        return null;
      }
    })
  );
  return resolved.filter(Boolean);
}

// Divisors of `total` within [lo, hi] — the flavor counts that split `total`
// evenly (the only counts the customer is allowed to check out with).
function divisorsInRange(total, lo, hi) {
  const out = [];
  for (let d = Math.max(1, lo); d <= hi; d++) {
    if (total % d === 0) out.push(d);
  }
  return out;
}

// "a" / "a and b" / "a, b, and c" (Oxford comma for three or more).
function joinList(parts, conj = "and") {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} ${conj} ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, ${conj} ${parts[parts.length - 1]}`;
}

/**
 * A variety box: pick a size (its Label Quantity is the total number of
 * cookies), then choose which flavors go in. The total is split evenly across
 * the chosen flavors, and the customer may pick between the size's Pick Min #
 * and Pick Max # different flavors — but only counts that divide the total
 * evenly can be added to the cart.
 */
function renderVarietyCard(item) {
  const card = document.createElement("div");
  card.className = "menu-card menu-card--variety";
  card.innerHTML = `
    ${menuPhotoHtml(item)}
    <h3>${item.title}</h3>
    <p>${item.ingredients}</p>
    <p class="menu-variety-loading">Loading options…</p>
  `;

  // Fill asynchronously; the card is already in the grid so the menu paints.
  (async () => {
    const options = await resolveSubitems(item.subitems);
    const loadingEl = card.querySelector(".menu-variety-loading");

    if (options.length === 0 || !Array.isArray(item.variants) || item.variants.length === 0) {
      loadingEl.textContent = "This box isn't available right now — check back soon!";
      return;
    }
    loadingEl.remove();

    const sizeOptions = item.variants
      .map((v) => {
        const total = parseInt(v.labelQuantity, 10);
        return `<option value="${v.id}" data-price="${v.price}" data-maxqty="${v.maxQty}" data-total="${total}" data-pickmin="${v.pickMin ?? 1}" data-pickmax="${v.pickMax ?? ""}">${v.label} — $${Number(v.price).toFixed(2)}</option>`;
      })
      .join("");

    const flavorBtns = options
      .map(
        (o) => `
        <button type="button" class="variety-flavor" data-item-id="${o.itemId}" aria-pressed="false">
          ${o.title}${o.variantLabel ? ` <em>(${o.variantLabel})</em>` : ""}
        </button>`
      )
      .join("");

    const order = document.createElement("div");
    order.className = "menu-card-order menu-variety-order";
    // The card shows the size + a "Make Selections" button; flavor-picking
    // happens in a pop-up so the card stays compact.
    order.innerHTML = `
      <select class="menu-variant-select variety-size-select">${sizeOptions}</select>
      <button type="button" class="btn btn-primary btn-small variety-make-selections">Make Selections</button>
      <div class="variety-modal" hidden>
        <div class="variety-modal-overlay"></div>
        <div class="variety-modal-content">
          <button type="button" class="variety-modal-close" aria-label="Close">&times;</button>
          <h3 class="variety-modal-title">${item.title}</h3>
          <p class="variety-modal-size"></p>
          <div class="variety-flavor-list">${flavorBtns}</div>
          <p class="variety-tally"></p>
          <button type="button" class="btn btn-primary btn-small add-to-cart-btn" disabled>Add to Cart</button>
        </div>
      </div>
    `;
    card.appendChild(order);

    const sizeSelect = order.querySelector(".variety-size-select");
    const makeBtn = order.querySelector(".variety-make-selections");
    const modal = order.querySelector(".variety-modal");
    const modalSizeEl = order.querySelector(".variety-modal-size");
    const tallyEl = order.querySelector(".variety-tally");
    const addBtn = order.querySelector(".add-to-cart-btn");
    const flavorEls = Array.from(order.querySelectorAll(".variety-flavor"));
    const selected = new Set();

    function openModal() {
      modalSizeEl.textContent = sizeSelect.selectedOptions[0].textContent;
      modal.hidden = false;
    }
    function closeModal() {
      modal.hidden = true;
    }
    makeBtn.addEventListener("click", openModal);
    order.querySelector(".variety-modal-close").addEventListener("click", closeModal);
    order.querySelector(".variety-modal-overlay").addEventListener("click", closeModal);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.hidden) closeModal();
    });

    function sizeData() {
      const o = sizeSelect.selectedOptions[0];
      const pickMax = parseInt(o.dataset.pickmax, 10);
      return {
        total: parseInt(o.dataset.total, 10),
        pickMin: parseInt(o.dataset.pickmin, 10) || 1,
        // No usable max means "as many flavors as exist".
        pickMax: Number.isInteger(pickMax) && pickMax >= 1 ? pickMax : options.length,
        price: parseFloat(o.dataset.price),
        maxQty: parseInt(o.dataset.maxqty, 10),
        label: o.textContent.split(" — ")[0],
      };
    }
    function titleFor(itemId) {
      return (options.find((o) => o.itemId === itemId) || {}).title || "";
    }

    function refresh() {
      const { total, pickMin, pickMax } = sizeData();
      const effMax = Math.min(pickMax, options.length);
      const k = selected.size;

      // Reflect selection; block selecting more than the cap allows.
      flavorEls.forEach((el) => {
        const on = selected.has(el.dataset.itemId);
        el.classList.toggle("is-selected", on);
        el.setAttribute("aria-pressed", String(on));
        el.disabled = !on && k >= effMax;
      });

      let valid = false;
      let text = null; // plain-text prompt/hint
      let html = null; // the itemized "selected" list
      if (!Number.isFinite(total) || total < 1) {
        text = "This box isn't available right now — check back soon!";
      } else if (k === 0) {
        const range = pickMin === effMax ? `${pickMin}` : `${pickMin}–${effMax}`;
        text = `Choose your flavors — ${total} cookies split evenly across ${range} items`;
      } else if (k < pickMin) {
        text = `Choose at least ${pickMin} flavor${pickMin === 1 ? "" : "s"} (you have ${k}).`;
      } else if (total % k !== 0) {
        const ok = divisorsInRange(total, pickMin, effMax);
        text = `${total} cookies don't split evenly across ${k} flavors — try ${joinList(ok.map(String), "or")}.`;
      } else {
        valid = true;
        const per = total / k;
        const lines = flavorEls
          .filter((el) => selected.has(el.dataset.itemId))
          .map((el) => `<span class="variety-tally-line">${per} of ${titleFor(el.dataset.itemId)}</span>`)
          .join("");
        html = `<span class="variety-tally-head">You currently have selected:</span>${lines}`;
      }

      if (html != null) {
        tallyEl.innerHTML = html;
      } else {
        tallyEl.textContent = text;
      }
      tallyEl.classList.toggle("is-complete", valid);
      addBtn.disabled = !valid;
    }

    flavorEls.forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.itemId;
        if (selected.has(id)) {
          selected.delete(id);
        } else {
          const { pickMax } = sizeData();
          if (selected.size >= Math.min(pickMax, options.length)) return;
          selected.add(id);
        }
        refresh();
      });
    });

    // Lock in a box size: clear any flavor picks (the total/bounds just
    // changed) and recompute. Used both on size change and on first load.
    function applySize() {
      selected.clear();
      refresh();
    }

    // Changing size changes the total (and the bounds), so start over.
    sizeSelect.addEventListener("change", applySize);

    addBtn.addEventListener("click", () => {
      const { total, price, maxQty, label } = sizeData();
      const k = selected.size;
      if (k === 0 || !Number.isFinite(total) || total % k !== 0) return;
      const per = total / k;
      const opt = sizeSelect.selectedOptions[0];
      const selections = flavorEls
        .filter((el) => selected.has(el.dataset.itemId))
        .map((el) => {
          const o = options.find((x) => x.itemId === el.dataset.itemId);
          return { itemId: o.itemId, variantId: o.variantId, title: o.title, quantity: per };
        });

      addToCart({
        itemId: item.id,
        itemTitle: item.title,
        variantId: opt.value,
        variantLabel: label,
        unitPrice: price,
        maxQty,
        quantity: 1,
        imageUrl: item.imageUrl || null,
        selections,
      });

      closeModal();
      selected.clear();
      refresh();
      makeBtn.textContent = "Added ✓";
      setTimeout(() => (makeBtn.textContent = "Make Selections"), 1400);
    });

    // On first load, lock in the first box size's logic — and override any
    // selection the browser restored from a previous visit (bfcache).
    sizeSelect.selectedIndex = 0;
    applySize();
  })();

  return card;
}

/** Render the right card type for an item. Variety boxes fill in async. */
function renderCard(item) {
  return item.isVariety ? renderVarietyCard(item) : renderItemCard(item);
}

/**
 * A custom-order item is "private": it never appears in the menu listing, but
 * is readable by its direct id. When the admin texts a customer the link
 * (…/?custom=<id>), we fetch just that item and pin it to the top of the menu,
 * highlighted, so they can add it (and any regular items) and check out.
 */
async function loadCustomItem() {
  const id = new URLSearchParams(location.search).get("custom");
  if (!id) return;
  try {
    const snap = await getDoc(doc(db, "items", id));
    if (!snap.exists()) return;
    const item = { id: snap.id, ...snap.data() };
    if (!Array.isArray(item.variants) || item.variants.length === 0) return;

    const banner = document.createElement("div");
    banner.className = "menu-custom-banner";
    banner.textContent = "✨ A custom order just for you";
    grid.before(banner);

    const card = renderCard(item);
    card.classList.add("menu-card--custom");
    grid.prepend(card);
  } catch (err) {
    // A bad/deleted id or a permission hiccup shouldn't break the normal menu.
    console.warn("Couldn't load the custom order item", err);
  }
}

async function loadMenu() {
  try {
    // Must filter by status in the query itself — Firestore evaluates security
    // rules against the query, so an unfiltered read of `items` is rejected.
    const snap = await getDocs(query(collection(db, "items"), where("status", "==", "visible")));
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((item) => Array.isArray(item.variants) && item.variants.length > 0)
      .sort(menuOrderCompare);

    grid.innerHTML = "";
    if (items.length === 0) {
      grid.innerHTML = '<p class="menu-loading">Menu coming soon — check back shortly!</p>';
    } else {
      items.forEach((item) => grid.appendChild(renderCard(item)));
    }
    // Pin the custom item last so it survives the grid.innerHTML reset above.
    await loadCustomItem();
  } catch (err) {
    console.error("Failed to load menu", err);
    grid.innerHTML = '<p class="menu-loading">Couldn&rsquo;t load the menu right now — please refresh.</p>';
  }
}

loadMenu();
