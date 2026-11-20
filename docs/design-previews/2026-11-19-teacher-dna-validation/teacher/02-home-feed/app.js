(function () {
  "use strict";

  const app = document.querySelector(".mp-app");
  const main = document.getElementById("main");
  let toastTimer = null;

  function toast(message) {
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

  document.querySelectorAll("[data-toast]").forEach((el) => {
    el.addEventListener("click", () => toast(el.dataset.toast));
  });

  document.querySelectorAll(".post").forEach((post) => {
    post.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toast(post.dataset.toast);
      }
    });
  });

  document.getElementById("today-card").addEventListener("click", () => {
    toast("今日概况（原型未展开）");
  });

  document.getElementById("bell").addEventListener("click", () => {
    toast("消息（原型未展开）");
  });

  document.getElementById("class-line").addEventListener("click", () => {
    toast("切换班级（原型未展开）");
  });

  document.getElementById("feed-all").addEventListener("click", () => {
    toast("全部作品（原型未展开）");
  });

  const filters = Array.from(document.querySelectorAll(".feed-filter .chip"));
  filters.forEach((chip) => {
    chip.addEventListener("click", () => {
      filters.forEach((other) => {
        const on = other === chip;
        other.classList.toggle("is-on", on);
        other.setAttribute("aria-selected", String(on));
      });
      if (chip.textContent.trim() === "本周") toast("本周作品（原型未展开）");
    });
  });

  document.querySelectorAll(".mp-nav a").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (link.classList.contains("is-on")) {
        if (main) main.scrollTop = 0;
        return;
      }
      toast(link.dataset.nav + "（原型未展开）");
    });
  });

  document.getElementById("record-fab").addEventListener("click", () => {
    window.location.href = "../01-growth-create/index.html";
  });
})();
