import { db, collection, doc, getDoc, getDocs, query, where } from "./firebase-init.js";
import { addToCart } from "./cart.js";

const grid = document.getElementById("menu-grid");

function renderItemCard(item) {
  const card = document.createElement("div");
  card.className = "menu-card";

  const variantOptions = item.variants
    .map((v) => `<option value="${v.id}" data-price="${v.price}" data-maxqty="${v.maxQty}">${v.label} — $${Number(v.price).toFixed(2)}</option>`)
    .join("");

  card.innerHTML = `
    <div class="menu-card-photo">
      <img src="${item.imageUrl || "images/logo.png?v=2"}" alt="${item.title}">
    </div>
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

/**
 * A variety box: pick a size (each carries its own flat price and `chooseCount`),
 * then distribute exactly that many picks across the box's cookies. "Add to
 * Cart" stays disabled until the picks match the chosen size's count.
 */
function renderVarietyCard(item) {
  const card = document.createElement("div");
  card.className = "menu-card menu-card--variety";
  card.innerHTML = `
    <div class="menu-card-photo">
      <img src="${item.imageUrl || "images/logo.png?v=2"}" alt="${item.title}">
    </div>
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
      .map(
        (v) =>
          `<option value="${v.id}" data-price="${v.price}" data-maxqty="${v.maxQty}" data-choose="${v.chooseCount}">${v.label} — $${Number(v.price).toFixed(2)}</option>`
      )
      .join("");

    const pickRows = options
      .map(
        (o) => `
        <div class="variety-pick-row" data-item-id="${o.itemId}">
          <span class="variety-pick-name">${o.title}${o.variantLabel ? ` <em>(${o.variantLabel})</em>` : ""}</span>
          <div class="menu-qty-stepper variety-pick-stepper">
            <button type="button" class="qty-minus" aria-label="One fewer ${o.title}">&minus;</button>
            <span class="qty-value">0</span>
            <button type="button" class="qty-plus" aria-label="One more ${o.title}">+</button>
          </div>
        </div>`
      )
      .join("");

    const order = document.createElement("div");
    order.className = "menu-card-order menu-variety-order";
    order.innerHTML = `
      <select class="menu-variant-select variety-size-select">${sizeOptions}</select>
      <div class="variety-pick-list">${pickRows}</div>
      <p class="variety-counter"><span class="variety-picked">0</span> of <span class="variety-needed">0</span> picked</p>
      <button type="button" class="btn btn-primary btn-small add-to-cart-btn" disabled>Add to Cart</button>
    `;
    card.appendChild(order);

    const sizeSelect = order.querySelector(".variety-size-select");
    const counterPicked = order.querySelector(".variety-picked");
    const counterNeeded = order.querySelector(".variety-needed");
    const addBtn = order.querySelector(".add-to-cart-btn");
    const rows = Array.from(order.querySelectorAll(".variety-pick-row"));

    function chooseCount() {
      return parseInt(sizeSelect.selectedOptions[0].dataset.choose, 10);
    }
    function totalPicked() {
      return rows.reduce(
        (sum, r) => sum + parseInt(r.querySelector(".qty-value").textContent, 10),
        0
      );
    }
    function resetPicks() {
      rows.forEach((r) => (r.querySelector(".qty-value").textContent = "0"));
    }
    function refresh() {
      const picked = totalPicked();
      const needed = chooseCount();
      counterPicked.textContent = picked;
      counterNeeded.textContent = needed;
      const complete = picked === needed;
      addBtn.disabled = !complete;
      order.querySelector(".variety-counter").classList.toggle("is-complete", complete);
    }

    // Changing size resets the picks — simpler and less surprising than trying
    // to carry a half-filled count across a different target.
    sizeSelect.addEventListener("change", () => {
      resetPicks();
      refresh();
    });

    rows.forEach((row) => {
      const valEl = row.querySelector(".qty-value");
      row.querySelector(".qty-minus").addEventListener("click", () => {
        const n = parseInt(valEl.textContent, 10);
        if (n > 0) {
          valEl.textContent = n - 1;
          refresh();
        }
      });
      row.querySelector(".qty-plus").addEventListener("click", () => {
        // Can't pick more than the box holds.
        if (totalPicked() < chooseCount()) {
          valEl.textContent = parseInt(valEl.textContent, 10) + 1;
          refresh();
        }
      });
    });

    addBtn.addEventListener("click", () => {
      if (totalPicked() !== chooseCount()) return;
      const opt = sizeSelect.selectedOptions[0];
      const selections = rows
        .map((row) => {
          const qty = parseInt(row.querySelector(".qty-value").textContent, 10);
          const o = options.find((x) => x.itemId === row.dataset.itemId);
          return { itemId: o.itemId, variantId: o.variantId, title: o.title, quantity: qty };
        })
        .filter((s) => s.quantity > 0);

      addToCart({
        itemId: item.id,
        itemTitle: item.title,
        variantId: opt.value,
        variantLabel: opt.textContent.split(" — ")[0],
        unitPrice: parseFloat(opt.dataset.price),
        maxQty: parseInt(opt.dataset.maxqty, 10),
        quantity: 1,
        imageUrl: item.imageUrl || null,
        selections,
      });

      addBtn.textContent = "Added ✓";
      resetPicks();
      refresh();
      setTimeout(() => (addBtn.textContent = "Add to Cart"), 1200);
    });

    refresh();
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
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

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
