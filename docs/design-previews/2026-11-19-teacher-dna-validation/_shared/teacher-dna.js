/* Teacher surfaces — shared prototype behaviors.
   Keep page scripts for page behavior; shell feedback lives here. */
(function () {
  "use strict";

  let toastTimer = null;

  /**
   * Show the shared demo toast inside the phone shell.
   * Pages without a real action use this so the prototype never fakes a jump.
   */
  function toast(message) {
    const app = document.querySelector(".mp-app");
    if (!app) {
      console.warn("[teacher-dna] .mp-app not found; toast skipped");
      return;
    }
    let el = document.getElementById("demo-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-toast";
      el.className = "demo-toast";
      el.setAttribute("role", "status");
      app.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-on"), 1800);
  }

  /** Bind every [data-toast] trigger under root (default: the document). */
  function bindToasts(root = document) {
    root.querySelectorAll("[data-toast]").forEach((el) => {
      el.addEventListener("click", () => toast(el.dataset.toast));
    });
  }

  /* Wave 1 pages are entered from the gallery or from the workbench. Every page
     sits at teacher/<page>/index.html, so the origin alone determines the path. */
  const BACK_TARGETS = {
    gallery: "../../index.html",
    "02": "../02-home-feed/index.html",
    "06": "../06-growth-index/index.html",
    "09": "../09-tasks-index/index.html",
  };

  /**
   * Return to the surface named by ?from=, or keep the prototype toast when the
   * page was opened directly (no origin).
   */
  function backOrToast(directMessage) {
    const from = new URLSearchParams(window.location.search).get("from");
    const target = BACK_TARGETS[from];
    if (target) {
      window.location.href = target;
      return;
    }
    toast(directMessage);
  }

  window.TeacherDNA = { toast, bindToasts, backOrToast };
})();
