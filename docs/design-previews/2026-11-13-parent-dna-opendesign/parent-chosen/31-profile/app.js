(() => {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.querySelector(".mp-main");
  const bottomNav = document.querySelector(".mp-nav");
  const sheetLayer = document.getElementById("child-sheet-layer");
  const sheet = document.getElementById("child-sheet");
  const switchButton = document.getElementById("child-switch");
  const childAvatar = document.getElementById("child-avatar");
  const childName = document.getElementById("child-name");
  const childMeta = document.getElementById("child-meta");
  const statPickup = document.getElementById("stat-pickup");
  const statGrowth = document.getElementById("stat-growth");
  const statPoints = document.getElementById("stat-points");

  /* Placeholder links stay put; without this they would jump the scroll
   * container or change the URL hash. */
  if (app) {
    app.addEventListener("click", (event) => {
      const link = event.target.closest('a[href="#"]');
      if (!link) return;
      event.preventDefault();
    });
  }

  if (!app || !main || !sheetLayer || !sheet || !switchButton || !childAvatar || !childName || !childMeta || !statPickup || !statGrowth) {
    return;
  }

  const closeButton = sheet.querySelector(".sheet-close");
  const options = Array.from(sheet.querySelectorAll(".child-option"));
  const lastFocusable = sheet.querySelector(".child-add") || options[options.length - 1];

  // T03：孩子姓名与班级由 demo-fixtures 提供，31 / 22 / 30 不各写一份。
  const Demo = window.DemoFixtures;
  if (Demo) {
    const lele = Demo.child("lele");
    childName.textContent = lele.name;
    childMeta.textContent = `${lele.className} · ${lele.kindergarten}`;
    options.forEach((option) => {
      const child = Demo.CHILDREN[option.id.replace("child-option-", "")];
      if (!child) return;
      option.dataset.childName = child.name;
      option.dataset.childRowMeta = `${child.className} · ${child.kindergarten}`;
      option.dataset.childInitial = child.name.charAt(0);
      const nameEl = option.querySelector(".child-option-name");
      const metaEl = option.querySelector(".child-option-meta");
      if (nameEl) nameEl.textContent = child.name;
      if (metaEl) metaEl.textContent = `${child.className} · ${child.ageLabel}`;
    });
  }

  let lastFocused = null;
  let sheetOpen = false;

  function openSheet() {
    lastFocused = document.activeElement;
    sheetOpen = true;
    sheetLayer.removeAttribute("inert");
    sheetLayer.setAttribute("aria-hidden", "false");
    sheetLayer.classList.add("is-open");
    app.classList.add("is-sheet-open");
    switchButton.setAttribute("aria-expanded", "true");
    main.setAttribute("inert", "");
    if (bottomNav) {
      bottomNav.setAttribute("inert", "");
    }
    window.requestAnimationFrame(() => {
      closeButton.focus({ preventScroll: true });
    });
  }

  function closeSheet(settings = {}) {
    if (!sheetOpen) {
      return;
    }

    sheetOpen = false;
    sheetLayer.classList.remove("is-open");
    sheetLayer.setAttribute("aria-hidden", "true");
    sheetLayer.setAttribute("inert", "");
    app.classList.remove("is-sheet-open");
    switchButton.setAttribute("aria-expanded", "false");
    main.removeAttribute("inert");
    if (bottomNav) {
      bottomNav.removeAttribute("inert");
    }

    if (settings.restoreFocus !== false) {
      const focusTarget = lastFocused instanceof HTMLElement ? lastFocused : switchButton;
      focusTarget.focus({ preventScroll: true });
    }
  }

  function selectChild(option) {
    options.forEach((item) => {
      item.setAttribute("aria-pressed", String(item === option));
    });
    childAvatar.textContent = option.dataset.childInitial || "";
    childName.textContent = option.dataset.childName || "";
    childMeta.textContent = option.dataset.childRowMeta || "";
    const [pickup, growth, points] = (option.dataset.childStats || "").split(",");
    if (pickup && growth && points) {
      statPickup.textContent = pickup;
      statGrowth.textContent = growth;
      if (statPoints) statPoints.textContent = points;
    }
    closeSheet();
  }

  switchButton.addEventListener("click", openSheet);

  sheetLayer.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    if (event.target.closest("[data-close-sheet]")) {
      closeSheet();
    }
  });

  options.forEach((option) => {
    option.addEventListener("click", () => selectChild(option));
  });

  document.addEventListener("keydown", (event) => {
    if (!sheetOpen) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeSheet();
      return;
    }

    if (event.key !== "Tab" || !closeButton || !lastFocusable) {
      return;
    }

    if (event.shiftKey && document.activeElement === closeButton) {
      event.preventDefault();
      lastFocusable.focus();
    } else if (!event.shiftKey && document.activeElement === lastFocusable) {
      event.preventDefault();
      closeButton.focus();
    }
  });

  if (new URLSearchParams(window.location.search).get("state") === "switch") {
    openSheet();
  }

  const aboutTrigger = document.getElementById("setting-about");
  const aboutLayer = document.getElementById("about-sheet-layer");
  const aboutSheet = document.getElementById("about-sheet");
  let aboutOpen = false;
  let aboutLastFocus = null;

  function openAbout() {
    if (!aboutLayer || !aboutSheet || aboutOpen) return;
    aboutOpen = true;
    aboutLastFocus = document.activeElement;
    aboutLayer.removeAttribute("inert");
    aboutLayer.setAttribute("aria-hidden", "false");
    aboutLayer.classList.add("is-open");
    aboutTrigger.setAttribute("aria-expanded", "true");
    main.setAttribute("inert", "");
    if (bottomNav) bottomNav.setAttribute("inert", "");
    const closeAboutButton = aboutSheet.querySelector(".sheet-close");
    window.requestAnimationFrame(() => {
      if (closeAboutButton) closeAboutButton.focus({ preventScroll: true });
    });
  }

  function closeAbout() {
    if (!aboutLayer || !aboutOpen) return;
    aboutOpen = false;
    aboutLayer.classList.remove("is-open");
    aboutLayer.setAttribute("aria-hidden", "true");
    aboutLayer.setAttribute("inert", "");
    aboutTrigger.setAttribute("aria-expanded", "false");
    main.removeAttribute("inert");
    if (bottomNav) bottomNav.removeAttribute("inert");
    const focusTarget = aboutLastFocus instanceof HTMLElement ? aboutLastFocus : aboutTrigger;
    focusTarget.focus({ preventScroll: true });
  }

  if (aboutTrigger && aboutLayer && aboutSheet) {
    aboutTrigger.addEventListener("click", openAbout);
    aboutLayer.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-about]")) closeAbout();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && aboutOpen) {
        event.preventDefault();
        closeAbout();
      }
    });
  }
  if (new URLSearchParams(window.location.search).get("state") === "about") {
    openAbout();
  }
})();
