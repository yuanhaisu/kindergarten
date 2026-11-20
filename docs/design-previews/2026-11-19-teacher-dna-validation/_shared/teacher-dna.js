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

  window.TeacherDNA = { toast, bindToasts };
})();
